import { 
  GoogleGenAI, 
  GenerateContentResponse, 
  Type,
  Modality,
  LiveServerMessage
} from "@google/genai";

// --- Helpers ---

// Check for paid key (Veo/Pro Images)
export const ensurePaidKey = async (): Promise<void> => {
  // @ts-ignore
  if (window.aistudio && window.aistudio.hasSelectedApiKey && window.aistudio.openSelectKey) {
     // @ts-ignore
    const hasKey = await window.aistudio.hasSelectedApiKey();
    if (!hasKey) {
       // @ts-ignore
      await window.aistudio.openSelectKey();
    }
  }
};

const fileToGenerativePart = async (file: File): Promise<{ inlineData: { data: string; mimeType: string } }> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64String = reader.result as string;
      const base64Data = base64String.split(',')[1];
      resolve({
        inlineData: {
          data: base64Data,
          mimeType: file.type,
        },
      });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

// --- Chat & Search ---

export const streamChat = async (
  history: { role: string; parts: { text: string }[] }[],
  message: string,
  onChunk: (text: string) => void,
  image?: File,
  pdf?: File,
  useThinking = false,
  useSearch = false
) => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  // Select Model
  let model = 'gemini-2.5-flash';
  if (useThinking) model = 'gemini-3-pro-preview';
  else if (useSearch) model = 'gemini-2.5-flash'; // Flash is good for search
  else if (!useThinking && !useSearch && !image && !pdf) model = 'gemini-2.5-flash-lite'; // Fast by default for text only

  const config: any = {};
  
  if (useThinking) {
    config.thinkingConfig = { thinkingBudget: 32768 };
  }
  
  if (useSearch) {
    config.tools = [{ googleSearch: {} }];
  }

  // Handle Input Parts
  let parts: any[] = [{ text: message }];
  
  if (image) {
    // If analyzing image, upgrade model if not already Pro/Flash
    if (model.includes('lite')) model = 'gemini-2.5-flash';
    const imgPart = await fileToGenerativePart(image);
    parts = [imgPart, { text: message }];
  } else if (pdf) {
    // PDF usually requires Flash 2.5 or Pro 1.5/3.0. Lite might not support it well.
    if (model.includes('lite')) model = 'gemini-2.5-flash';
    const pdfPart = await fileToGenerativePart(pdf);
    parts = [pdfPart, { text: message }];
  }

  try {
    const chatSession = ai.chats.create({
      model: model,
      history: history,
      config: config
    });

    const resultStream = await chatSession.sendMessageStream({ message: parts.length > 1 ? parts : message });
    
    let fullText = '';
    let groundingMetadata = null;

    for await (const chunk of resultStream) {
        const c = chunk as GenerateContentResponse;
        if (c.text) {
          fullText += c.text;
          onChunk(fullText);
        }
        if (c.candidates?.[0]?.groundingMetadata) {
            groundingMetadata = c.candidates[0].groundingMetadata;
        }
    }
    return { text: fullText, groundingMetadata };
  } catch (error) {
    console.error("Chat error:", error);
    throw error;
  }
};

// --- Maps Grounding ---

export const queryMaps = async (prompt: string, userLocation?: { lat: number; lng: number }) => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const model = "gemini-2.5-flash";
  const config: any = {
    tools: [{ googleMaps: {} }],
  };

  if (userLocation) {
    config.toolConfig = {
      retrievalConfig: {
        latLng: {
          latitude: userLocation.lat,
          longitude: userLocation.lng
        }
      }
    };
  }

  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config
  });

  return {
    text: response.text,
    groundingChunks: response.candidates?.[0]?.groundingMetadata?.groundingChunks
  };
};

// --- Image Studio ---

