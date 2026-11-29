import React, { useEffect, useRef, useState } from 'react';
import { Music, Pause, Play, X } from 'lucide-react';
import { useMusic } from '../../music/MusicProvider';

interface MusicPlayerCapsuleProps {
  compact?: boolean; // true inside ReaderView
  grayscaleCovers?: boolean;
  hidden?: boolean;
}

export function MusicPlayerCapsule({
  compact = false,
  grayscaleCovers = false,
  hidden = false,
}: MusicPlayerCapsuleProps) {
  const {
    currentTrack,
    isPlaying,
    playerActive,
    togglePlay,
    pauseOnly,
    closePlayer,
    setPlayerSheetOpen,
  } = useMusic();

  const [menuOpen, setMenuOpen] = useState(false);
  const [idleDimmed, setIdleDimmed] = useState(false);
  const idleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!compact) {
      setIdleDimmed(false);
      return;
    }
    const resetIdle = () => {
      setIdleDimmed(false);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(() => {
        setIdleDimmed(true);
      }, 3000);
    };
    resetIdle();
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, [compact, isPlaying, currentTrack?.id]);

  if (hidden || !playerActive || !currentTrack) return null;

  const initial = (currentTrack.title || '音').slice(0, 1);

  return (
    <div
      onMouseEnter={() => compact && setIdleDimmed(false)}
      onTouchStart={() => compact && setIdleDimmed(false)}
      className={`fixed z-40 transition-opacity duration-300 ${
        compact
          ? `right-3 bottom-6 ${idleDimmed ? 'opacity-[0.55]' : 'opacity-[0.92]'}`
          : 'right-4 bottom-[88px] md:right-6 md:bottom-6'
      }`}
    >
      {/* In-app close action popover */}
      {menuOpen && !compact && (
        <>
          <div
            onClick={() => setMenuOpen(false)}
            className="fixed inset-0 z-40"
          />
          <div className="relative z-50 mb-2 w-56 rounded-[14px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-2 shadow-[0_4px_16px_rgba(0,0,0,0.06)] animate-toast-in">
            <button
              type="button"
              onClick={() => {
                pauseOnly();
                setMenuOpen(false);
              }}
              className="pressable flex w-full items-center justify-between rounded-[10px] px-3 py-2 text-left text-[13px] font-medium text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
            >
              <span>暂停播放</span>
              <span className="text-[11px] text-[var(--text-muted)]">保留胶囊</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                closePlayer();
              }}
              className="pressable mt-0.5 flex w-full items-center justify-between rounded-[10px] px-3 py-2 text-left text-[13px] font-medium text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
            >
              <span>关闭播放器</span>
              <span className="text-[11px] text-[var(--text-muted)]">清空队列</span>
            </button>
            <p className="mt-1.5 border-t border-[var(--border-l2)] px-2 pt-1.5 text-[11px] leading-snug text-[var(--text-muted)]">
              暂停保留小胶囊可随时恢复；关闭将停止播放并隐藏胶囊。
            </p>
          </div>
        </>
      )}

      {/* QQ-Zone Style Floating Capsule */}
      <div
        className={`pressable flex items-center border border-[var(--border-l2)] bg-[var(--bg-canvas)]/95 backdrop-blur-[8px] shadow-[0_4px_16px_rgba(0,0,0,0.06)] ${
          compact
            ? 'h-[40px] max-w-[210px] rounded-[20px] pl-1.5 pr-2.5 gap-2'
            : 'h-[48px] min-w-[180px] max-w-[260px] rounded-[24px] pl-2 pr-2.5 gap-2.5'
        }`}
      >
        {/* Rotating Circular Cover + Title -> expands Large Player Sheet */}
        <button
          type="button"
          onClick={() => setPlayerSheetOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-label="展开大播放器"
        >
          <div
            style={{
              animationPlayState: isPlaying ? 'running' : 'paused',
            }}
            className={`animate-vinyl-spin flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--border-l2)] bg-[var(--bg-l1)] ${
              compact ? 'h-[26px] w-[26px]' : 'h-[32px] w-[32px]'
            }`}
          >
            {currentTrack.coverUrl ? (
              <img
                src={currentTrack.coverUrl}
                alt={currentTrack.title}
                referrerPolicy="no-referrer"
                className={`h-full w-full object-cover ${grayscaleCovers ? 'grayscale' : ''}`}
              />
            ) : (
              <span className="text-[11px] font-semibold text-[var(--text-l4)]">
                {initial}
              </span>
            )}
          </div>

          <div className="hover-marquee min-w-0 flex-1 overflow-hidden">
            <span
              className={`marquee-track block truncate whitespace-nowrap font-medium text-[var(--text-l3)] ${
                compact ? 'text-[12px]' : 'text-[13px]'
              }`}
            >
              {currentTrack.title}
            </span>
          </div>
        </button>

        {/* Subtle non-triggering music note indicator only when space allows */}
        {!compact && (
          <span
            aria-hidden="true"
            className="pointer-events-none shrink-0 text-[var(--text-subtle)]"
          >
            <Music className="h-3.5 w-3.5" strokeWidth={1.5} />
          </span>
        )}

        {/* Play / Pause 20px icon */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            togglePlay();
          }}
          aria-label={isPlaying ? '暂停' : '播放'}
          className="pressable flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
        >
          {isPlaying ? (
            <Pause className="h-[18px] w-[18px]" strokeWidth={1.75} />
          ) : (
            <Play className="h-[18px] w-[18px] translate-x-[1px]" strokeWidth={1.75} />
          )}
        </button>

        {/* Close X (hidden in compact Reader mode) */}
        {!compact && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((v) => !v);
            }}
            aria-label="关闭选项"
            className="pressable flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--text-subtle)] hover:bg-[var(--bg-l1)] hover:text-[var(--text-l4)]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        )}
      </div>
    </div>
  );
}
