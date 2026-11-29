import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Clock,
  ListMusic,
  Loader2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { SleepTimerOption, useMusic } from '../../context/MusicContext';
import {
  findActiveLyricIndex,
  formatAudioTime,
  MUSIC_PLAY_MODE_LABEL,
  parseLrcLyrics,
} from '../../utils/music';
import { BlobImage } from '../ui/BlobImage';
import { BottomSheet, ConfirmDialog } from '../ui/CommonUI';

const TIMER_OPTIONS: { value: SleepTimerOption; label: string }[] = [
  { value: 'off', label: '关闭' },
  { value: 15, label: '15 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 60, label: '60 分钟' },
  { value: 'end', label: '播完本曲' },
];

export const FullMusicPlayerSheet: React.FC = () => {
  const {
    currentTrack,
    queue,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    playMode,
    sleepTimer,
    sleepRemainingSec,
    fullPlayerOpen,
    setFullPlayerOpen,
    setSettingsModalOpen,
    togglePlay,
    playNext,
    playPrev,
    playTrack,
    seekTo,
    cyclePlayMode,
    setSleepTimer,
    endSession,
  } = useMusic();

  const [queueOpen, setQueueOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);

  const lyricLines = useMemo(
    () => parseLrcLyrics(currentTrack?.lyrics),
    [currentTrack?.lyrics]
  );
  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(lyricLines, currentTime),
    [lyricLines, currentTime]
  );

  const lyricScrollRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!fullPlayerOpen || activeLyricIdx < 0 || !activeLineRef.current) return;
    activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeLyricIdx, fullPlayerOpen]);

  if (!currentTrack) return null;

  const safeDuration = duration > 0 ? duration : currentTrack.duration || 0;
  const ModeIcon =
    playMode === 'loop-one' ? Repeat1 : playMode === 'shuffle' ? Shuffle : Repeat;

  const timerLabel =
    sleepTimer === 'off'
      ? null
      : sleepTimer === 'end'
      ? '播完本曲停止'
      : sleepRemainingSec !== null
      ? `${formatAudioTime(sleepRemainingSec)} 后停止`
      : `${sleepTimer} 分钟后停止`;

  return (
    <>
      <BottomSheet
        open={fullPlayerOpen}
        onClose={() => setFullPlayerOpen(false)}
        maxHeightClass="max-h-[90vh]"
      >
        <div className="space-y-4">
          {/* 顶部栏 */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setFullPlayerOpen(false)}
              aria-label="收起播放器"
              className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--surface-2)] pressable"
            >
              <ChevronDown className="w-5 h-5 stroke-[1.75]" />
            </button>
            <div className="min-w-0 text-center flex-1">
              <div className="text-[15px] font-bold text-[var(--text-1)] truncate">
                {currentTrack.title}
              </div>
              <div className="text-[12px] text-[var(--text-3)] truncate">
                {currentTrack.artist}
                {timerLabel ? ` · ${timerLabel}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="播放器菜单"
              className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--surface-2)] pressable"
            >
              <MoreHorizontal className="w-5 h-5 stroke-[1.75]" />
            </button>
          </div>

          {/* 专辑封面 */}
          <div className="flex justify-center pt-1">
            <div
              className={`w-[58%] max-w-[228px] aspect-square rounded-[16px] border border-[var(--border)] bg-[var(--surface-2)] overflow-hidden flex items-center justify-center ${
                isPlaying ? 'animate-music-breathe' : ''
              }`}
            >
              {currentTrack.coverImageId || currentTrack.coverUrl ? (
                <BlobImage
                  imageId={currentTrack.coverImageId}
                  srcFallback={currentTrack.coverUrl}
                  variant="full"
                  lazy={false}
                  alt={currentTrack.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Music2 className="w-12 h-12 stroke-[1.25] text-[var(--text-3)]" />
              )}
            </div>
          </div>

          {/* 同步歌词区 / 队列面板 */}
          {queueOpen ? (
            <div className="h-[168px] overflow-y-auto rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)]/50 divide-y divide-[var(--divider)]">
              {queue.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12px] text-[var(--text-3)]">
                  当前播放队列为空
                </div>
              ) : (
                queue.map((trk, idx) => {
                  const isCur = trk.id === currentTrack.id;
                  return (
                    <button
                      key={trk.id}
                      type="button"
                      onClick={() => void playTrack(trk, queue)}
                      className={`w-full px-3 py-2 flex items-center justify-between text-left ${
                        isCur ? 'bg-[var(--surface)] font-semibold text-[var(--text-1)]' : 'text-[var(--text-2)]'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2 flex-1">
                        <span className="text-[11px] text-[var(--text-4)] tabular-nums w-5 shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-[13px] truncate">{trk.title}</span>
                      </div>
                      <span className="text-[11px] text-[var(--text-3)] truncate max-w-[90px] ml-2">
                        {trk.artist}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          ) : (
            <div
              ref={lyricScrollRef}
              className="h-[168px] overflow-y-auto px-3 py-4 text-center space-y-2.5 [mask-image:linear-gradient(to_bottom,transparent,black_16%,black_84%,transparent)]"
            >
              {lyricLines.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[12px] text-[var(--text-3)] px-4 leading-relaxed">
                  暂无歌词（可在音乐页为本地曲目导入 .lrc）
                </div>
              ) : (
                lyricLines.map((line, i) => {
                  const active = i === activeLyricIdx;
                  return (
                    <button
                      key={`${line.time}_${i}`}
                      ref={active ? activeLineRef : undefined}
                      type="button"
                      onClick={() => seekTo(line.time)}
                      className={`block w-full text-center transition-all leading-relaxed ${
                        active
                          ? 'text-[14px] font-semibold text-[var(--text-1)]'
                          : 'text-[13px] text-[var(--text-3)] opacity-75 hover:opacity-100'
                      }`}
                    >
                      {line.text}
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* 进度条 + 时间 */}
          <div className="space-y-1.5">
            <input
              type="range"
              min={0}
              max={Math.max(1, safeDuration)}
              step={0.5}
              value={Math.min(currentTime, Math.max(1, safeDuration))}
              onChange={(e) => seekTo(Number(e.target.value))}
              className="mg-slider"
              aria-label="播放进度"
            />
            <div className="flex items-center justify-between text-[11px] text-[var(--text-3)] tabular-nums">
              <span>{formatAudioTime(currentTime)}</span>
              <span>{formatAudioTime(safeDuration)}</span>
            </div>
          </div>

          {/* 主控按钮区 */}
          <div className="flex items-center justify-between px-2">
            <button
              type="button"
              onClick={cyclePlayMode}
              title={MUSIC_PLAY_MODE_LABEL[playMode]}
              aria-label={`切换播放模式（当前：${MUSIC_PLAY_MODE_LABEL[playMode]}）`}
              className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--text-2)] hover:bg-[var(--surface-2)] pressable"
            >
              <ModeIcon className="w-[18px] h-[18px] stroke-[1.75]" />
            </button>

            <button
              type="button"
              onClick={() => void playPrev()}
              aria-label="上一首"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--text-1)] hover:bg-[var(--surface-2)] pressable"
            >
              <SkipBack className="w-5 h-5 stroke-[1.75]" />
            </button>

            <button
              type="button"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? '暂停' : '播放'}
              className="w-[52px] h-[52px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] flex items-center justify-center pressable"
            >
              {isBuffering ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-5 h-5 stroke-[2]" />
              ) : (
                <Play className="w-5 h-5 stroke-[2] translate-x-[1px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void playNext(false)}
              aria-label="下一首"
              className="w-11 h-11 rounded-full flex items-center justify-center text-[var(--text-1)] hover:bg-[var(--surface-2)] pressable"
            >
              <SkipForward className="w-5 h-5 stroke-[1.75]" />
            </button>

            <button
              type="button"
              onClick={() => setQueueOpen((v) => !v)}
              aria-label="播放队列"
              className={`w-10 h-10 rounded-full flex items-center justify-center pressable ${
                queueOpen
                  ? 'bg-[var(--surface-2)] text-[var(--text-1)]'
                  : 'text-[var(--text-2)] hover:bg-[var(--surface-2)]'
              }`}
            >
              <ListMusic className="w-[18px] h-[18px] stroke-[1.75]" />
            </button>
          </div>

          <div className="pt-1 flex justify-center">
            <button
              type="button"
              onClick={() => setExitConfirmOpen(true)}
              className="h-[34px] px-4 rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-3)] hover:bg-[var(--surface-hover)] pressable"
            >
              退出播放器
            </button>
          </div>
        </div>
      </BottomSheet>

      <BottomSheet open={menuOpen} onClose={() => setMenuOpen(false)} title="播放选项">
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-1)]">
              <Clock className="w-4 h-4 stroke-[1.75] text-[var(--text-3)]" />
              <span>定时停止</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {TIMER_OPTIONS.map((opt) => {
                const active = sleepTimer === opt.value;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => {
                      setSleepTimer(opt.value);
                      setMenuOpen(false);
                    }}
                    className={`h-[34px] rounded-[8px] border text-[12px] ${
                      active
                        ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] font-semibold'
                        : 'border-[var(--border-deep)] text-[var(--text-2)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setFullPlayerOpen(false);
              setSettingsModalOpen(true);
            }}
            className="w-full h-[44px] rounded-[12px] border border-[var(--border)] px-4 flex items-center gap-2 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-hover)]"
          >
            <Settings className="w-4 h-4 stroke-[1.75] text-[var(--text-3)]" />
            <span>音乐设置</span>
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={exitConfirmOpen}
        title="退出播放器"
        description="将关闭悬浮播放条并停止播放（不会删除歌单与本地歌曲）。"
        confirmLabel="退出"
        onCancel={() => setExitConfirmOpen(false)}
        onConfirm={() => {
          setExitConfirmOpen(false);
          endSession();
        }}
      />
    </>
  );
};
