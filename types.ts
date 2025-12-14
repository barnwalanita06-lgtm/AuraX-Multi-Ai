export enum AppMode {
  CHAT = 'CHAT',
  IMAGE = 'IMAGE',
  VIDEO = 'VIDEO',
  AUDIO = 'AUDIO',
  LIVE = 'LIVE',
  MAPS = 'MAPS'
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: Date;
  images?: string[]; // base64
  grounding?: GroundingMetadata;
}

export interface ChatSession {
  id: string;
  title: string;
  timestamp: Date;
  messages: ChatMessage[];
  mode: AppMode;
}

export interface GroundingMetadata {
  searchUrls?: { title: string; uri: string }[];
  mapLocations?: { title: string; uri: string }[];
}

export interface VideoGenerationConfig {
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  resolution: '720p' | '1080p';
  image?: string; // base64
}

export interface ImageGenerationConfig {
  prompt: string;
  aspectRatio: '1:1' | '3:4' | '4:3' | '16:9' | '9:16';
  size?: '1K' | '2K' | '4K';
  modelType: 'nano-banana' | 'nano-banana-pro'; // Internal mapping
}

export interface LiveConnectionState {
  isConnected: boolean;
  isSpeaking: boolean;
  volume: number;
}