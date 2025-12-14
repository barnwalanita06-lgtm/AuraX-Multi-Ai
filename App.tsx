import React, { useState, useEffect, useRef } from 'react';
import { 
  Menu, Moon, Sun, Send, Image as ImageIcon, Video, Mic, 
  MapPin, Sparkles, Plus, X, Upload, MessageSquare, 
  MonitorPlay, Zap, Volume2, Search, Compass, MoreVertical, Clock,
  Trash2, History, Clipboard, Check, Play, SlidersHorizontal, AudioLines, Pause,
  FileText
} from 'lucide-react';
import { AppMode, ChatMessage, ChatSession } from './types';
import * as GeminiService from './services/geminiService';
import LiveVisualizer from './components/LiveVisualizer';
import Lightbox from './components/Lightbox';
import { GoogleGenAI, LiveServerMessage, Modality } from "@google/genai";

// Global for Live API
let liveSessionPromise: Promise<any> | null = null;

// --- Helper Components for Rendering ---

const CodeBlock: React.FC<{ language: string, code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="my-4 rounded-lg overflow-hidden bg-[#1e1e1e] border border-slate-700 shadow-md not-prose">
      <div className="flex items-center justify-between px-4 py-2 bg-[#2d2d2d] border-b border-slate-700">
        <span className="text-xs font-mono text-slate-300 lowercase">{language || 'code'}</span>
        <button 
          onClick={handleCopy}
          className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors"
        >
          {copied ? <Check size={14} className="text-green-500" /> : <Clipboard size={14} />}
          {copied ? 'Copied!' : 'Copy code'}
        </button>
      </div>
      <div className="p-4 overflow-x-auto">
        <code className="text-sm font-mono text-[#d4d4d4] whitespace-pre">{code}</code>
      </div>
    </div>
  );
};

const MessageContent = ({ text }: { text: string }) => {
  // Regex to match code blocks: ```lang ... ```
  // Using a loop to safely split and preserve order
  const parts: { type: 'text' | 'code', content: string, language?: string }[] = [];
  let lastIndex = 0;
  // Regex matches ```lang\ncode``` or ```\ncode```
  // We make the language optional and case insensitive
  const regex = /```(\w+)?\n([\s\S]*?)```/g;
  let match;

  while ((match = regex.exec(text)) !== null) {
    // Push text before code
    if (match.index > lastIndex) {
      parts.push({ type: 'text', content: text.slice(lastIndex, match.index) });
    }
    
    // Push code block
    parts.push({ type: 'code', language: match[1] || '', content: match[2] });
    
    lastIndex = regex.lastIndex;
  }
  
  // Push remaining text
  if (lastIndex < text.length) {
    parts.push({ type: 'text', content: text.slice(lastIndex) });
  }

  // If no code blocks found, return text as is
  if (parts.length === 0) {
      return <div className="whitespace-pre-wrap">{text}</div>;
  }

  return (
    <>
      {parts.map((part, index) => {
        if (part.type === 'code') {
          return <CodeBlock key={index} language={part.language || ''} code={part.content} />;
        }
        return (
            <span key={index} className="whitespace-pre-wrap">{part.content}</span>
        );
      })}
    </>
  );
};

