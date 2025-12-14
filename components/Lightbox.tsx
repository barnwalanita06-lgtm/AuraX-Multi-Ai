import React from 'react';
import { X, Download } from 'lucide-react';

interface LightboxProps {
  isOpen: boolean;
  onClose: () => void;
  content: string | null;
  type: 'image' | 'video';
}

const Lightbox: React.FC<LightboxProps> = ({ isOpen, onClose, content, type }) => {
  if (!isOpen || !content) return null;

  const handleDownload = () => {
    if (!content) return;
    const link = document.createElement('a');
    link.href = content;
    link.download = `aurax-generated-${Date.now()}.${type === 'video' ? 'mp4' : 'png'}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      {/* Controls */}
      <div className="absolute top-4 right-4 flex items-center gap-3 z-50">
         <button 
          onClick={handleDownload}
          className="p-3 text-white/80 hover:text-white bg-white/10 rounded-full hover:bg-white/20 transition-all backdrop-blur-md"
          title="Download"
        >
          <Download size={24} />
        </button>
        <button 
          onClick={onClose}
          className="p-3 text-white/80 hover:text-white bg-white/10 rounded-full hover:bg-white/20 transition-all backdrop-blur-md"
          title="Close / Back"
        >
          <X size={24} />
        </button>
      </div>
      
      <div className="w-full h-full flex items-center justify-center pointer-events-none p-4 md:p-12">
         {type === 'image' ? (
           <img 
             src={content} 
             alt="Full screen" 
             className="max-w-full max-h-full object-contain shadow-2xl pointer-events-auto rounded-lg" 
           />
         ) : (
           <video 
             src={content} 
             controls 
             autoPlay 
             className="max-w-full max-h-full object-contain shadow-2xl pointer-events-auto rounded-lg"
           />
         )}
      </div>
    </div>
  );
};

export default Lightbox;