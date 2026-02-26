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
  FolderHeart,
  QrCode,
  Smartphone,
  CheckCircle2,
  RefreshCw,
  Map as MapIcon,
  MapPin,
  Navigation,
  Trash2
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Fix Leaflet marker icon issue
// @ts-ignore
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});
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
  latitude?: number;
  longitude?: number;
  location_name?: string;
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
  const [isRemoteImportOpen, setIsRemoteImportOpen] = useState(false);
  const [aiResponse, setAiResponse] = useState<{ message: string, thinking: string, count?: number } | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<'timeline' | 'albums' | 'map'>('timeline');
  const [guessYouLikeAlbum, setGuessYouLikeAlbum] = useState<{ name: string, photos: Photo[] } | null>(null);
  const [isGeneratingGuess, setIsGeneratingGuess] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<{ message: string, onConfirm: () => void } | null>(null);
  const [notification, setNotification] = useState<{ message: string, type: 'success' | 'error' | 'info' } | null>(null);

  const showNotification = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 3000);
  };

  const recordInteraction = async (type: string, value: string) => {
    if (!token) return;
    try {
      await fetch("/api/interactions", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ type, value })
      });
    } catch (e) {
      console.error("Failed to record interaction");
    }
  };

  const generateGuessYouLike = async () => {
    if (!token || isGeneratingGuess || photos.length === 0) return;
    setIsGeneratingGuess(true);
    
    try {
      const res = await fetch("/api/interactions/summary", {
        headers: { Authorization: `Bearer ${token}` }
      });
      const summary = await res.json();
      
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error("API Key not found");

      const model = new ChatGoogleGenerativeAI({
        model: "gemini-3-flash-preview",
        apiKey: apiKey,
      });

      const message = new HumanMessage({
        content: `你是一个专业的相册推荐助手。
        当前时间: ${summary.currentTime}
        用户最近的搜索词: ${summary.searches.map((s: any) => s.value).join(", ")}
        用户点击过的标签: ${summary.tags.map((t: any) => t.value).join(", ")}
        用户点击过的相册: ${summary.albums.map((a: any) => a.value).join(", ")}
        
        基于以上信息和当前季节/时间，请为用户推荐一个“猜你喜欢”的相册主题。
        这个主题应该是一个具体的关键词（中文），能够用于搜索现有的照片。
        同时给出一个吸引人的相册名称。
        
        请以 JSON 格式返回：
        - keyword: 用于搜索照片的关键词。
        - albumName: 相册的标题（例如：冬日暖阳、回忆里的老地方、最近的旅行）。
        
        只返回 JSON。`
      });

      const response = await model.invoke([message]);
      const content = typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
      const result = JSON.parse(content);
      
      const searchResults = await fetchPhotos(result.keyword);
      if (searchResults.length > 0) {
        setGuessYouLikeAlbum({
          name: result.albumName,
          photos: searchResults.slice(0, 12)
        });
      }
    } catch (e) {
      console.error("Failed to generate Guess You Like album", e);
    } finally {
      setIsGeneratingGuess(false);
    }
  };

  useEffect(() => {
    if (viewMode === 'albums' && !guessYouLikeAlbum) {
      generateGuessYouLike();
    }
  }, [viewMode]);

  // Extract all unique tags
  const allTags = Array.from(new Set(photos.flatMap((p: Photo) => p.ai_tags ? p.ai_tags.split(',').map(t => t.trim()) : []))).filter(Boolean).sort() as string[];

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
    // Handle remote upload route
    if (window.location.pathname === "/remote-upload") {
      const params = new URLSearchParams(window.location.search);
      const remoteToken = params.get("token");
      if (remoteToken) {
        localStorage.setItem("vault_token", remoteToken);
        setToken(remoteToken);
        setIsUploadOpen(true); // Open upload modal immediately for mobile
        // Clear URL params to avoid re-setting
        window.history.replaceState({}, document.title, "/");
      }
    }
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

  const fetchPhotos = async (query?: string): Promise<Photo[]> => {
    setLoading(true);
    try {
      const baseUrl = query ? `/api/photos/search?q=${encodeURIComponent(query)}` : "/api/photos";
      const url = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setPhotos(data);
        return data;
      } else if (res.status === 401) {
        handleLogout();
      }
    } catch (e) {
      console.error("Failed to fetch photos");
    } finally {
      setLoading(false);
    }
    return [];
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
        showNotification(data.error || "Authentication failed", "error");
      }
    } catch (e) {
      showNotification("An error occurred", "error");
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
    setAiResponse({ message: "", thinking: "正在理解您的搜索意图..." });
    
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error("API Key not found");

      const model = new ChatGoogleGenerativeAI({
        model: "gemini-3-flash-preview",
        apiKey: apiKey,
      });

      const message = new HumanMessage({
        content: `你是一个专业的相册智能助手。用户输入了一句搜索指令： "${searchQuery}"。
        你的任务是：
        1. 提取出最关键的搜索关键词（中文），用于匹配照片的描述和标签。
        2. 给用户一个简短、友好的回复，说明你找到了什么。
        3. 如果用户问了数量相关的问题（例如“有多少张”），请在回复中预留一个占位符 {count}，我稍后会填入实际搜索到的数量。
        
        请以 JSON 格式返回，包含以下字段：
        - keywords: 提取出的关键词字符串，用空格分隔。
        - thinking: 你的思考过程（例如：用户想看冬天的照片，我将搜索“雪”、“冬季”、“冰”等关键词）。
        - reply: 你对用户的回复（例如：好的，我为您找到了 {count} 张充满冬日气息的照片...）。
        
        只返回 JSON，不要有任何其他文字。`
      });

      const response = await model.invoke([message]);
      const content = typeof response.content === 'string' ? response.content : JSON.stringify(response.content);
      const result = JSON.parse(content);
      
      console.log("AI Search Result:", result);
      recordInteraction('search', searchQuery);
      const searchResults = await fetchPhotos(result.keywords);
      
      setAiResponse({
        message: result.reply.replace("{count}", searchResults.length.toString()),
        thinking: result.thinking,
        count: searchResults.length
      });
    } catch (e) {
      console.error("AI Search failed", e);
      setAiResponse({
        message: "抱歉，我刚才走神了，尝试直接为您搜索...",
        thinking: "AI 解析失败"
      });
      fetchPhotos(searchQuery);
    } finally {
      setIsAISearching(false);
    }
  };

  const clearSearch = () => {
    setSearchQuery("");
    setSelectedTags([]);
    setAiResponse(null);
    fetchPhotos();
  };

  const toggleTag = (tag: string) => {
    recordInteraction('tag_click', tag);
    setSelectedTags(prev => {
      const next = prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag];
      
      // When filtering by tags, automatically switch to timeline view to show results
      setViewMode('timeline');
      
      if (next.length > 0) {
        fetchPhotos(next.join(" "));
      } else {
        fetchPhotos();
      }
      return next;
    });
  };

  const handleDeletePhoto = async (id: number) => {
    console.log("Attempting to delete photo:", id);
    if (!token) {
      showNotification("登录已过期，请重新登录", "error");
      return;
    }
    
    setConfirmDialog({
      message: "确定要删除这张照片吗？此操作不可撤销。",
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/photos/${id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` }
          });
          if (res.ok) {
            setSelectedPhoto(null);
            setGuessYouLikeAlbum(null); // Force regeneration of AI recommendation
            await fetchPhotos(searchQuery);
            showNotification("照片已删除", "success");
          } else {
            const errorData = await res.json();
            showNotification(errorData.error || "删除失败", "error");
          }
        } catch (e) {
          showNotification("删除过程中出错", "error");
        }
        setConfirmDialog(null);
      }
    });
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
        showNotification("没有需要扫描的照片", "info");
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

          const aiResult = await (analyzeWithLangChain as any)(base64, photo.mime_type, photo.latitude, photo.longitude);
          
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

      showNotification(`AI 扫描完成！共处理了 ${count} 张照片。`, "success");
      fetchPhotos();
    } catch (e) {
      showNotification("扫描过程中出错", "error");
    } finally {
      setIsScanning(false);
    }
  };

  const analyzeWithLangChain = async (base64: string, mimeType: string, lat?: number, lng?: number) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("API Key not found");

    const model = new ChatGoogleGenerativeAI({
      model: "gemini-2.5-flash-image",
      apiKey: apiKey,
    });

    const locationInfo = (lat && lng) ? `。这张照片包含地理位置信息（纬度: ${lat}, 经度: ${lng}），请在描述中尝试提及具体的地理位置或地名。` : "";

    const message = new HumanMessage({
      content: [
        {
          type: "text",
          text: `请用中文描述这张照片（一句话），并提供5个以逗号分隔的标签。${locationInfo}
          同时，如果能识别出具体地名，请在返回中包含地名。
          格式如下：
          描述: [描述内容]
          标签: [标签1, 标签2, ...]
          地名: [识别出的地名，若无则填“未知”]`,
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
    const locationMatch = text.match(/地名:\s*(.*)/);

    return {
      description: descriptionMatch ? descriptionMatch[1].trim() : "",
      tags: tagsMatch ? tagsMatch[1].trim() : "",
      location_name: locationMatch && locationMatch[1].trim() !== "未知" ? locationMatch[1].trim() : undefined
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
              <button 
                onClick={() => setViewMode('map')}
                className={cn(
                  "p-1.5 rounded-full transition-all",
                  viewMode === 'map' ? "bg-white text-black shadow-lg" : "text-white/40 hover:text-white"
                )}
                title="Photo Map"
              >
                <MapIcon className="w-4 h-4" />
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
              onClick={() => setIsRemoteImportOpen(true)}
              className="p-2 hover:bg-white/10 rounded-full transition-colors text-white/60 hover:text-white"
              title="Remote Import"
            >
              <Smartphone className="w-5 h-5" />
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
      <main className="max-w-7xl mx-auto px-4 py-8 flex gap-8 pb-32">
        <div className="flex-1 min-w-0">
          {/* Search Status & Clear Button */}
          {(searchQuery || selectedTags.length > 0 || aiResponse) && (
            <motion.div 
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              className="mb-6 flex items-center justify-between bg-white/5 border border-white/10 rounded-2xl p-4"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-white/10 rounded-full flex items-center justify-center">
                  <Search className="w-4 h-4 text-white/60" />
                </div>
                <div>
                  <p className="text-sm font-medium">
                    {searchQuery ? `正在查看 "${searchQuery}" 的搜索结果` : "正在按标签筛选"}
                  </p>
                  <p className="text-[10px] text-white/40 uppercase tracking-wider">
                    找到 {photos.length} 张相关照片
                  </p>
                </div>
              </div>
              <button 
                onClick={clearSearch}
                className="flex items-center gap-2 px-4 py-2 bg-white/10 hover:bg-white/20 rounded-xl text-xs font-bold transition-all"
              >
                <X className="w-3.5 h-3.5" />
                返回全部照片
              </button>
            </motion.div>
          )}

          {/* Tag Filtering Bar */}
          {allTags.length > 0 && (
            <div className="mb-8 overflow-x-auto scrollbar-hide flex items-center gap-2 pb-2">
              <div className="flex items-center gap-2 px-1">
                <Tag className="w-4 h-4 text-white/20 shrink-0" />
                {allTags.map(tag => (
                  <button
                    key={tag}
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      "px-3 py-1 rounded-full text-xs font-medium transition-all whitespace-nowrap border",
                      selectedTags.includes(tag) 
                        ? "bg-white text-black border-white" 
                        : "bg-white/5 text-white/60 border-white/10 hover:border-white/30 hover:text-white"
                    )}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          )}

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
          ) : viewMode === 'albums' ? (
            <div className="space-y-12">
              {guessYouLikeAlbum && (
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="relative overflow-hidden rounded-[2.5rem] bg-gradient-to-br from-indigo-500/20 via-purple-500/20 to-pink-500/20 border border-white/10 p-8 mb-12"
                >
                  <div className="relative z-10 flex flex-col md:flex-row items-center gap-8">
                    <div className="w-full md:w-64 aspect-square rounded-3xl overflow-hidden shadow-2xl rotate-3 hover:rotate-0 transition-transform duration-500">
                      <img 
                        src={`/uploads/${guessYouLikeAlbum.photos[0].path}?token=${token}`} 
                        className="w-full h-full object-cover"
                        alt="Guess You Like"
                      />
                    </div>
                    <div className="flex-1 text-center md:text-left">
                      <div className="inline-flex items-center gap-2 px-3 py-1 bg-white/10 backdrop-blur-md rounded-full border border-white/10 mb-4">
                        <span className="w-2 h-2 bg-pink-500 rounded-full animate-pulse" />
                        <span className="text-[10px] font-bold uppercase tracking-widest text-white/80">Guess You Like</span>
                      </div>
                      <h2 className="text-4xl md:text-5xl font-black mb-4 tracking-tighter">
                        {guessYouLikeAlbum.name}
                      </h2>
                      <p className="text-white/60 mb-8 max-w-lg">
                        基于您的搜索历史、点击偏好以及当前时间，我们为您精心挑选了这些瞬间。
                      </p>
                      <button 
                        onClick={() => {
                          recordInteraction('album_click', guessYouLikeAlbum.name);
                          setSearchQuery(guessYouLikeAlbum.name);
                          setViewMode('timeline');
                          setPhotos(guessYouLikeAlbum.photos);
                        }}
                        className="px-8 py-4 bg-white text-black font-bold rounded-2xl hover:scale-105 active:scale-95 transition-all shadow-xl"
                      >
                        立即查看
                      </button>
                    </div>
                  </div>
                  {/* Background Accents */}
                  <div className="absolute top-0 right-0 w-64 h-64 bg-purple-500/10 blur-[100px] -mr-32 -mt-32" />
                  <div className="absolute bottom-0 left-0 w-64 h-64 bg-indigo-500/10 blur-[100px] -ml-32 -mb-32" />
                </motion.div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {aiAlbums.map((album, idx) => (
                  <motion.div 
                    key={idx}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.05 }}
                    className="group relative bg-white/5 border border-white/10 rounded-3xl p-4 hover:border-white/30 transition-all cursor-pointer"
                    onClick={() => {
                      recordInteraction('album_click', album.name);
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
          ) : (
            <div className="h-[calc(100vh-16rem)] rounded-3xl overflow-hidden border border-white/10 bg-white/5">
              <MapContainer 
                center={[35, 105]} 
                zoom={4} 
                style={{ height: '100%', width: '100%' }}
                className="z-0"
              >
                <TileLayer
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                />
                {photos.filter(p => p.latitude && p.longitude).map(photo => (
                  <Marker 
                    key={photo.id} 
                    position={[photo.latitude!, photo.longitude!]}
                  >
                    <Popup className="custom-popup">
                      <div className="w-48">
                        <img 
                          src={`/uploads/${photo.path}?token=${token}`} 
                          className="w-full aspect-square object-cover rounded-lg mb-2"
                        />
                        <p className="text-xs font-bold truncate">{photo.original_name}</p>
                        <p className="text-[10px] text-gray-500">{photo.location_name || "未知地点"}</p>
                      </div>
                    </Popup>
                  </Marker>
                ))}
              </MapContainer>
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

      {/* AI Conversational Search Bar at Bottom */}
      <div className="fixed bottom-0 left-0 right-0 z-50 p-4 pointer-events-none">
        <div className="max-w-3xl mx-auto pointer-events-auto">
          <AnimatePresence>
            {aiResponse && (
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 20 }}
                className="mb-4 bg-black/90 backdrop-blur-xl border border-white/10 rounded-2xl p-4 shadow-2xl"
              >
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 bg-white rounded-lg flex items-center justify-center shrink-0">
                    <Camera className="text-black w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    {aiResponse.thinking && (
                      <div className="flex items-center gap-2 mb-1">
                        <Loader2 className={cn("w-3 h-3 text-white/40", isAISearching && "animate-spin")} />
                        <span className="text-[10px] uppercase tracking-widest text-white/40 font-bold">
                          Thinking: {aiResponse.thinking}
                        </span>
                      </div>
                    )}
                    <p className="text-sm text-white/90 leading-relaxed">
                      {aiResponse.message || "正在处理您的请求..."}
                    </p>
                  </div>
                  <button 
                    onClick={() => setAiResponse(null)}
                    className="p-1 hover:bg-white/10 rounded-full text-white/40"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="relative group">
            <div className="absolute inset-0 bg-white/5 backdrop-blur-2xl rounded-2xl -m-1 opacity-0 group-focus-within:opacity-100 transition-opacity" />
            <form 
              onSubmit={(e) => { e.preventDefault(); handleAISearch(); }}
              className="relative bg-white/10 border border-white/20 rounded-2xl flex items-center p-1 shadow-2xl"
            >
              <div className="pl-4 pr-2 text-white/40">
                <Search className="w-5 h-5" />
              </div>
              <input 
                type="text"
                placeholder="与 AI 对话搜索：'找出去年夏天在海边的照片'..."
                className="flex-1 bg-transparent py-4 text-sm focus:outline-none"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button 
                  type="button"
                  onClick={clearSearch}
                  className="p-2 hover:bg-white/10 rounded-full text-white/40 mr-1"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="submit"
                disabled={isAISearching || !searchQuery.trim()}
                className={cn(
                  "mx-1 px-6 py-3 rounded-xl font-bold text-sm transition-all flex items-center gap-2",
                  isAISearching || !searchQuery.trim()
                    ? "bg-white/5 text-white/20 cursor-not-allowed"
                    : "bg-white text-black hover:bg-white/90 active:scale-95"
                )}
              >
                {isAISearching ? <Loader2 className="w-4 h-4 animate-spin" /> : <ChevronRight className="w-4 h-4" />}
                <span>AI 搜索</span>
              </button>
            </form>
          </div>
        </div>
      </div>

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
        {isRemoteImportOpen && (
          <RemoteImportModal 
            token={token!} 
            onClose={() => setIsRemoteImportOpen(false)} 
            onRefresh={fetchPhotos}
          />
        )}
        {selectedPhoto && (
          <PhotoDetail 
            photo={selectedPhoto} 
            token={token!}
            onClose={() => setSelectedPhoto(null)} 
            onDelete={handleDeletePhoto}
          />
        )}
      </AnimatePresence>

      {/* Custom Dialogs */}
      <AnimatePresence>
        {confirmDialog && (
          <ConfirmDialog 
            message={confirmDialog.message} 
            onConfirm={confirmDialog.onConfirm} 
            onCancel={() => setConfirmDialog(null)} 
          />
        )}
        {notification && (
          <Notification 
            message={notification.message} 
            type={notification.type} 
            onClose={() => setNotification(null)} 
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function ConfirmDialog({ message, onConfirm, onCancel }: { message: string, onConfirm: () => void, onCancel: () => void }) {
  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onCancel}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative w-full max-w-sm bg-[#1a1a1a] border border-white/10 rounded-3xl p-6 shadow-2xl"
      >
        <h3 className="text-xl font-bold mb-2">确认操作</h3>
        <p className="text-white/60 mb-8">{message}</p>
        <div className="flex gap-3">
          <button 
            onClick={onCancel}
            className="flex-1 px-4 py-3 bg-white/5 hover:bg-white/10 rounded-xl font-bold transition-colors"
          >
            取消
          </button>
          <button 
            onClick={onConfirm}
            className="flex-1 px-4 py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold transition-colors"
          >
            确认删除
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function Notification({ message, type, onClose }: { message: string, type: 'success' | 'error' | 'info', onClose: () => void }) {
  const icons = {
    success: <CheckCircle2 className="w-5 h-5 text-emerald-500" />,
    error: <X className="w-5 h-5 text-red-500" />,
    info: <Info className="w-5 h-5 text-blue-500" />
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 50 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 50 }}
      className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[200] flex items-center gap-3 px-6 py-4 bg-[#1a1a1a] border border-white/10 rounded-2xl shadow-2xl min-w-[300px]"
    >
      {icons[type]}
      <p className="text-sm font-medium flex-1">{message}</p>
      <button onClick={onClose} className="p-1 hover:bg-white/5 rounded-lg transition-colors">
        <X className="w-4 h-4 text-white/40" />
      </button>
    </motion.div>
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
                const aiResult = await (analyzeWithLangChain as any)(reader.result as string, file.type, data.photo.latitude, data.photo.longitude);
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

function PhotoDetail({ photo, token, onClose, onDelete }: { photo: Photo, token: string, onClose: () => void, onDelete: (id: number) => void }) {
  const exif = JSON.parse(photo.exif_data || "{}");
  const tags = photo.ai_tags ? photo.ai_tags.split(",").map(t => t.trim()) : [];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center sm:p-4">
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/95 backdrop-blur-md"
      />
      <motion.div 
        layoutId={`photo-${photo.id}`}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-6xl h-full sm:h-[85vh] bg-[#0a0a0a] sm:rounded-3xl overflow-hidden flex flex-col md:flex-row border border-white/10"
      >
        <div className="absolute top-4 left-4 z-10 flex gap-2">
          <button onClick={onClose} className="p-2 bg-black/50 hover:bg-black/80 rounded-full transition-colors">
            <X className="w-6 h-6" />
          </button>
          <button 
            onClick={(e) => {
              console.log("Delete button clicked for photo:", photo.id);
              e.stopPropagation();
              onDelete(photo.id);
            }} 
            className="p-3 bg-red-600 hover:bg-red-700 text-white rounded-full shadow-lg transition-all active:scale-90 cursor-pointer"
            title="Delete Photo"
          >
            <Trash2 className="w-6 h-6" />
          </button>
        </div>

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

          {(photo.location_name || (photo.latitude && photo.longitude)) && (
            <div className="mb-6">
              <h4 className="text-[10px] uppercase tracking-widest text-white/40 font-bold mb-2 flex items-center gap-2">
                <MapPin className="w-3 h-3" /> Location
              </h4>
              <div className="bg-white/5 border border-white/10 rounded-xl p-3">
                <p className="text-sm font-medium text-white/90 mb-1">
                  {photo.location_name || "已识别地理位置"}
                </p>
                {photo.latitude && photo.longitude && (
                  <p className="text-[10px] text-white/40 font-mono">
                    {photo.latitude.toFixed(4)}°N, {photo.longitude.toFixed(4)}°E
                  </p>
                )}
              </div>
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

function RemoteImportModal({ token, onClose, onRefresh }: { token: string, onClose: () => void, onRefresh: () => void }) {
  const remoteUrl = `${window.location.origin}/remote-upload?token=${token}`;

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
        className="relative w-full max-w-md bg-[#111] border border-white/10 rounded-3xl p-8 text-center"
      >
        <button onClick={onClose} className="absolute top-4 right-4 p-2 hover:bg-white/10 rounded-full transition-colors">
          <X className="w-5 h-5" />
        </button>
        
        <div className="w-16 h-16 bg-white/5 rounded-2xl flex items-center justify-center mx-auto mb-6">
          <QrCode className="w-8 h-8 text-white" />
        </div>
        
        <h2 className="text-2xl font-bold mb-2">远程导入图片</h2>
        <p className="text-sm text-white/40 mb-8">请使用手机扫描下方二维码，即可在手机上选择并上传图片到此相册。</p>
        
        <div className="bg-white p-4 rounded-2xl inline-block mb-8">
          <QRCodeSVG value={remoteUrl} size={200} level="H" />
        </div>
        
        <div className="space-y-4">
          <button 
            onClick={() => { onRefresh(); onClose(); }}
            className="w-full bg-white text-black font-bold py-3 rounded-xl hover:bg-white/90 transition-colors flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            <span>上传完成，刷新相册</span>
          </button>
          
          <div className="flex items-center gap-3 text-left p-4 bg-white/5 rounded-2xl border border-white/5">
            <div className="w-8 h-8 rounded-full bg-emerald-500/20 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            </div>
            <p className="text-xs text-white/60">无需在手机上重新登录，扫描即连</p>
          </div>
          <p className="text-[10px] text-white/20 break-all">{remoteUrl}</p>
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
