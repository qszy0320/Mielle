import React, { useState } from 'react';
import { Loader2, Music2, Pause, Play, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useMusic } from '../../context/MusicContext';
import { BlobImage } from './BlobImage';
import { BottomSheet } from './CommonUI';

interface FloatingMusicCapsuleProps {
  hidden?: boolean;
}

export const FloatingMusicCapsule: React.FC<FloatingMusicCapsuleProps> = ({ hidden = false }) => {
  const {
    hasSession,
    currentTrack,
    isPlaying,
    isBuffering,
    togglePlay,
    pauseKeepSession,
    endSession,
    setFullPlayerOpen,
  } = useMusic();

  const [closeActionOpen, setCloseActionOpen] = useState(false);

  if (!hasSession || !currentTrack) return null;

  return (
    <>
      <div
        className={`fixed right-[16px] lg:right-[24px] bottom-[calc(88px+env(safe-area-inset-bottom))] lg:bottom-[24px] z-[58] transition-all duration-200 ${
          hidden ? 'opacity-0 pointer-events-none translate-y-2' : 'opacity-100 translate-y-0'
        }`}
      >
        <div className="h-[48px] min-w-[180px] max-w-[260px] pl-[8px] pr-[10px] rounded-[24px] border border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-[10px] shadow-[0_6px_20px_rgba(0,0,0,0.08)] flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setFullPlayerOpen(true)}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
            aria-label="展开音乐播放器"
          >
            <div
              className={`w-[32px] h-[32px] rounded-full border border-[var(--border)] bg-[var(--surface-2)] overflow-hidden shrink-0 flex items-center justify-center animate-music-spin ${
                !isPlaying ? '[animation-play-state:paused]' : ''
              }`}
            >
              {currentTrack.coverImageId || currentTrack.coverUrl ? (
                <BlobImage
                  imageId={currentTrack.coverImageId}
                  srcFallback={currentTrack.coverUrl}
                  variant="thumb"
                  lazy={false}
                  alt={currentTrack.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Music2 className="w-3.5 h-3.5 stroke-[1.75] text-[var(--text-2)]" />
              )}
            </div>

            <div className="min-w-0 flex-1 overflow-hidden hover-marquee">
              <div className="marquee-inner whitespace-nowrap text-[13px] font-medium text-[var(--text-1)] leading-tight truncate">
                {currentTrack.title}
              </div>
              <div className="text-[10px] text-[var(--text-3)] truncate leading-tight">
                {currentTrack.artist}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label={isPlaying ? '暂停播放' : '继续播放'}
            className="w-[28px] h-[28px] rounded-full flex items-center justify-center text-[var(--text-1)] hover:bg-[var(--surface-2)] shrink-0 pressable"
          >
            {isBuffering ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-[18px] h-[18px] stroke-[1.75]" />
            ) : (
              <Play className="w-[18px] h-[18px] stroke-[1.75] translate-x-[0.5px]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setCloseActionOpen(true)}
            aria-label="关闭播放器选项"
            className="w-[22px] h-[22px] rounded-full flex items-center justify-center text-[#B4B4BA] hover:text-[var(--text-2)] shrink-0 pressable"
          >
            <X className="w-[15px] h-[15px] stroke-[1.75]" />
          </button>
        </div>
      </div>

      <BottomSheet
        open={closeActionOpen}
        onClose={() => setCloseActionOpen(false)}
        title="播放器控制"
      >
        <div className="space-y-3">
          <p className="text-[12px] text-[var(--text-3)] leading-relaxed">
            暂停会保留播放位置与歌单；关闭会终止本次播放会话。
          </p>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                pauseKeepSession();
                setCloseActionOpen(false);
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] font-medium text-[var(--text-1)] hover:bg-[var(--surface-hover)] pressable"
            >
              暂停播放
            </button>
            <button
              type="button"
              onClick={() => {
                endSession();
                setCloseActionOpen(false);
              }}
              className="w-full h-[46px] rounded-[12px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold pressable"
            >
              关闭播放器
            </button>
          </div>
        </div>
      </BottomSheet>
    </>
  );
};
