import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs";
import multer from "multer";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import dayjs from "dayjs";
import exifParser from "exif-parser";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const JWT_SECRET = process.env.JWT_SECRET || "ai-photo-vault-secret";
const UPLOADS_DIR = path.join(__dirname, "uploads");
const DB_PATH = path.join(__dirname, "photos.db");

// Ensure uploads directory exists
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Database Setup
const db = new Database(DB_PATH);
db.exec(`
  CREATE TABLE IF NOT EXISTS config (
    key TEXT PRIMARY KEY,
    value TEXT
  );
  CREATE TABLE IF NOT EXISTS photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT,
    original_name TEXT,
    path TEXT,
    upload_date DATETIME DEFAULT CURRENT_TIMESTAMP,
    taken_date DATETIME,
    exif_data TEXT,
    ai_description TEXT,
    ai_tags TEXT,
    mime_type TEXT,
    size INTEGER,
    latitude REAL,
    longitude REAL,
    location_name TEXT
  );
  CREATE TABLE IF NOT EXISTS user_interactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT, -- 'search', 'tag_click', 'album_click', 'photo_view'
    value TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

const app = express();
app.use(express.json());

// Auth Middleware
const authenticate = (req: any, res: any, next: any) => {
  const token = req.headers.authorization?.split(" ")[1] || req.query.token;
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    jwt.verify(token as string, JWT_SECRET);
    next();
  } catch (e) {
    res.status(401).json({ error: "Invalid token" });
  }
};

// Multer Setup
const storage = multer.memoryStorage();
const upload = multer({ storage });

// API Routes

// Check if setup is needed
app.get("/api/auth/status", (req, res) => {
  const password = db.prepare("SELECT value FROM config WHERE key = 'password'").get();
  res.json({ setupNeeded: !password });
});

// Setup password
app.post("/api/auth/setup", (req, res) => {
  const { password } = req.body;
  const existing = db.prepare("SELECT value FROM config WHERE key = 'password'").get();
  if (existing) return res.status(400).json({ error: "Already setup" });

  const hash = bcrypt.hashSync(password, 10);
  db.prepare("INSERT INTO config (key, value) VALUES ('password', ?)").run(hash);
  res.json({ success: true });
});

// Login
app.post("/api/auth/login", (req, res) => {
  const { password } = req.body;
  const row: any = db.prepare("SELECT value FROM config WHERE key = 'password'").get();
  if (!row || !bcrypt.compareSync(password, row.value)) {
    return res.status(401).json({ error: "Invalid password" });
  }
  const token = jwt.sign({ authenticated: true }, JWT_SECRET, { expiresIn: "7d" });
  res.json({ token });
});

// Upload Photo
app.post("/api/photos/upload", authenticate, upload.single("photo"), async (req: any, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  try {
    // Fix Chinese filename encoding from multer
    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const buffer = req.file.buffer;
    let exif: any = {};
    let takenDate = dayjs().format("YYYY-MM-DD HH:mm:ss");
    let latitude: number | null = null;
    let longitude: number | null = null;

    try {
      if (req.file.mimetype.startsWith("image/jpeg") || req.file.mimetype.startsWith("image/jpg")) {
        const parser = exifParser.create(buffer);
        const result = parser.parse();
        exif = result;
        
        if (result.tags?.DateTimeOriginal) {
          takenDate = dayjs.unix(result.tags.DateTimeOriginal).format("YYYY-MM-DD HH:mm:ss");
        } else if (result.tags?.CreateDate) {
          takenDate = dayjs.unix(result.tags.CreateDate).format("YYYY-MM-DD HH:mm:ss");
        }

        if (result.tags?.GPSLatitude && result.tags?.GPSLongitude) {
          latitude = result.tags.GPSLatitude;
          longitude = result.tags.GPSLongitude;
        }
      }
    } catch (e) {
      console.log("Error reading EXIF:", e);
    }

    // Organize by date
    const dateObj = dayjs(takenDate);
    const year = dateObj.format("YYYY");
    const month = dateObj.format("MM");
    const day = dateObj.format("DD");
    const targetDir = path.join(UPLOADS_DIR, year, month, day);
    
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const filename = `${Date.now()}-${originalName}`;
    const filePath = path.join(targetDir, filename);
    fs.writeFileSync(filePath, buffer);

    const relativePath = path.relative(UPLOADS_DIR, filePath);
    const stmt = db.prepare(`
      INSERT INTO photos (filename, original_name, path, taken_date, exif_data, ai_description, ai_tags, mime_type, size, latitude, longitude)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const result = stmt.run(
      filename,
      originalName,
      relativePath,
      takenDate,
      JSON.stringify(exif),
      "", // ai_description
      "", // ai_tags
      req.file.mimetype,
      req.file.size,
      latitude,
      longitude
    );

    res.json({ id: result.lastInsertRowid, success: true, photo: {
      id: result.lastInsertRowid,
      path: relativePath,
      mime_type: req.file.mimetype
    }});
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Upload failed" });
  }
});

