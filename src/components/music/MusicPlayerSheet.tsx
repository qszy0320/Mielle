import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ListMusic,
  MoreHorizontal,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Music,
} from 'lucide-react';
import { useMusic } from '../../music/MusicProvider';
import { findActiveLyricIndex, formatAudioTime, parseLrc } from '../../utils/lrcParser';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface MusicPlayerSheetProps {
  grayscaleCovers?: boolean;
  onOpenSettings: () => void;
}

export function MusicPlayerSheet({
  grayscaleCovers = false,
  onOpenSettings,
}: MusicPlayerSheetProps) {
  const {
    currentTrack,
    queue,
    isPlaying,
    currentTime,
    duration,
    playMode,
    playerSheetOpen,
    sleepTimerMinutes,
    quality,
    setQuality,
    setSleepTimer,
    setPlayerSheetOpen,
    togglePlay,
    playNext,
    playPrev,
    playTrack,
    seekTo,
    cyclePlayMode,
    closePlayer,
  } = useMusic();

  const [rendered, setRendered] = useState(playerSheetOpen);
  const [closing, setClosing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [draggingTime, setDraggingTime] = useState<number | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  const touchStartYRef = useRef<number | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const lyricContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (playerSheetOpen) {
      setRendered(true);
      setClosing(false);
      setDragOffsetY(0);
    } else if (rendered) {
      setClosing(true);
      const t = setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 240);
      return () => clearTimeout(t);
    }
  }, [playerSheetOpen, rendered]);

  const lyrics = useMemo(
    () => parseLrc(currentTrack?.lyricText || ''),
    [currentTrack?.lyricText]
  );

  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(lyrics, draggingTime ?? currentTime),
    [lyrics, draggingTime, currentTime]
  );

  // Auto-scroll active lyric line to center
  useEffect(() => {
    if (!lyricContainerRef.current || activeLyricIdx < 0) return;
    const container = lyricContainerRef.current;
    const activeEl = container.querySelector<HTMLElement>(
      `[data-lyric-idx="${activeLyricIdx}"]`
    );
    if (activeEl) {
      const top =
        activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2;
      container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }, [activeLyricIdx]);

  if (!rendered || !currentTrack) return null;

  const displayTime = draggingTime ?? currentTime;
  const totalDur = duration > 0 ? duration : currentTrack.duration || 1;
  const progressPct = Math.min(100, Math.max(0, (displayTime / totalDur) * 100));

  const updateDragTimeFromClientX = (clientX: number) => {
    const bar = progressBarRef.current;
    if (!bar) return 0;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * totalDur;
  };

  const handleBarPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const t = updateDragTimeFromClientX(e.clientX);
    setDraggingTime(t);
  };

  const handleBarPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTime === null) return;
    const t = updateDragTimeFromClientX(e.clientX);
    setDraggingTime(t);
  };

  const handleBarPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTime === null) return;
    const t = updateDragTimeFromClientX(e.clientX);
    setDraggingTime(null);
    seekTo(t);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartYRef.current = e.touches[0].clientY;
  };
  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartYRef.current === null) return;
    const dy = e.touches[0].clientY - touchStartYRef.current;
    if (dy > 0) setDragOffsetY(Math.min(dy, 180));
  };
  const handleTouchEnd = () => {
    if (dragOffsetY > 70) {
      setPlayerSheetOpen(false);
    } else {
      setDragOffsetY(0);
    }
    touchStartYRef.current = null;
  };

  const initial = (currentTrack.title || '音').slice(0, 1);

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4">
      <div
        onClick={() => setPlayerSheetOpen(false)}
        className={`fixed inset-0 bg-black transition-opacity duration-200 ${
          closing ? 'opacity-0' : 'animate-backdrop-in opacity-30'
        }`}
      />
      <div
        style={dragOffsetY > 0 ? { transform: `translateY(${dragOffsetY}px)` } : undefined}
        className={`relative flex h-[88vh] w-full sm:max-w-lg flex-col overflow-hidden rounded-t-[16px] sm:rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] ${
          closing ? 'animate-sheet-out' : 'animate-sheet-in'
        }`}
      >
        {/* Drag Handle */}
        <div
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          className="flex shrink-0 flex-col items-center pt-2.5 pb-1 cursor-grab"
        >
          <div className="h-1 w-9 rounded-full bg-[var(--border-l2)]" />
        </div>

        {/* Top Bar */}
        <div className="relative flex shrink-0 items-center justify-between px-4 py-2">
          <button
            type="button"
            onClick={() => setPlayerSheetOpen(false)}
            aria-label="收起播放器"
            className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
          >
            <ChevronDown className="h-5 w-5" strokeWidth={1.75} />
          </button>
          <span className="text-[12px] font-medium text-[var(--text-muted)]">正在播放</span>
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-label="更多音乐选项"
            className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
          >
            <MoreHorizontal className="h-5 w-5" strokeWidth={1.75} />
          </button>

          {moreOpen && (
            <>
              <div onClick={() => setMoreOpen(false)} className="fixed inset-0 z-10" />
              <div className="absolute right-4 top-12 z-20 w-52 rounded-[14px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-2 shadow-[0_4px_16px_rgba(0,0,0,0.06)] animate-toast-in">
                <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">
                  定时关闭
                </div>
                <div className="grid grid-cols-4 gap-1 px-1 pb-2">
                  {[null, 15, 30, 60].map((m) => (
                    <button
                      key={String(m)}
                      type="button"
                      onClick={() => {
                        setSleepTimer(m);
                        setMoreOpen(false);
                      }}
                      className={`rounded-[8px] py-1 text-[11px] font-medium ${
                        sleepTimerMinutes === m
                          ? 'bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                          : 'bg-[var(--bg-l1)] text-[var(--text-l4)]'
                      }`}
                    >
                      {m === null ? '关' : `${m}m`}
                    </button>
                  ))}
                </div>
                <div className="border-t border-[var(--border-l2)] px-2.5 pt-2 pb-1 text-[11px] font-medium text-[var(--text-muted)]">
                  音质偏好
                </div>
                <div className="grid grid-cols-3 gap-1 px-1 pb-2">
                  {(
                    [
                      ['standard', '标准'],
                      ['higher', '高品'],
                      ['lossless', '无损'],
                    ] as const
                  ).map(([q, label]) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setQuality(q);
                        setMoreOpen(false);
                      }}
                      className={`rounded-[8px] py-1 text-[11px] font-medium ${
                        quality === q
                          ? 'bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                          : 'bg-[var(--bg-l1)] text-[var(--text-l4)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    setPlayerSheetOpen(false);
                    onOpenSettings();
                  }}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-l2)] bg-[var(--bg-l1)] py-1.5 text-[12px] font-medium text-[var(--text-l3)]"
                >
                  打开音乐设置
                </button>
              </div>
            </>
          )}
        </div>

        {/* Main Scrollable Content */}
        <div className="flex flex-1 flex-col items-center justify-between overflow-y-auto px-6 pb-5 pt-2">
          {/* Album Cover (64% width square) */}
          <div className="flex w-full justify-center py-2">
            <div
              className={`aspect-square w-[64%] max-w-[230px] overflow-hidden rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] ${
                isPlaying ? 'animate-cover-breathe' : ''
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
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[var(--text-l4)]">
                  <Music className="h-8 w-8 text-[var(--text-subtle)]" strokeWidth={1.5} />
                  <span className="font-serif-editorial text-2xl font-semibold">
                    {initial}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Title & Artist */}
          <div className="mt-2 w-full text-center">
            <h2 className="truncate text-[18px] font-semibold text-[var(--text-l3)]">
              {currentTrack.title}
            </h2>
            <p className="mt-0.5 truncate text-[13px] text-[var(--text-muted)]">
              {currentTrack.artist || '未知歌手'}
            </p>
          </div>

          {/* Synced Lyrics (220px height with 40px top/bottom gradient mask) */}
          <div className="relative my-3 h-[210px] w-full overflow-hidden">
            <div
              ref={lyricContainerRef}
              className="no-scrollbar h-full w-full overflow-y-auto px-2 py-12 text-center"
            >
              {lyrics.length === 0 ? (
                <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-subtle)]">
                  暂无歌词
                </div>
              ) : (
                <div className="space-y-3">
                  {lyrics.map((line, idx) => {
                    const isActive = idx === activeLyricIdx;
                    return (
                      <button
                        key={`${line.time}-${idx}`}
                        data-lyric-idx={idx}
                        type="button"
                        onClick={() => seekTo(line.time)}
                        className={`block w-full transition-colors duration-200 ${
                          isActive
                            ? 'text-[15px] font-semibold text-[var(--text-l3)]'
                            : 'text-[13px] text-[var(--text-subtle)] hover:text-[var(--text-l4)]'
                        }`}
                      >
                        {line.text}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {/* Top & Bottom 40px fade masks */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[40px] bg-gradient-to-b from-[var(--bg-canvas)] to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-[40px] bg-gradient-to-t from-[var(--bg-canvas)] to-transparent"
            />
          </div>

          {/* Progress Bar */}
          <div className="w-full pt-1">
            <div className="relative flex items-center gap-3">
              <span className="font-mono-tabular w-10 text-right text-[11px] text-[var(--text-muted)]">
                {formatAudioTime(displayTime)}
              </span>

              <div
                ref={progressBarRef}
                onPointerDown={handleBarPointerDown}
                onPointerMove={handleBarPointerMove}
                onPointerUp={handleBarPointerUp}
                className="relative flex h-6 flex-1 cursor-pointer items-center touch-none"
              >
                {draggingTime !== null && (
                  <div
                    style={{ left: `${progressPct}%` }}
                    className="font-mono-tabular pointer-events-none absolute -top-6 -translate-x-1/2 rounded-full bg-[var(--ink-black)] px-2 py-0.5 text-[10px] text-[var(--bg-canvas)]"
                  >
                    {formatAudioTime(draggingTime)}
                  </div>
                )}
                <div className="h-[2px] w-full overflow-hidden rounded-full bg-[var(--bg-l1)]">
                  <div
                    style={{ width: `${progressPct}%` }}
                    className="h-full rounded-full bg-[var(--text-l3)]"
                  />
                </div>
                <div
                  style={{ left: `${progressPct}%` }}
                  className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-[var(--text-l3)]"
                />
              </div>

              <span className="font-mono-tabular w-10 text-[11px] text-[var(--text-muted)]">
                {formatAudioTime(totalDur)}
              </span>
            </div>
          </div>

          {/* Controls */}
          <div className="mt-3 flex w-full items-center justify-between px-2">
            <button
              type="button"
              onClick={cyclePlayMode}
              aria-label="切换播放模式"
              className="pressable flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-l4)] hover:bg-[var(--bg-l1)]"
            >
              {playMode === 'sequence' && <Repeat className="h-5 w-5" strokeWidth={1.5} />}
              {playMode === 'single' && <Repeat1 className="h-5 w-5" strokeWidth={1.5} />}
              {playMode === 'shuffle' && <Shuffle className="h-5 w-5" strokeWidth={1.5} />}
            </button>

            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={playPrev}
                aria-label="上一首"
                className="pressable flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
              >
                <SkipBack className="h-5 w-5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? '暂停' : '播放'}
                className="pressable flex h-12 w-12 items-center justify-center rounded-full bg-[var(--ink-black)] text-[var(--bg-canvas)]"
              >
                {isPlaying ? (
                  <Pause className="h-5 w-5" strokeWidth={2} />
                ) : (
                  <Play className="h-5 w-5 translate-x-[1px]" strokeWidth={2} />
                )}
              </button>
              <button
                type="button"
                onClick={playNext}
                aria-label="下一首"
                className="pressable flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
              >
                <SkipForward className="h-5 w-5" strokeWidth={1.75} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setQueueOpen((v) => !v)}
              aria-label="播放列表"
              className="pressable flex h-10 w-10 items-center justify-center rounded-full text-[var(--text-l4)] hover:bg-[var(--bg-l1)]"
            >
              <ListMusic className="h-5 w-5" strokeWidth={1.5} />
            </button>
          </div>

          {/* Queue inline drawer when toggled */}
          {queueOpen && (
            <div className="mt-3 max-h-40 w-full overflow-y-auto rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-2">
              <div className="px-2 pb-1 text-[11px] font-medium text-[var(--text-muted)]">
                播放队列（{queue.length} 首）
              </div>
              {queue.map((t) => {
                const active = t.id === currentTrack.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => playTrack(t)}
                    className={`flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left text-[12px] ${
                      active
                        ? 'bg-[var(--bg-canvas)] font-semibold text-[var(--text-l3)]'
                        : 'text-[var(--text-l4)] hover:bg-[var(--bg-canvas)]/60'
                    }`}
                  >
                    <span className="truncate">{t.title}</span>
                    <span className="ml-2 shrink-0 text-[11px] text-[var(--text-muted)]">
                      {t.artist || '未知'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Exit Player Text Button */}
          <button
            type="button"
            onClick={() => setExitConfirmOpen(true)}
            className="text-pressable mt-3 py-1 text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text-l3)]"
          >
            退出播放器
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={exitConfirmOpen}
        title="退出播放器"
        description="确定要退出音乐播放器吗？将停止播放、清空队列并隐藏胶囊。"
        confirmLabel="确认退出"
        onCancel={() => setExitConfirmOpen(false)}
        onConfirm={() => {
          setExitConfirmOpen(false);
          closePlayer();
        }}
      />
    </div>
  );
}
