import React, { useState, useEffect, useCallback } from "react";
import { 
  Camera, 
  Upload, 
  Search, 
  Lock, 
  Grid, 
  Calendar, 
  Info, 
  Tag, 
  X, 
  ChevronRight,
  LogOut,
  Loader2,
  Image as ImageIcon,
  Clock,
  LayoutGrid,
  FolderHeart
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useDropzone } from "react-dropzone";
import dayjs from "dayjs";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { HumanMessage } from "@langchain/core/messages";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface Photo {
  id: number;
  filename: string;
  original_name: string;
  path: string;
  upload_date: string;
  taken_date: string;
  exif_data: string;
  ai_description: string;
  ai_tags: string;
  mime_type: string;
  size: number;
}

export default function App() {
  const [token, setToken] = useState<string | null>(localStorage.getItem("vault_token"));
  const [setupNeeded, setSetupNeeded] = useState<boolean | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPhoto, setSelectedPhoto] = useState<Photo | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isAISearching, setIsAISearching] = useState(false);
  const [viewMode, setViewMode] = useState<'timeline' | 'albums'>('timeline');

  // Grouping logic for Timeline
  const groupedPhotos = photos.reduce((acc: Record<string, Photo[]>, photo) => {
    const date = dayjs(photo.taken_date).format("YYYY-MM-DD");
    if (!acc[date]) acc[date] = [];
    acc[date].push(photo);
    return acc;
  }, {});

  const sortedDates = Object.keys(groupedPhotos).sort((a, b) => b.localeCompare(a));

  // AI Albums logic
  const aiAlbums = (() => {
    const albums: Record<string, { name: string, photos: Photo[], type: 'tag' | 'event' }> = {};
    
    photos.forEach(photo => {
      // By Tag
      if (photo.ai_tags) {
        photo.ai_tags.split(',').forEach(tag => {
          const trimmedTag = tag.trim();
          if (!trimmedTag) return;
          if (!albums[`tag-${trimmedTag}`]) {
            albums[`tag-${trimmedTag}`] = { name: trimmedTag, photos: [], type: 'tag' };
          }
          albums[`tag-${trimmedTag}`].photos.push(photo);
        });
      }
      
      // By Event (Date)
      const date = dayjs(photo.taken_date).format("YYYY-MM-DD");
      if (!albums[`event-${date}`]) {
        albums[`event-${date}`] = { name: dayjs(photo.taken_date).format("MMM D, YYYY"), photos: [], type: 'event' };
      }
      albums[`event-${date}`].photos.push(photo);
    });

    return Object.values(albums).filter(a => a.photos.length > 1).sort((a, b) => b.photos.length - a.photos.length);
  })();

  const scrollToDate = (date: string) => {
    const element = document.getElementById(`date-${date}`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    checkAuthStatus();
  }, []);

  useEffect(() => {
    if (token) {
      fetchPhotos();
    }
  }, [token]);

  const checkAuthStatus = async () => {
    try {
      const res = await fetch("/api/auth/status");
      const data = await res.json();
      setSetupNeeded(data.setupNeeded);
    } catch (e) {
      console.error("Failed to check auth status");
    } finally {
      setLoading(false);
    }
  };

  const fetchPhotos = async (query?: string) => {
    setLoading(true);
    try {
      const url = query ? `/api/photos/search?q=${encodeURIComponent(query)}` : "/api/photos";
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setPhotos(data);
      } else if (res.status === 401) {
        handleLogout();
      }
    } catch (e) {
      console.error("Failed to fetch photos");
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (password: string, isSetup: boolean) => {
    const endpoint = isSetup ? "/api/auth/setup" : "/api/auth/login";
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password })
      });
      const data = await res.json();
      if (res.ok) {
        if (isSetup) {
          setSetupNeeded(false);
        } else {
          localStorage.setItem("vault_token", data.token);
          setToken(data.token);
        }
      } else {
        alert(data.error || "Authentication failed");
      }
    } catch (e) {
      alert("An error occurred");
    }
  };

  const handleLogout = () => {
    localStorage.removeItem("vault_token");
    setToken(null);
    setPhotos([]);
  };

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault();
    fetchPhotos(searchQuery);
  };

  const handleAISearch = async () => {
    if (!searchQuery.trim() || isAISearching) return;
    setIsAISearching(true);
    
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error("API Key not found");

      const model = new ChatGoogleGenerativeAI({
        model: "gemini-3-flash-preview", // Use a faster model for search intent
        apiKey: apiKey,
      });

      const message = new HumanMessage({
        content: `你是一个相册助手。用户输入了一句搜索指令： "${searchQuery}"。
        请从这句话中提取出最关键的搜索关键词（中文），用于在数据库中匹配照片的描述和标签。
        只返回关键词，用空格分隔。不要返回任何其他解释。
        例如：
        输入： "找出所有在海边拍的照片" -> 返回： "海边 沙滩 大海"
        输入： "我想看有猫的照片" -> 返回： "猫 宠物"
        输入： "${searchQuery}" -> 返回：`
      });

      const response = await model.invoke([message]);
      const keywords = (response.content as string).trim();
      
      console.log("AI Search Keywords:", keywords);
      setSearchQuery(keywords);
      fetchPhotos(keywords);
    } catch (e) {
      console.error("AI Search failed", e);
      alert("AI 搜索解析失败，将尝试普通搜索");
      fetchPhotos(searchQuery);
    } finally {
      setIsAISearching(false);
    }
  };

  const handleAIScan = async () => {
    if (isScanning) return;
    setIsScanning(true);
    try {
      const res = await fetch("/api/photos/pending-scan", {
        headers: { Authorization: `Bearer ${token}` }
      });
      const pendingPhotos = await res.json();
      
      if (pendingPhotos.length === 0) {
        alert("没有需要扫描的照片");
        return;
      }

      let count = 0;
      for (const photo of pendingPhotos) {
        try {
          // Fetch image as blob to convert to base64
          const imgRes = await fetch(`/uploads/${photo.path}?token=${token}`);
          const blob = await imgRes.blob();
          const base64 = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.readAsDataURL(blob);
          });

          const aiResult = await analyzeWithLangChain(base64, photo.mime_type);
          
          await fetch(`/api/photos/${photo.id}/ai`, {
            method: "POST",
            headers: { 
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify(aiResult)
          });
          count++;
        } catch (err) {
          console.error(`Failed to scan photo ${photo.id}`, err);
        }
      }

      alert(`AI 扫描完成！共处理了 ${count} 张照片。`);
      fetchPhotos();
    } catch (e) {
      alert("扫描过程中出错");
    } finally {
      setIsScanning(false);
    }
  };

  const analyzeWithLangChain = async (base64: string, mimeType: string) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("API Key not found");

    const model = new ChatGoogleGenerativeAI({
      model: "gemini-2.5-flash-image",
      apiKey: apiKey,
    });

    const message = new HumanMessage({
      content: [
        {
          type: "text",
          text: "请用中文描述这张照片（一句话），并提供5个以逗号分隔的标签。格式如下：\n描述: [描述内容]\n标签: [标签1, 标签2, ...]",
        },
        {
          type: "image_url",
          image_url: base64,
        },
      ],
    });

    const response = await model.invoke([message]);
    const text = response.content as string;
    
    const descriptionMatch = text.match(/描述:\s*(.*)/);
    const tagsMatch = text.match(/标签:\s*(.*)/);

    return {
      description: descriptionMatch ? descriptionMatch[1].trim() : "",
      tags: tagsMatch ? tagsMatch[1].trim() : "",
    };
  };

  if (loading && !token && setupNeeded === null) {
    return (
      <div className="min-h-screen bg-[#050505] flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-white animate-spin" />
      </div>
    );
  }

  if (!token) {
    return (
      <AuthScreen 
        setupNeeded={setupNeeded || false} 
        onLogin={handleLogin} 
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#050505] text-white font-sans selection:bg-white selection:text-black">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-black/80 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white rounded-xl flex items-center justify-center">
              <Camera className="text-black w-6 h-6" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight hidden sm:block">AI Photo Vault</h1>
          </div>

          <form onSubmit={onSearch} className="flex-1 max-w-md mx-4 relative group">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40 group-focus-within:text-white/70 transition-colors" />
            <input 
              type="text"
              placeholder="试试：'找出去年夏天在海边的照片'..."
              className="w-full bg-white/5 border border-white/10 rounded-full py-2 pl-10 pr-12 text-sm focus:outline-none focus:border-white/30 transition-colors"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <button
              type="button"
              onClick={handleAISearch}
              disabled={isAISearching}
              className={cn(
                "absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full transition-all",
                isAISearching ? "bg-white text-black animate-pulse" : "text-white/40 hover:text-white hover:bg-white/10"
              )}
              title="AI 语义搜索"
            >
              {isAISearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
            </button>
          </form>

          <div className="flex items-center gap-2">
            <div className="flex bg-white/5 rounded-full p-1 mr-2">
              <button 
                onClick={() => setViewMode('timeline')}
                className={cn(
                  "p-1.5 rounded-full transition-all",
                  viewMode === 'timeline' ? "bg-white text-black shadow-lg" : "text-white/40 hover:text-white"
                )}
                title="Timeline View"
              >
                <Clock className="w-4 h-4" />
              </button>
              <button 
                onClick={() => setViewMode('albums')}
                className={cn(
                  "p-1.5 rounded-full transition-all",
                  viewMode === 'albums' ? "bg-white text-black shadow-lg" : "text-white/40 hover:text-white"
                )}
                title="AI Albums"
              >
                <FolderHeart className="w-4 h-4" />
              </button>
            </div>
            <button 
              onClick={handleAIScan}
              disabled={isScanning}
              className={cn(
                "p-2 hover:bg-white/10 rounded-full transition-colors relative group",
                isScanning && "animate-pulse"
              )}
              title="AI 智能扫描未标记图片"
            >
              {isScanning ? <Loader2 className="w-5 h-5 animate-spin" /> : <Tag className="w-5 h-5 text-white/60 group-hover:text-white" />}
            </button>
            <button 
              onClick={() => setIsUploadOpen(true)}
              className="bg-white text-black px-4 py-2 rounded-full text-sm font-medium hover:bg-white/90 transition-colors flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              <span className="hidden sm:inline">Upload</span>
            </button>
            <button 
              onClick={handleLogout}
              className="p-2 hover:bg-white/10 rounded-full transition-colors"
              title="Logout"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Content */}
      <main className="max-w-7xl mx-auto px-4 py-8 flex gap-8">
        <div className="flex-1 min-w-0">
          {photos.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-white/40">
              <ImageIcon className="w-16 h-16 mb-4 opacity-20" />
              <p className="text-lg">No photos found</p>
              <p className="text-sm">Upload some memories to get started</p>
            </div>
          ) : viewMode === 'timeline' ? (
            <div className="space-y-12">
              {sortedDates.map(date => (
                <section key={date} id={`date-${date}`} className="scroll-mt-24">
                  <div className="flex items-baseline gap-4 mb-6 sticky top-16 z-30 bg-[#050505]/80 backdrop-blur-sm py-2">
                    <h2 className="text-2xl font-bold tracking-tight">
                      {dayjs(date).format("MMMM D")}
                    </h2>
                    <span className="text-white/40 font-medium">
                      {dayjs(date).format("YYYY")}
                    </span>
                    <div className="h-px flex-1 bg-white/10" />
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                    {groupedPhotos[date].map((photo) => (
                      <PhotoCard 
                        key={photo.id} 
                        photo={photo} 
                        onClick={() => setSelectedPhoto(photo)} 
                        token={token}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="space-y-12">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {aiAlbums.map((album, idx) => (
                  <motion.div 
                    key={idx}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.05 }}
                    className="group relative bg-white/5 border border-white/10 rounded-3xl p-4 hover:border-white/30 transition-all cursor-pointer"
                    onClick={() => {
                      setSearchQuery(album.name);
                      setViewMode('timeline');
                      fetchPhotos(album.name);
                    }}
                  >
                    <div className="aspect-video rounded-2xl overflow-hidden mb-4 bg-black relative">
                      <img 
                        src={`/uploads/${album.photos[0].path}?token=${token}`} 
                        className="w-full h-full object-cover opacity-60 group-hover:scale-105 transition-transform duration-500"
                        alt={album.name}
                      />
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div className="bg-black/60 backdrop-blur-md px-4 py-2 rounded-full border border-white/10">
                          <span className="text-xs font-bold uppercase tracking-widest">{album.photos.length} Photos</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-bold text-lg">{album.name}</h3>
                        <p className="text-xs text-white/40 flex items-center gap-1">
                          {album.type === 'tag' ? <Tag className="w-3 h-3" /> : <Calendar className="w-3 h-3" />}
                          {album.type === 'tag' ? 'AI Generated Tag' : 'Event Album'}
                        </p>
                      </div>
                      <ChevronRight className="w-5 h-5 text-white/20 group-hover:text-white transition-colors" />
                    </div>
                  </motion.div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Sidebar Navigation (Timeline only) */}
        {viewMode === 'timeline' && sortedDates.length > 0 && (
          <aside className="hidden lg:block w-48 sticky top-24 h-[calc(100vh-8rem)] overflow-y-auto pr-4 scrollbar-hide">
            <div className="space-y-8">
              {Array.from(new Set(sortedDates.map(d => dayjs(d).format("YYYY")))).map(year => (
                <div key={year}>
                  <h3 className="text-[10px] uppercase tracking-[0.2em] font-black text-white/20 mb-4">{year}</h3>
                  <div className="space-y-1">
                    {Array.from(new Set(sortedDates.filter(d => d.startsWith(year)).map(d => dayjs(d).format("MMMM")))).map(month => {
                      const firstDateOfmonth = sortedDates.find(d => d.startsWith(year) && dayjs(d).format("MMMM") === month);
                      return (
                        <button 
                          key={month}
                          onClick={() => firstDateOfmonth && scrollToDate(firstDateOfmonth)}
                          className="w-full text-left px-3 py-1.5 rounded-lg text-sm text-white/40 hover:text-white hover:bg-white/5 transition-all"
                        >
                          {month}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </aside>
        )}
      </main>

      {/* Modals */}
      <AnimatePresence>
        {isUploadOpen && (
          <UploadModal 
            token={token} 
            onClose={() => setIsUploadOpen(false)} 
            onSuccess={() => {
              setIsUploadOpen(false);
              fetchPhotos();
            }} 
            analyzeWithLangChain={analyzeWithLangChain}
          />
        )}
        {selectedPhoto && (
          <PhotoDetail 
            photo={selectedPhoto} 
            token={token}
            onClose={() => setSelectedPhoto(null)} 
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function AuthScreen({ setupNeeded, onLogin }: { setupNeeded: boolean, onLogin: (p: string, s: boolean) => void }) {
  const [password, setPassword] = useState("");

  return (
    <div className="min-h-screen bg-[#050505] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md bg-white/5 border border-white/10 p-8 rounded-3xl backdrop-blur-xl"
      >
        <div className="flex justify-center mb-6">
          <div className="w-16 h-16 bg-white rounded-2xl flex items-center justify-center">
            <Lock className="text-black w-8 h-8" />
          </div>
        </div>
        <h2 className="text-2xl font-bold text-white text-center mb-2">
          {setupNeeded ? "Setup Your Vault" : "Welcome Back"}
        </h2>
        <p className="text-white/40 text-center mb-8 text-sm">
          {setupNeeded 
            ? "Create a secure password to protect your memories." 
            : "Enter your password to access your private collection."}
        </p>
        <form onSubmit={(e) => { e.preventDefault(); onLogin(password, setupNeeded); }}>
          <input 
            type="password"
            placeholder="Enter password"
            className="w-full bg-white/10 border border-white/10 rounded-xl py-3 px-4 text-white mb-4 focus:outline-none focus:border-white/30 transition-colors"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
          <button className="w-full bg-white text-black font-bold py-3 rounded-xl hover:bg-white/90 transition-colors">
            {setupNeeded ? "Create Vault" : "Unlock"}
          </button>
        </form>
      </motion.div>
    </div>
  );
}

function PhotoCard({ photo, onClick, token }: { photo: Photo, onClick: () => void, token: string, key?: any }) {
  return (
    <motion.div 
      layoutId={`photo-${photo.id}`}
      onClick={onClick}
      className="group relative aspect-square overflow-hidden rounded-2xl bg-white/5 cursor-pointer border border-white/5 hover:border-white/20 transition-all"
    >
      <img 
        src={`/uploads/${photo.path}?token=${token}`} 
        alt={photo.original_name}
        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
        loading="lazy"
        onError={(e) => {
          (e.target as HTMLImageElement).src = "https://picsum.photos/seed/error/400/400";
        }}
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-4 flex flex-col justify-end">
        <p className="text-xs font-medium truncate">{photo.original_name}</p>
        <p className="text-[10px] text-white/60">{dayjs(photo.taken_date).format("MMM D, YYYY")}</p>
      </div>
    </motion.div>
  );
}

function UploadModal({ token, onClose, onSuccess, analyzeWithLangChain }: { token: string, onClose: () => void, onSuccess: () => void, analyzeWithLangChain: (b: string, m: string) => Promise<any> }) {
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);

  const onDrop = useCallback(async (acceptedFiles: File[]) => {
    setUploading(true);
    let completed = 0;
    
    for (const file of acceptedFiles) {
      const formData = new FormData();
      formData.append("photo", file);
      
      try {
        const res = await fetch("/api/photos/upload", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: formData
        });
        if (res.ok) {
          const data = await res.json();
          // Trigger AI analysis for the uploaded photo immediately
          if (data.photo) {
            const reader = new FileReader();
            reader.onloadend = async () => {
              try {
                const aiResult = await analyzeWithLangChain(reader.result as string, file.type);
                await fetch(`/api/photos/${data.photo.id}/ai`, {
                  method: "POST",
                  headers: { 
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                  },
                  body: JSON.stringify(aiResult)
                });
              } catch (err) {
                console.error("Post-upload AI analysis failed", err);
              }
            };
            reader.readAsDataURL(file);
          }
          completed++;
          setProgress(Math.round((completed / acceptedFiles.length) * 100));
        }
      } catch (e) {
        console.error("Upload failed for", file.name);
      }
    }
    
    setUploading(false);
    onSuccess();
  }, [token, onSuccess]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({ 
    onDrop,
    accept: { 'image/*': [] }
  } as any);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/80 backdrop-blur-sm"
      />
      <motion.div 
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="relative w-full max-w-xl bg-[#111] border border-white/10 rounded-3xl p-8 overflow-hidden"
      >
        <button onClick={onClose} className="absolute top-4 right-4 p-2 hover:bg-white/10 rounded-full transition-colors">
          <X className="w-5 h-5" />
        </button>
        
        <h2 className="text-2xl font-bold mb-6">Upload Memories</h2>
        
        <div 
          {...getRootProps()} 
          className={cn(
            "border-2 border-dashed rounded-2xl p-12 flex flex-col items-center justify-center text-center transition-colors cursor-pointer",
            isDragActive ? "border-white bg-white/5" : "border-white/10 hover:border-white/30",
            uploading && "pointer-events-none opacity-50"
          )}
        >
          <input {...getInputProps()} />
          <div className="w-16 h-16 bg-white/5 rounded-2xl flex items-center justify-center mb-4">
            {uploading ? <Loader2 className="w-8 h-8 animate-spin" /> : <Upload className="w-8 h-8 text-white/40" />}
          </div>
          {uploading ? (
            <div>
              <p className="text-lg font-medium mb-2">Uploading...</p>
              <div className="w-48 h-1 bg-white/10 rounded-full overflow-hidden">
                <div className="h-full bg-white transition-all duration-300" style={{ width: `${progress}%` }} />
              </div>
            </div>
          ) : (
            <>
              <p className="text-lg font-medium">Drag & drop photos here</p>
              <p className="text-sm text-white/40 mt-1">or click to select files</p>
            </>
          )}
        </div>
        
        <div className="mt-6 flex items-center gap-4 text-xs text-white/40">
          <div className="flex items-center gap-1">
            <Info className="w-3 h-3" />
            <span>EXIF data will be preserved</span>
          </div>
          <div className="flex items-center gap-1">
            <Tag className="w-3 h-3" />
            <span>AI will auto-tag your photos</span>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function PhotoDetail({ photo, token, onClose }: { photo: Photo, token: string, onClose: () => void }) {
  const exif = JSON.parse(photo.exif_data || "{}");
  const tags = photo.ai_tags ? photo.ai_tags.split(",").map(t => t.trim()) : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center sm:p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/95 backdrop-blur-md"
      />
      <motion.div 
        layoutId={`photo-${photo.id}`}
        className="relative w-full max-w-6xl h-full sm:h-[85vh] bg-[#0a0a0a] sm:rounded-3xl overflow-hidden flex flex-col md:flex-row border border-white/10"
      >
        <button onClick={onClose} className="absolute top-4 left-4 z-10 p-2 bg-black/50 hover:bg-black/80 rounded-full transition-colors">
          <X className="w-6 h-6" />
        </button>

        {/* Image Area */}
        <div className="flex-1 bg-black flex items-center justify-center overflow-hidden">
          <img 
            src={`/uploads/${photo.path}?token=${token}`} 
            alt={photo.original_name}
            className="max-w-full max-h-full object-contain"
          />
        </div>

        {/* Sidebar */}
        <div className="w-full md:w-80 border-l border-white/10 p-6 overflow-y-auto bg-[#0a0a0a]">
          <h3 className="text-lg font-bold mb-1 truncate" title={photo.original_name}>
            {photo.original_name}
          </h3>
          <p className="text-xs text-white/40 mb-6">
            {dayjs(photo.taken_date).format("MMMM D, YYYY [at] h:mm A")}
          </p>

          {photo.ai_description && (
            <div className="mb-6">
              <h4 className="text-[10px] uppercase tracking-widest text-white/40 font-bold mb-2 flex items-center gap-2">
                <Info className="w-3 h-3" /> AI Description
              </h4>
              <p className="text-sm leading-relaxed text-white/80 italic">
                "{photo.ai_description}"
              </p>
            </div>
          )}

          {tags.length > 0 && (
            <div className="mb-6">
              <h4 className="text-[10px] uppercase tracking-widest text-white/40 font-bold mb-2 flex items-center gap-2">
                <Tag className="w-3 h-3" /> AI Tags
              </h4>
              <div className="flex flex-wrap gap-2">
                {tags.map((tag, i) => (
                  <span key={i} className="px-2 py-1 bg-white/5 border border-white/10 rounded-md text-[10px] hover:bg-white/10 transition-colors">
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-6">
            <div>
              <h4 className="text-[10px] uppercase tracking-widest text-white/40 font-bold mb-3 flex items-center gap-2">
                <Grid className="w-3 h-3" /> Technical Info
              </h4>
              <div className="grid grid-cols-2 gap-4">
                <InfoItem label="Size" value={`${(photo.size / 1024 / 1024).toFixed(2)} MB`} />
                <InfoItem label="Type" value={photo.mime_type.split("/")[1].toUpperCase()} />
              </div>
            </div>

            {exif.tags && (
              <div>
                <h4 className="text-[10px] uppercase tracking-widest text-white/40 font-bold mb-3 flex items-center gap-2">
                  <Camera className="w-3 h-3" /> Camera Details
                </h4>
                <div className="space-y-3">
                  <InfoItem label="Model" value={exif.tags.Model || "Unknown"} />
                  <InfoItem label="Make" value={exif.tags.Make || "Unknown"} />
                  <div className="grid grid-cols-2 gap-4 pt-2">
                    <InfoItem label="Aperture" value={exif.tags.FNumber ? `f/${exif.tags.FNumber}` : "N/A"} />
                    <InfoItem label="ISO" value={exif.tags.ISO ? String(exif.tags.ISO) : "N/A"} />
                    <InfoItem label="Exposure" value={exif.tags.ExposureTime ? `1/${Math.round(1/exif.tags.ExposureTime)}s` : "N/A"} />
                    <InfoItem label="Focal" value={exif.tags.FocalLength ? `${exif.tags.FocalLength}mm` : "N/A"} />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function InfoItem({ label, value }: { label: string, value: string }) {
  return (
    <div>
      <p className="text-[10px] text-white/30 mb-0.5">{label}</p>
      <p className="text-xs font-medium">{value}</p>
    </div>
  );
}