// List Photos
app.get("/api/photos", authenticate, (req, res) => {
  const photos = db.prepare("SELECT * FROM photos ORDER BY taken_date DESC").all();
  res.json(photos);
});

// Search Photos
app.get("/api/photos/search", authenticate, (req, res) => {
  const { q } = req.query;
  if (!q || typeof q !== "string") {
    return res.json([]);
  }

  const keywords = q.split(/\s+/).filter(k => k.length > 0);
  if (keywords.length === 0) {
    return res.json([]);
  }

  // Build dynamic query for multiple keywords
  // We want photos that match ANY of the keywords in ANY of the fields (description, tags, name)
  const conditions: string[] = [];
  const params: string[] = [];

  keywords.forEach(keyword => {
    conditions.push(`(ai_description LIKE ? OR ai_tags LIKE ? OR original_name LIKE ?)`);
    const pattern = `%${keyword}%`;
    params.push(pattern, pattern, pattern);
  });

  const sql = `
    SELECT * FROM photos 
    WHERE ${conditions.join(" OR ")}
    ORDER BY taken_date DESC
  `;

  const photos = db.prepare(sql).all(...params);
  res.json(photos);
});

// Update Photo AI Data
app.post("/api/photos/:id/ai", authenticate, (req, res) => {
  const { id } = req.params;
  const { description, tags, location_name } = req.body;
  if (location_name) {
    db.prepare("UPDATE photos SET ai_description = ?, ai_tags = ?, location_name = ? WHERE id = ?")
      .run(description, tags, location_name, id);
  } else {
    db.prepare("UPDATE photos SET ai_description = ?, ai_tags = ? WHERE id = ?")
      .run(description, tags, id);
  }
  res.json({ success: true });
});

// Batch AI Scan - Now just returns photos needing scan
app.get("/api/photos/pending-scan", authenticate, (req, res) => {
  const photos = db.prepare("SELECT * FROM photos WHERE ai_tags IS NULL OR ai_tags = ''").all();
  res.json(photos);
});

// Serve Photos
app.use("/uploads", authenticate, express.static(UPLOADS_DIR));

// Delete Photo
app.delete("/api/photos/:id", authenticate, (req, res) => {
  const id = parseInt(req.params.id);
  console.log(`[Backend] Attempting to delete photo ID: ${id}`);
  
  const photo: any = db.prepare("SELECT path FROM photos WHERE id = ?").get(id);
  
  if (photo) {
    const filePath = path.join(UPLOADS_DIR, photo.path);
    console.log(`[Backend] Found photo at path: ${filePath}`);
    
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        console.log(`[Backend] Successfully deleted file: ${filePath}`);
      } catch (err) {
        console.error(`[Backend] Error deleting file: ${err}`);
      }
    } else {
      console.warn(`[Backend] File not found on disk: ${filePath}`);
    }
    
    const result = db.prepare("DELETE FROM photos WHERE id = ?").run(id);
    console.log(`[Backend] Database delete result:`, result);
    
    if (result.changes > 0) {
      res.json({ success: true, deleted: result.changes });
    } else {
      console.error(`[Backend] Failed to delete photo from database. ID: ${id}`);
      res.status(500).json({ error: "Failed to delete from database" });
    }
  } else {
    console.warn(`[Backend] Photo not found in database with ID: ${id}`);
    res.status(404).json({ error: "Photo not found" });
  }
});

// Record Interaction
app.post("/api/interactions", authenticate, (req, res) => {
  const { type, value } = req.body;
  db.prepare("INSERT INTO user_interactions (type, value) VALUES (?, ?)").run(type, value);
  res.json({ success: true });
});

// Get Interaction Summary for AI
app.get("/api/interactions/summary", authenticate, (req, res) => {
  const searches = db.prepare("SELECT value, COUNT(*) as count FROM user_interactions WHERE type = 'search' GROUP BY value ORDER BY count DESC LIMIT 10").all();
  const tags = db.prepare("SELECT value, COUNT(*) as count FROM user_interactions WHERE type = 'tag_click' GROUP BY value ORDER BY count DESC LIMIT 10").all();
  const albums = db.prepare("SELECT value, COUNT(*) as count FROM user_interactions WHERE type = 'album_click' GROUP BY value ORDER BY count DESC LIMIT 10").all();
  
  res.json({ searches, tags, albums, currentTime: new Date().toISOString() });
});

// Start Server
async function startServer() {
  const PORT = 3000;

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