export const generateImage = async (prompt: string, size: string, aspectRatio: string, isPro: boolean) => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  if (isPro) {
    await ensurePaidKey();
    // Re-init ai in case key changed
    const aiPro = new GoogleGenAI({ apiKey: process.env.API_KEY });
    const model = 'gemini-3-pro-image-preview';
    // Using generateContent for Nano Banana Pro
    const response = await aiPro.models.generateContent({
        model,
        contents: { parts: [{ text: prompt }] },
        config: {
            imageConfig: {
                aspectRatio: aspectRatio,
                imageSize: size
            }
        }
    });

    // Extract image
    for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
            return `data:image/png;base64,${part.inlineData.data}`;
        }
    }
    throw new Error("No image generated");

  } else {
    // Gemini 2.5 Flash Image (Nano Banana)
    const model = 'gemini-2.5-flash-image';
    const response = await ai.models.generateContent({
        model,
        contents: { parts: [{ text: prompt }] },
        config: {
             imageConfig: { aspectRatio: aspectRatio }
        }
    });

    for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
            return `data:image/png;base64,${part.inlineData.data}`;
        }
    }
    throw new Error("No image generated");
  }
};

export const editImage = async (base64Image: string, prompt: string) => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const model = 'gemini-2.5-flash-image';
  const response = await ai.models.generateContent({
    model,
    contents: {
      parts: [
        {
          inlineData: {
            data: base64Image.split(',')[1],
            mimeType: 'image/png',
          },
        },
        { text: prompt },
      ],
    },
  });

   for (const part of response.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
            return `data:image/png;base64,${part.inlineData.data}`;
        }
    }
    throw new Error("No edited image returned");
};

// --- Video Studio (Veo) ---

export const generateVideo = async (prompt: string, aspectRatio: string, resolution: string, startImage?: string) => {
  await ensurePaidKey();
  // Create instance after key selection
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const model = 'veo-3.1-fast-generate-preview';
  
  const config: any = {
    numberOfVideos: 1,
    resolution: resolution,
    aspectRatio: aspectRatio,
  };

  let payload: any = { model, config };
  if (startImage) {
      payload.image = {
          imageBytes: startImage.split(',')[1],
          mimeType: 'image/png' // Assuming png
      };
      // Veo with image input might allow optional prompt
      if(prompt) payload.prompt = prompt;
  } else {
      payload.prompt = prompt;
  }

  let operation = await ai.models.generateVideos(payload);

  while (!operation.done) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    operation = await ai.operations.getVideosOperation({ operation: operation });
  }

  const uri = operation.response?.generatedVideos?.[0]?.video?.uri;
  if (!uri) throw new Error("Video generation failed");

  // Fetch actual video bytes
  const vidRes = await fetch(`${uri}&key=${process.env.API_KEY}`);
  const blob = await vidRes.blob();
  return URL.createObjectURL(blob);
};

export const analyzeVideo = async (file: File, prompt: string) => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const model = 'gemini-3-pro-preview';
  const vidPart = await fileToGenerativePart(file);
  
  const response = await ai.models.generateContent({
    model,
    contents: { parts: [vidPart, { text: prompt }] },
  });
  
  return response.text;
};

// --- Audio Studio ---

export const generateSpeech = async (text: string) => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const model = 'gemini-2.5-flash-preview-tts';
  const response = await ai.models.generateContent({
    model,
    contents: [{ parts: [{ text }] }],
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Kore' },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) throw new Error("No audio generated");
  return base64Audio;
};

// Helper to decode audio for playback
export const decodeAudio = async (base64: string, ctx: AudioContext) => {
    const binaryString = atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    return await ctx.decodeAudioData(bytes.buffer);
};

export const transcribeAudio = async (file: File) => {
    const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
    const model = 'gemini-2.5-flash';
    const audioPart = await fileToGenerativePart(file);
    const response = await ai.models.generateContent({
        model,
        contents: { parts: [audioPart, {text: "Transcribe this audio file exactly."}] }
    });
    return response.text;
}

// --- Live API Helpers ---
// Basic encoding/decoding for Live API raw PCM
export function encodePCM(bytes: Uint8Array) {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function decodePCM(base64: string) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number = 24000,
  numChannels: number = 1,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}