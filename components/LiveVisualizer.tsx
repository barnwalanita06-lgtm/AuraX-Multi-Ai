import React from 'react';

interface LiveVisualizerProps {
  isActive: boolean;
  volume: number; // 0 to 1
}

const LiveVisualizer: React.FC<LiveVisualizerProps> = ({ isActive, volume }) => {
  // Simple bars visualization
  const bars = 5;
  
  return (
    <div className={`flex items-end justify-center gap-1 h-12 w-24 ${isActive ? 'opacity-100' : 'opacity-30'}`}>
      {Array.from({ length: bars }).map((_, i) => {
        const height = isActive ? Math.max(20, Math.random() * 100 * (volume + 0.2)) : 10;
        return (
          <div
            key={i}
            className="w-3 bg-brand-500 rounded-full transition-all duration-100"
            style={{ height: `${height}%` }}
          />
        );
      })}
    </div>
  );
};

export default LiveVisualizer;