const App: React.FC = () => {
  // --- Global State ---
  const [mode, setMode] = useState<AppMode>(AppMode.CHAT);
  const [isDarkMode, setIsDarkMode] = useState(false); // Default to light like screenshot
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  
  // --- UI State ---
  const [showWelcome, setShowWelcome] = useState(true);
  const [lightboxState, setLightboxState] = useState<{isOpen: boolean, content: string | null, type: 'image' | 'video'}>({
    isOpen: false, content: null, type: 'image'
  });
  const [isMenuOpen, setIsMenuOpen] = useState(false); // Dropdown for attachments
  const [showConfig, setShowConfig] = useState(false); // For sliders menu

  // --- Chat State ---
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [isSearch, setIsSearch] = useState(false);
  const [useProModel, setUseProModel] = useState(false); // "Fast" vs "Pro"
  const [chatLoading, setChatLoading] = useState(false);
  
  // Attachments
  const [attachedImage, setAttachedImage] = useState<File | null>(null);
  const [attachedVideo, setAttachedVideo] = useState<File | null>(null);
  const [attachedPdf, setAttachedPdf] = useState<File | null>(null);
  
  // --- Dictation State ---
  const [isDictating, setIsDictating] = useState(false);

  // --- History State ---
  // Load initial history from localStorage
  const [chatHistory, setChatHistory] = useState<ChatSession[]>(() => {
    try {
      const saved = localStorage.getItem('auraX_history');
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      // Rehydrate Dates
      return parsed.map((session: any) => ({
        ...session,
        timestamp: new Date(session.timestamp),
        messages: session.messages.map((m: any) => ({
          ...m,
          timestamp: new Date(m.timestamp)
        }))
      }));
    } catch (e) {
      console.error("Failed to load history", e);
      return [];
    }
  });
  
  const [currentSessionId, setCurrentSessionId] = useState<string>(Date.now().toString());

  // --- Specific Mode States (kept for specialized UIs) ---
  const [imgPrompt, setImgPrompt] = useState('');
  const [generatedImage, setGeneratedImage] = useState<string | null>(null);
  const [generatedVideo, setGeneratedVideo] = useState<string | null>(null);
  const [isLiveConnected, setIsLiveConnected] = useState(false);
  
  // Refs
  const liveAudioContextRef = useRef<AudioContext | null>(null);
  const liveInputContextRef = useRef<AudioContext | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<any>(null);

  // --- Theme Effect ---
  useEffect(() => {
    if (isDarkMode) document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [isDarkMode]);

  // --- Auto Scroll ---
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [messages, chatLoading]);

  // --- History Sync Effect ---
  // Automatically saves/updates the current session in history when messages change
  useEffect(() => {
    if (messages.length === 0) return;

    setChatHistory(prev => {
      const index = prev.findIndex(s => s.id === currentSessionId);
      
      // Generate a title from the first user message if possible
      const firstUserMsg = messages.find(m => m.role === 'user');
      const title = firstUserMsg 
        ? (firstUserMsg.text.slice(0, 30) + (firstUserMsg.text.length > 30 ? '...' : '')) 
        : 'New Conversation';

      const sessionData: ChatSession = {
        id: currentSessionId,
        title,
        timestamp: new Date(),
        messages: messages,
        mode: mode
      };

      let newHistory;
      if (index >= 0) {
        // Update existing session
        newHistory = [...prev];
        newHistory[index] = sessionData;
      } else {
        // Create new session at the top
        newHistory = [sessionData, ...prev];
      }
      return newHistory;
    });
  }, [messages, currentSessionId, mode]);

  // --- Persist History to LocalStorage ---
  useEffect(() => {
    localStorage.setItem('auraX_history', JSON.stringify(chatHistory));
  }, [chatHistory]);

  // --- Handlers ---

  const startNewChat = () => {
    const newId = Date.now().toString();
    setCurrentSessionId(newId);
    setMessages([]);
    setMode(AppMode.CHAT);
    setShowWelcome(true);
    setAttachedImage(null);
    setAttachedVideo(null);
    setAttachedPdf(null);
    setGeneratedImage(null);
    setGeneratedVideo(null);
    setIsSidebarOpen(false);
    setUseProModel(false);
  };

  const loadSession = (session: ChatSession) => {
    setCurrentSessionId(session.id);
    setMessages(session.messages);
    setMode(session.mode);
    setShowWelcome(false);
    setIsSidebarOpen(false);
  };

  const deleteSession = (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    setChatHistory(prev => prev.filter(s => s.id !== sessionId));
    if (currentSessionId === sessionId) {
        startNewChat();
    }
  };

  const switchToMode = (newMode: AppMode) => {
    setMode(newMode);
    setShowWelcome(false); // Specialized modes don't use the standard welcome screen usually
    setIsSidebarOpen(false);
  };

  const fileToBase64 = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = error => reject(error);
    });
  };

  // --- Dictation Handler ---
  const toggleDictation = () => {
    if (isDictating) {
        if (recognitionRef.current) recognitionRef.current.stop();
        setIsDictating(false);
        return;
    }

    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
        alert("Voice input is not supported in this browser.");
        return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';

    recognition.onstart = () => setIsDictating(true);
    recognition.onend = () => setIsDictating(false);
    recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        setInput(prev => prev + (prev ? ' ' : '') + transcript);
    };

    recognitionRef.current = recognition;
    recognition.start();
  };

  const handleSendMessage = async () => {
    if (!input.trim() && !attachedImage && !attachedVideo && !attachedPdf) return;
    
    setShowWelcome(false);
    
    // 1. Video Analysis
    if (attachedVideo) {
        handleAnalyzeVideoInput();
        return;
    }

    // 2. Image Generation (Implicit)
    if (mode === AppMode.IMAGE || (input.toLowerCase().startsWith('create image') || input.toLowerCase().startsWith('generate image'))) {
       handleImageGenerationInput();
       return;
    }

    // 3. Video Generation (Implicit)
    if (mode === AppMode.VIDEO || (input.toLowerCase().includes('generate video') || input.toLowerCase().includes('create video'))) {
       handleVideoGenerationInput();
       return;
    }
    
    // 4. Standard Chat / Image Analysis / PDF Analysis / Grounding
    let base64Image = undefined;
    if (attachedImage) {
        try {
            base64Image = await fileToBase64(attachedImage);
        } catch (e) {
            console.error("Failed to convert image", e);
        }
    }

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      text: input || (attachedPdf ? `Analyze this PDF: ${attachedPdf.name}` : ''),
      timestamp: new Date(),
      images: base64Image ? [base64Image] : undefined
    };

    // If PDF, maybe we add a note in the UI or handle differently
    // For now we just treat it as text in the bubble + a file indicator
    if (attachedPdf) {
        userMsg.text = input || `Analyze ${attachedPdf.name}`;
    }

    setMessages(prev => [...prev, userMsg]);
    setInput('');
    const currentPdf = attachedPdf; // Capture ref
    setAttachedImage(null);
    setAttachedPdf(null);
    setChatLoading(true);

    const modelMsgId = (Date.now() + 1).toString();
    setMessages(prev => [...prev, { id: modelMsgId, role: 'model', text: '', timestamp: new Date() }]);

    try {
        const history = messages.map(m => ({
            role: m.role,
            parts: [{ text: m.text }]
        }));

        const result = await GeminiService.streamChat(
            history, 
            userMsg.text, 
            (chunkText) => {
                setMessages(prev => prev.map(m => m.id === modelMsgId ? { ...m, text: chunkText } : m));
            },
            attachedImage || undefined,
            currentPdf || undefined, 
            isThinking, 
            isSearch
        );

        if (result.groundingMetadata) {
            setMessages(prev => prev.map(m => m.id === modelMsgId ? { ...m, grounding: result.groundingMetadata } : m));
        }

    } catch (e) {
        setMessages(prev => prev.map(m => m.id === modelMsgId ? { ...m, text: "I encountered an error. Please try again." } : m));
    } finally {
        setChatLoading(false);
    }
  };

  const handleImageGenerationInput = async () => {
      const prompt = input || imgPrompt;
      if (!prompt) return;
      
      const userMsg: ChatMessage = {
        id: Date.now().toString(),
        role: 'user',
        text: `Generate image: ${prompt}`,
        timestamp: new Date()
      };
      setMessages(prev => [...prev, userMsg]);
      setInput('');
      setChatLoading(true);

      const modelMsgId = (Date.now() + 1).toString();
      setMessages(prev => [...prev, { id: modelMsgId, role: 'model', text: 'Generating image...', timestamp: new Date() }]);

      try {
        const result = await GeminiService.generateImage(prompt, '1K', '1:1', useProModel);
        setMessages(prev => prev.map(m => m.id === modelMsgId ? { 
            ...m, 
            text: `Here is your image for "${prompt}"`,
            images: [result] 
        } : m));
      } catch (e) {
        setMessages(prev => prev.map(m => m.id === modelMsgId ? { ...m, text: "Failed to generate image." } : m));
      } finally {
        setChatLoading(false);
      }
  };

  const handleVideoGenerationInput = async () => {
      const prompt = input;
      if (!prompt) return;

      const userMsg: ChatMessage = {
        id: Date.now().toString(),
        role: 'user',
        text: `Generate video: ${prompt}`,
        timestamp: new Date()
      };
      setMessages(prev => [...prev, userMsg]);
      setInput('');
      setChatLoading(true);
      
      const modelMsgId = (Date.now() + 1).toString();
      setMessages(prev => [...prev, { id: modelMsgId, role: 'model', text: 'Generating video with Veo (this may take a moment)...', timestamp: new Date() }]);

      try {
          const result = await GeminiService.generateVideo(prompt, '16:9', '720p');
          setMessages(prev => prev.map(m => m.id === modelMsgId ? { 
              ...m, 
              text: "Video generated successfully! Tap to view.",
              images: [result] 
          } : m));
      } catch (e) {
         setMessages(prev => prev.map(m => m.id === modelMsgId ? { ...m, text: "Video generation failed. Ensure you have a paid API key." } : m));
      } finally {
        setChatLoading(false);
      }
  };

  const handleAnalyzeVideoInput = async () => {
      if (!attachedVideo) return;
      const prompt = input || "Analyze this video and describe it.";
      
      const userMsg: ChatMessage = {
        id: Date.now().toString(),
        role: 'user',
        text: prompt,
        timestamp: new Date()
      };
      setMessages(prev => [...prev, userMsg]);
      setInput('');
      setAttachedVideo(null);
      setChatLoading(true);

      const modelMsgId = (Date.now() + 1).toString();
      setMessages(prev => [...prev, { id: modelMsgId, role: 'model', text: 'Analyzing video...', timestamp: new Date() }]);

      try {
          const text = await GeminiService.analyzeVideo(attachedVideo, prompt);
          setMessages(prev => prev.map(m => m.id === modelMsgId ? { ...m, text: text } : m));
      } catch (e) {
          setMessages(prev => prev.map(m => m.id === modelMsgId ? { ...m, text: "Video analysis failed." } : m));
      } finally {
          setChatLoading(false);
      }
  };

  // --- Handlers: Live API ---
  const toggleLiveConnection = async () => {
    if (isLiveConnected) {
        if (liveStreamRef.current) {
             liveStreamRef.current.getTracks().forEach(track => track.stop());
             liveStreamRef.current = null;
        }
        if (liveAudioContextRef.current) liveAudioContextRef.current.close();
        if (liveInputContextRef.current) liveInputContextRef.current.close();
        setIsLiveConnected(false);
        setMode(AppMode.CHAT); 
        setShowWelcome(true);
        return;
    }

    try {
        switchToMode(AppMode.LIVE);
        setIsLiveConnected(true); 
        const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
        
        let nextStartTime = 0;
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        const inputAudioContext = new AudioContextClass({sampleRate: 16000});
        const outputAudioContext = new AudioContextClass({sampleRate: 24000});
        liveInputContextRef.current = inputAudioContext;
        liveAudioContextRef.current = outputAudioContext;

        const outputNode = outputAudioContext.createGain();
        outputNode.connect(outputAudioContext.destination);

        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        liveStreamRef.current = stream;

        liveSessionPromise = ai.live.connect({
            model: 'gemini-2.5-flash-native-audio-preview-09-2025',
            callbacks: {
                onopen: () => {
                    const source = inputAudioContext.createMediaStreamSource(stream);
                    const scriptProcessor = inputAudioContext.createScriptProcessor(4096, 1, 1);
                    scriptProcessor.onaudioprocess = (e) => {
                        const inputData = e.inputBuffer.getChannelData(0);
                        const pcmData = new Int16Array(inputData.length);
                        for (let i = 0; i < inputData.length; i++) {
                            pcmData[i] = inputData[i] * 32768;
                        }
                        const base64Params = GeminiService.encodePCM(new Uint8Array(pcmData.buffer));
                        liveSessionPromise?.then(session => {
                            session.sendRealtimeInput({ media: { mimeType: 'audio/pcm;rate=16000', data: base64Params } });
                        });
                    };
                    source.connect(scriptProcessor);
                    scriptProcessor.connect(inputAudioContext.destination);
                },
                onmessage: async (msg: LiveServerMessage) => {
                     const base64Audio = msg.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
                     if (base64Audio) {
                        nextStartTime = Math.max(nextStartTime, outputAudioContext.currentTime);
                        const audioBuffer = await GeminiService.decodeAudioData(
                            GeminiService.decodePCM(base64Audio), outputAudioContext, 24000, 1
                        );
                        const source = outputAudioContext.createBufferSource();
                        source.buffer = audioBuffer;
                        source.connect(outputNode);
                        source.start(nextStartTime);
                        nextStartTime += audioBuffer.duration;
                     }
                },
                onclose: () => setIsLiveConnected(false),
                onerror: (e) => { console.error(e); setIsLiveConnected(false); }
            },
            config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' }}}
            }
        });

    } catch (e) {
        console.error("Live Connection Failed", e);
        setIsLiveConnected(false);
    }
  };


  // --- Components ---

  const SuggestionCard = ({ icon: Icon, text, onClick, color }: any) => (
    <button 
        onClick={onClick}
        className="flex items-center gap-4 p-4 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors text-left w-full group"
    >
        <div className={`p-2 rounded-full ${color} text-white`}>
            <Icon size={20} />
        </div>
        <span className="font-medium text-slate-700 dark:text-slate-200 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors">{text}</span>
    </button>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-white dark:bg-slate-950 font-sans transition-colors duration-200">
      
      <Lightbox 
        isOpen={lightboxState.isOpen} 
        onClose={() => setLightboxState(s => ({...s, isOpen: false}))} 
        content={lightboxState.content} 
        type={lightboxState.type}
      />

      {/* --- Sidebar --- */}
      <div 
        className={`fixed inset-0 bg-black/50 z-30 transition-opacity duration-300 ${isSidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={() => setIsSidebarOpen(false)}
      />
      
      <aside className={`fixed top-0 left-0 h-full w-72 bg-slate-50 dark:bg-slate-900 z-40 transform transition-transform duration-300 ease-in-out shadow-2xl flex flex-col ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
         <div className="p-4 flex items-center justify-between mb-2 shrink-0">
            <h2 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-brand-500 to-purple-600">AuraX Multi AI</h2>
            <button onClick={() => setIsSidebarOpen(false)} className="p-2 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full text-slate-500">
                <X size={20} />
            </button>
         </div>

         <div className="px-4 mb-4 shrink-0">
             <button 
                onClick={startNewChat}
                className="w-full py-3 px-4 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 rounded-xl flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium transition-colors"
             >
                 <Plus size={20} />
                 <span>New Chat</span>
             </button>
         </div>

         {/* MAIN HISTORY LIST */}
         <div className="flex-1 overflow-y-auto min-h-0 px-2">
            <div className="px-4 mb-2 mt-2 text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                <History size={12} />
                Recent
            </div>
            
            {chatHistory.length === 0 ? (
                <div className="px-4 py-4 text-sm text-slate-400 italic">
                    No recent chats.
                </div>
            ) : (
                <div className="space-y-1 mb-6">
                    {chatHistory.map(session => (
                       <div key={session.id} className="group relative flex items-center">
                           <button
                             onClick={() => loadSession(session)}
                             className={`w-full flex items-center gap-3 px-4 py-3 rounded-full transition-all text-sm font-medium pr-10 ${
                               currentSessionId === session.id
                               ? 'bg-brand-100 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300' 
                               : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                             }`}
                           >
                             <MessageSquare size={16} className="shrink-0" />
                             <span className="truncate text-left flex-1">{session.title}</span>
                           </button>
                           
                           <button 
                                onClick={(e) => deleteSession(e, session.id)}
                                className="absolute right-2 p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                                title="Delete chat"
                           >
                                <Trash2 size={14} />
                           </button>
                       </div>
                    ))}
                </div>
            )}
         </div>
      </aside>


      {/* --- Main Content --- */}
      <div className="flex-1 flex flex-col h-full relative">
        
        {/* Header */}
        <header className="flex items-center justify-between p-4 bg-transparent z-10 absolute top-0 w-full">
            <div className="flex items-center gap-3">
                <button 
                    onClick={() => setIsSidebarOpen(true)}
                    className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
                >
                    <Menu size={24} />
                </button>
                
                <button 
                    onClick={() => setIsDarkMode(!isDarkMode)}
                    className="p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
                    title={isDarkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
                >
                    {isDarkMode ? <Sun size={20} /> : <Moon size={20} />}
                </button>

                <span className="font-semibold text-lg text-slate-700 dark:text-slate-200 hidden md:block">
                    AuraX Multi AI
                </span>
            </div>

            <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-brand-400 to-purple-500 flex items-center justify-center text-white font-bold text-sm">
                    A
                </div>
            </div>
        </header>

        {/* Content Area */}
        <div className="flex-1 overflow-hidden relative flex flex-col pt-16">
            
            {/* LIVE MODE OVERLAY */}
            {mode === AppMode.LIVE && (
                <div className="absolute inset-0 z-20 bg-white dark:bg-slate-950 flex flex-col items-center justify-center animate-in fade-in duration-300">
                    <div className="relative mb-12">
                         <div className={`w-48 h-48 rounded-full flex items-center justify-center ${isLiveConnected ? 'bg-brand-500/10' : 'bg-slate-100 dark:bg-slate-800'}`}>
                             <Mic size={48} className={isLiveConnected ? 'text-brand-500' : 'text-slate-400'} />
                         </div>
                         {isLiveConnected && (
                            <>
                                <div className="absolute inset-0 rounded-full border border-brand-500/20 animate-ping" />
                                <div className="absolute -bottom-16 left-1/2 -translate-x-1/2">
                                    <LiveVisualizer isActive={true} volume={0.5} />
                                </div>
                            </>
                         )}
                    </div>
                    <h2 className="text-2xl font-bold dark:text-white mb-2">{isLiveConnected ? "Listening..." : "Live Mode Paused"}</h2>
                    <p className="text-slate-500 mb-8">Speak naturally with Gemini 2.5</p>
                    <button 
                        onClick={toggleLiveConnection}
                        className="px-8 py-3 bg-red-500 text-white rounded-full font-medium hover:bg-red-600 transition-colors shadow-lg shadow-red-500/20"
                    >
                        End Session
                    </button>
                </div>
            )}

            {/* WELCOME SCREEN */}
            {showWelcome && mode === AppMode.CHAT && (
                <div className="flex-1 overflow-y-auto px-4 pb-32">
                    <div className="max-w-3xl mx-auto mt-8 md:mt-16">
                        <div className="mb-12">
                            <h1 className="text-4xl md:text-5xl font-medium tracking-tight bg-gradient-to-r from-brand-600 to-purple-600 bg-clip-text text-transparent mb-2">
                                Hi there,
                            </h1>
                            <h2 className="text-4xl md:text-5xl font-medium tracking-tight text-slate-300 dark:text-slate-700">
                                Bring your ideas to life with AuraX Multi AI
                            </h2>
                        </div>
                        
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <SuggestionCard 
                                icon={ImageIcon} 
                                text="Create an image of a futuristic city" 
                                color="bg-green-500"
                                onClick={() => { setInput("Create an image of a futuristic city"); }}
                            />
                            <SuggestionCard 
                                icon={MonitorPlay} 
                                text="Analyze a video file & speak summary" 
                                color="bg-blue-500"
                                onClick={() => { document.getElementById('hidden-video-input')?.click(); }}
                            />
                            <SuggestionCard 
                                icon={Compass} 
                                text="Plan a trip to Tokyo with Maps" 
                                color="bg-purple-500"
                                onClick={() => { setInput("Plan a trip to Tokyo using Google Maps"); setIsSearch(true); }}
                            />
                            <SuggestionCard 
                                icon={Zap} 
                                text="Write a python script for a snake game" 
                                color="bg-orange-500"
                                onClick={() => setInput("Write a python script for a snake game")}
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* CHAT MESSAGES */}
            {!showWelcome && (
                <div 
                    ref={chatContainerRef}
                    className="flex-1 overflow-y-auto px-4 pb-32 scroll-smooth"
                >
                    <div className="max-w-3xl mx-auto space-y-6 py-4">
                        {messages.map((msg) => (
                            <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                                <div className={`max-w-[85%] md:max-w-[75%] rounded-2xl p-4 ${
                                    msg.role === 'user' 
                                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded-br-none' 
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}>
                                    {msg.role === 'model' && (
                                        <div className="mb-2 w-6 h-6 rounded-full bg-gradient-to-tr from-brand-500 to-purple-500 flex items-center justify-center text-[10px] text-white font-bold">
                                            A
                                        </div>
                                    )}

                                    {/* Images/Media in Chat */}
                                    {msg.images && msg.images.map((mediaContent, i) => {
                                        const isVideo = mediaContent.startsWith('blob:');
                                        return (
                                            <div key={i} className="mb-3">
                                                {isVideo ? (
                                                    <div 
                                                        className="relative rounded-xl overflow-hidden max-h-64 shadow-md cursor-pointer group bg-black"
                                                        onClick={() => setLightboxState({isOpen: true, content: mediaContent, type: 'video'})}
                                                    >
                                                        <video src={mediaContent} className="w-full h-full object-cover max-h-64 opacity-80 group-hover:opacity-60 transition-opacity" />
                                                        <div className="absolute inset-0 flex items-center justify-center">
                                                            <div className="bg-white/20 backdrop-blur-md p-3 rounded-full text-white group-hover:scale-110 transition-transform">
                                                                <Play size={32} fill="currentColor" />
                                                            </div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <img 
                                                      src={mediaContent} 
                                                      alt="Content" 
                                                      className="rounded-xl max-h-64 shadow-md cursor-pointer hover:opacity-95 transition-opacity bg-slate-200 dark:bg-slate-900" 
                                                      onClick={() => setLightboxState({isOpen: true, content: mediaContent, type: 'image'})}
                                                    />
                                                )}
                                            </div>
                                        );
                                    })}

                                    <div className="prose dark:prose-invert max-w-none text-[15px] leading-relaxed">
                                        <MessageContent text={msg.text} />
                                    </div>
                                    
                                    {msg.grounding?.searchUrls && (
                                        <div className="mt-4 flex flex-wrap gap-2">
                                            {msg.grounding.searchUrls.map((url, i) => (
                                                <a key={i} href={url.uri} target="_blank" rel="noreferrer" className="text-xs flex items-center gap-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors text-slate-600 dark:text-slate-300">
                                                    <Search size={12} /> {url.title}
                                                </a>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                        {chatLoading && (
                             <div className="flex justify-start">
                                 <div className="flex items-center gap-1 pl-4">
                                     <div className="w-2 h-2 bg-brand-500 rounded-full animate-bounce" />
                                     <div className="w-2 h-2 bg-brand-500 rounded-full animate-bounce delay-75" />
                                     <div className="w-2 h-2 bg-brand-500 rounded-full animate-bounce delay-150" />
                                 </div>
                             </div>
                        )}
                    </div>
                </div>
            )}
        </div>

        {/* BOTTOM INPUT BAR */}
        <div className="absolute bottom-0 left-0 w-full bg-gradient-to-t from-white via-white to-transparent dark:from-slate-950 dark:via-slate-950 p-4 md:p-6 pb-6 z-20">
             <div className="max-w-3xl mx-auto relative">
                 
                 {/* Attachments Preview */}
                 {(attachedImage || attachedVideo || attachedPdf) && (
                     <div className="absolute -top-16 left-0 flex gap-2 overflow-x-auto p-2">
                         {attachedImage && (
                             <div className="relative group">
                                 <img src={URL.createObjectURL(attachedImage)} alt="Preview" className="h-14 w-14 object-cover rounded-lg border border-slate-200 dark:border-slate-700" />
                                 <button onClick={() => setAttachedImage(null)} className="absolute -top-2 -right-2 bg-slate-900 text-white rounded-full p-0.5"><X size={12} /></button>
                             </div>
                         )}
                         {attachedVideo && (
                             <div className="relative group">
                                 <div className="h-14 w-14 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500">
                                     <Video size={20} />
                                 </div>
                                 <button onClick={() => setAttachedVideo(null)} className="absolute -top-2 -right-2 bg-slate-900 text-white rounded-full p-0.5"><X size={12} /></button>
                             </div>
                         )}
                         {attachedPdf && (
                             <div className="relative group">
                                 <div className="h-14 w-14 bg-red-50 dark:bg-red-900/30 rounded-lg border border-red-200 dark:border-red-900/50 flex flex-col items-center justify-center text-red-500 p-1">
                                     <FileText size={20} />
                                     <span className="text-[8px] truncate max-w-full text-center mt-1">{attachedPdf.name.slice(0, 8)}...</span>
                                 </div>
                                 <button onClick={() => setAttachedPdf(null)} className="absolute -top-2 -right-2 bg-slate-900 text-white rounded-full p-0.5"><X size={12} /></button>
                             </div>
                         )}
                     </div>
                 )}

                 {/* New Input Bar Design */}
                 <div className="relative flex items-center gap-2 bg-slate-100 dark:bg-slate-900 rounded-[2rem] px-3 py-2 shadow-sm border border-slate-200 dark:border-slate-800">
                     
                     {/* 1. Attachment Menu (Plus) */}
                     <div className="relative">
                         <button 
                             onClick={() => setIsMenuOpen(!isMenuOpen)}
                             className="p-3 text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800 rounded-full transition-colors"
                         >
                             <Plus size={22} />
                         </button>
                         {isMenuOpen && (
                             <div className="absolute bottom-14 left-0 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 p-2 min-w-[180px] flex flex-col gap-1 z-30 animate-in fade-in slide-in-from-bottom-2">
                                 <label className="flex items-center gap-3 px-3 py-3 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg cursor-pointer group" onClick={() => { setAttachedVideo(null); setAttachedPdf(null); }}>
                                     <div className="p-2 bg-green-100 dark:bg-green-900/30 rounded-full text-green-600 dark:text-green-400">
                                         <ImageIcon size={18} />
                                     </div>
                                     <span className="text-sm font-medium dark:text-slate-200">Photo</span>
                                     <input type="file" accept="image/*" className="hidden" onChange={e => { setAttachedImage(e.target.files?.[0] || null); setIsMenuOpen(false); }} />
                                 </label>
                                 <label className="flex items-center gap-3 px-3 py-3 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg cursor-pointer group" onClick={() => { setAttachedImage(null); setAttachedPdf(null); }}>
                                     <div className="p-2 bg-blue-100 dark:bg-blue-900/30 rounded-full text-blue-600 dark:text-blue-400">
                                         <Video size={18} />
                                     </div>
                                     <span className="text-sm font-medium dark:text-slate-200">Video</span>
                                     <input id="hidden-video-input" type="file" accept="video/*" className="hidden" onChange={e => { setAttachedVideo(e.target.files?.[0] || null); setIsMenuOpen(false); }} />
                                 </label>
                                 <label className="flex items-center gap-3 px-3 py-3 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg cursor-pointer group" onClick={() => { setAttachedImage(null); setAttachedVideo(null); }}>
                                     <div className="p-2 bg-red-100 dark:bg-red-900/30 rounded-full text-red-600 dark:text-red-400">
                                         <FileText size={18} />
                                     </div>
                                     <span className="text-sm font-medium dark:text-slate-200">PDF Document</span>
                                     <input type="file" accept="application/pdf" className="hidden" onChange={e => { setAttachedPdf(e.target.files?.[0] || null); setIsMenuOpen(false); }} />
                                 </label>
                             </div>
                         )}
                     </div>

                     {/* 2. Config Sliders (Reasoning/Search) */}
                     <div className="relative">
                        <button 
                            onClick={() => setShowConfig(!showConfig)}
                            className={`p-3 rounded-full transition-colors ${showConfig || isThinking || isSearch ? 'text-brand-600 bg-brand-50 dark:bg-brand-900/20' : 'text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800'}`}
                        >
                            <SlidersHorizontal size={20} />
                        </button>
                        {showConfig && (
                            <div className="absolute bottom-14 left-0 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 p-3 min-w-[200px] z-30 animate-in fade-in slide-in-from-bottom-2">
                                <div className="flex items-center justify-between mb-3 border-b border-slate-100 dark:border-slate-700 pb-2">
                                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Configuration</span>
                                    <button 
                                        onClick={() => setShowConfig(false)}
                                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                                
                                <label className="flex items-center justify-between p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg cursor-pointer">
                                    <div className="flex items-center gap-2 text-sm dark:text-slate-200">
                                        <Search size={16} className="text-blue-500" /> Google Search
                                    </div>
                                    <input type="checkbox" checked={isSearch} onChange={e => setIsSearch(e.target.checked)} className="accent-brand-600 w-4 h-4" />
                                </label>
                                <label className="flex items-center justify-between p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg cursor-pointer">
                                    <div className="flex items-center gap-2 text-sm dark:text-slate-200">
                                        <Zap size={16} className="text-purple-500" /> Deep Thinking
                                    </div>
                                    <input type="checkbox" checked={isThinking} onChange={e => setIsThinking(e.target.checked)} className="accent-brand-600 w-4 h-4" />
                                </label>
                            </div>
                        )}
                     </div>

                     {/* 3. Input Field */}
                     <input 
                         type="text" 
                         value={input}
                         onChange={(e) => setInput(e.target.value)}
                         onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                         placeholder={attachedVideo ? "Ask about this video..." : attachedPdf ? "Ask about this PDF..." : "Ask AuraX Multi Ai"}
                         className="flex-1 bg-transparent border-none outline-none text-slate-900 dark:text-slate-100 px-2 placeholder:text-slate-500 font-medium"
                     />
                     
                     {/* 4. Right Side Actions */}
                     {!input.trim() && !attachedImage && !attachedVideo && !attachedPdf ? (
                        <>
                             {/* Fast/Pro Toggle */}
                             <button 
                                onClick={() => setUseProModel(!useProModel)}
                                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${
                                    useProModel 
                                    ? 'bg-gradient-to-r from-purple-500 to-brand-500 text-white shadow-sm' 
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                }`}
                             >
                                {useProModel ? 'Pro' : 'Fast'}
                             </button>

                             {/* Voice Dictation */}
                             <button 
                                onClick={toggleDictation}
                                className={`p-2 rounded-full transition-all ${isDictating ? 'bg-red-100 text-red-600 animate-pulse' : 'text-slate-500 hover:bg-slate-200 dark:text-slate-400 dark:hover:bg-slate-800'}`}
                             >
                                {isDictating ? <Pause size={20} /> : <Mic size={20} />}
                             </button>

                             {/* Live Mode Trigger */}
                             <button 
                                onClick={toggleLiveConnection}
                                className="p-2.5 bg-brand-100 dark:bg-brand-900/30 text-brand-600 dark:text-brand-400 rounded-full hover:bg-brand-200 dark:hover:bg-brand-900/50 transition-colors"
                             >
                                <div className="relative">
                                    <AudioLines size={20} />
                                    <Sparkles size={10} className="absolute -top-1 -right-1 text-yellow-500 fill-yellow-500" />
                                </div>
                             </button>
                        </>
                     ) : (
                         <button 
                             onClick={handleSendMessage}
                             className="p-3 bg-brand-600 text-white rounded-full hover:bg-brand-700 transition-all shadow-md transform active:scale-95"
                         >
                             <Send size={18} />
                         </button>
                     )}
                 </div>
                 
                 {/* Footer Note */}
                 <div className="text-center mt-2">
                     <p className="text-[10px] text-slate-400 dark:text-slate-600">
                         AuraX can make mistakes. Please double-check responses.
                     </p>
                 </div>
             </div>
        </div>

      </div>
    </div>
  );
};

export default App;