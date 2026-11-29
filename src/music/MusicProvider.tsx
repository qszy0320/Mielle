import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AudioCacheEntry,
  MusicPlaylist,
  MusicPlayMode,
  MusicTrack,
} from '../types/mielle';
import {
  cacheAudioBlob,
  clearMusicDataConfirmed,
  deleteFromStore,
  getAllFromStore,
  getFromStore,
  putToStore,
  subscribeDataChanges,
} from '../db/mielleDb';
import { loadPreferences, savePreferences } from '../db/preferences';
import { useToast } from '../components/ui/ToastProvider';

interface MusicContextValue {
  tracks: MusicTrack[];
  playlists: MusicPlaylist[];
  queue: MusicTrack[];
  currentTrack: MusicTrack | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  playMode: MusicPlayMode;
  playerActive: boolean; // whether capsule is shown
  playerSheetOpen: boolean;
  sleepTimerMinutes: number | null;
  quality: 'standard' | 'higher' | 'lossless';
  setQuality: (q: 'standard' | 'higher' | 'lossless') => void;
  setSleepTimer: (mins: number | null) => void;
  setPlayerSheetOpen: (open: boolean) => void;
  playTrack: (track: MusicTrack, customQueue?: MusicTrack[]) => Promise<void>;
  togglePlay: () => Promise<void>;
  pauseOnly: () => void;
  closePlayer: () => void;
  playNext: () => Promise<void>;
  playPrev: () => Promise<void>;
  seekTo: (seconds: number) => void;
  cyclePlayMode: () => void;
  reloadMusicData: () => Promise<void>;
  deleteTrack: (trackId: string) => Promise<void>;
  unbindPlaylist: (playlistId: string) => Promise<void>;
  clearAllMusic: () => Promise<void>;
  updateTrackLyrics: (trackId: string, lyricText: string) => Promise<void>;
  renameTrack: (trackId: string, newTitle: string) => Promise<void>;
}

const MusicContext = createContext<MusicContextValue | null>(null);

export function useMusic() {
  const ctx = useContext(MusicContext);
  if (!ctx) throw new Error('useMusic must be used inside MusicProvider');
  return ctx;
}

// Single global HTMLAudioElement outside React component lifecycle
const globalAudio: HTMLAudioElement =
  typeof Audio !== 'undefined' ? new Audio() : ({} as HTMLAudioElement);

export function MusicProvider({ children }: { children: React.ReactNode }) {
  const { showToast } = useToast();
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [queue, setQueue] = useState<MusicTrack[]>([]);
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playMode, setPlayMode] = useState<MusicPlayMode>('sequence');
  const [playerActive, setPlayerActive] = useState(false);
  const [playerSheetOpen, setPlayerSheetOpen] = useState(false);
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<number | null>(null);
  const [quality, setQuality] = useState<'standard' | 'higher' | 'lossless'>('standard');

  const objectUrlRef = useRef<string | null>(null);
  const sleepTimerRef = useRef<number | null>(null);
  const queueRef = useRef<MusicTrack[]>([]);
  const currentTrackRef = useRef<MusicTrack | null>(null);
  const playModeRef = useRef<MusicPlayMode>('sequence');

  queueRef.current = queue;
  currentTrackRef.current = currentTrack;
  playModeRef.current = playMode;

  const revokeObjectUrl = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  };

  const reloadMusicData = useCallback(async () => {
    const [loadedTracks, loadedPlaylists] = await Promise.all([
      getAllFromStore<MusicTrack>('musicTracks'),
      getAllFromStore<MusicPlaylist>('musicPlaylists'),
    ]);
    loadedTracks.sort((a, b) => a.addedAt - b.addedAt);
    loadedPlaylists.sort((a, b) => b.boundAt - a.boundAt);
    setTracks(loadedTracks);
    setPlaylists(loadedPlaylists);

    // Check total local music size >= 300MB
    const totalLocalBytes = loadedTracks
      .filter((t) => t.source === 'local')
      .reduce((sum, t) => sum + (t.sizeBytes ?? t.fileBlob?.size ?? 0), 0);
    if (totalLocalBytes >= 300 * 1024 * 1024) {
      showToast('本地音乐占用较大，建议清理');
    }
  }, [showToast]);

  useEffect(() => {
    reloadMusicData();
    const unsub = subscribeDataChanges((store) => {
      if (store === 'all' || store === 'musicTracks' || store === 'musicPlaylists') {
        reloadMusicData();
      }
    });
    return () => {
      unsub();
    };
  }, [reloadMusicData]);

  const resolveRemoteUrl = useCallback(
    async (track: MusicTrack): Promise<string | null> => {
      const prefs = loadPreferences();
      const base = prefs.musicServiceUrl.trim().replace(/\/+$/, '');
      if (!base) {
        showToast('需先在音乐设置中填写音乐服务地址');
        return null;
      }

      // Check audio cache first if enabled
      if (prefs.cacheAudio) {
        try {
          const cached = await getFromStore<AudioCacheEntry>('audioCache', track.id);
          if (cached?.blob) {
            revokeObjectUrl();
            const url = URL.createObjectURL(cached.blob);
            objectUrlRef.current = url;
            return url;
          }
        } catch {
          // ignore cache read error
        }
      }

      try {
        const endpoint =
          track.source === 'netease'
            ? `${base}/song/url/v1?id=${encodeURIComponent(track.remoteTrackId || track.id)}&level=${quality}`
            : `${base}/qq/song/url?id=${encodeURIComponent(track.remoteTrackId || track.id)}`;
        const res = await fetch(endpoint);
        if (res.status === 403 || !res.ok) {
          return null;
        }
        const data = (await res.json()) as {
          data?: Array<{ url?: string; code?: number }>;
          url?: string;
        };
        const directUrl = data?.data?.[0]?.url || data?.url || null;
        if (!directUrl) return null;

        if (prefs.cacheAudio) {
          fetch(directUrl)
            .then((r) => (r.ok ? r.blob() : null))
            .then((blob) => {
              if (blob && blob.size > 0) {
                cacheAudioBlob(track.id, blob).catch(() => {});
              }
            })
            .catch(() => {});
        }
        return directUrl;
      } catch {
        return null;
      }
    },
    [quality, showToast]
  );

  const playTrackInternal = useCallback(
    async (track: MusicTrack, customQueue?: MusicTrack[], skippedIds = new Set<string>()) => {
      const targetQueue = customQueue ?? (queueRef.current.length > 0 ? queueRef.current : tracks);
      if (customQueue) {
        setQueue(customQueue);
      } else if (queueRef.current.length === 0) {
        setQueue(tracks);
      }

      let srcUrl: string | null = null;
      if (track.source === 'local') {
        if (!track.fileBlob) {
          showToast(`《${track.title}》本地音频文件缺失`);
          return;
        }
        revokeObjectUrl();
        srcUrl = URL.createObjectURL(track.fileBlob);
        objectUrlRef.current = srcUrl;
      } else {
        srcUrl = await resolveRemoteUrl(track);
        if (!srcUrl) {
          showToast(`《${track.title}》暂无版权，已跳过`);
          skippedIds.add(track.id);
          const idx = targetQueue.findIndex((t) => t.id === track.id);
          const nextCandidate = targetQueue.find(
            (t, i) => i > idx && !skippedIds.has(t.id)
          ) ?? targetQueue.find((t) => !skippedIds.has(t.id));
          if (nextCandidate) {
            await playTrackInternal(nextCandidate, targetQueue, skippedIds);
          }
          return;
        }
      }

      setCurrentTrack(track);
      setPlayerActive(true);
      setCurrentTime(0);
      setDuration(track.duration || 0);

      try {
        globalAudio.pause();
        globalAudio.src = srcUrl;
        globalAudio.load();
        await globalAudio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    },
    [resolveRemoteUrl, showToast, tracks]
  );

  const playTrack = useCallback(
    async (track: MusicTrack, customQueue?: MusicTrack[]) => {
      await playTrackInternal(track, customQueue);
    },
    [playTrackInternal]
  );

  const playNext = useCallback(async () => {
    const q = queueRef.current;
    const cur = currentTrackRef.current;
    if (q.length === 0) return;

    if (playModeRef.current === 'single' && cur) {
      globalAudio.currentTime = 0;
      await globalAudio.play().catch(() => {});
      setIsPlaying(true);
      return;
    }

    if (playModeRef.current === 'shuffle') {
      const others = q.filter((t) => t.id !== cur?.id);
      const next =
        others.length > 0
          ? others[Math.floor(Math.random() * others.length)]
          : q[0];
      await playTrackInternal(next);
      return;
    }

    const idx = cur ? q.findIndex((t) => t.id === cur.id) : -1;
    const nextIdx = idx + 1 < q.length ? idx + 1 : 0;
    await playTrackInternal(q[nextIdx]);
  }, [playTrackInternal]);

  const playPrev = useCallback(async () => {
    const q = queueRef.current;
    const cur = currentTrackRef.current;
    if (q.length === 0) return;
    const idx = cur ? q.findIndex((t) => t.id === cur.id) : 0;
    const prevIdx = idx - 1 >= 0 ? idx - 1 : q.length - 1;
    await playTrackInternal(q[prevIdx]);
  }, [playTrackInternal]);

  const togglePlay = useCallback(async () => {
    if (!currentTrackRef.current) {
      if (tracks.length > 0) {
        await playTrackInternal(tracks[0], tracks);
      }
      return;
    }
    if (globalAudio.paused) {
      try {
        await globalAudio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      globalAudio.pause();
      setIsPlaying(false);
    }
  }, [playTrackInternal, tracks]);

  const pauseOnly = useCallback(() => {
    globalAudio.pause();
    setIsPlaying(false);
  }, []);

  const closePlayer = useCallback(() => {
    globalAudio.pause();
    globalAudio.removeAttribute('src');
    globalAudio.load();
    revokeObjectUrl();
    setIsPlaying(false);
    setCurrentTrack(null);
    setQueue([]);
    setCurrentTime(0);
    setDuration(0);
    setPlayerActive(false);
    setPlayerSheetOpen(false);
    showToast('音乐播放器已关闭，可在音乐页重新开启');
  }, [showToast]);

  const seekTo = useCallback((seconds: number) => {
    if (!Number.isFinite(seconds)) return;
    globalAudio.currentTime = Math.max(0, seconds);
    setCurrentTime(Math.max(0, seconds));
  }, []);

  const cyclePlayMode = useCallback(() => {
    setPlayMode((prev) => {
      const next: MusicPlayMode =
        prev === 'sequence' ? 'single' : prev === 'single' ? 'shuffle' : 'sequence';
      const label =
        next === 'sequence' ? '顺序播放' : next === 'single' ? '单曲循环' : '随机播放';
      showToast(label);
      return next;
    });
  }, [showToast]);

  const setSleepTimer = useCallback(
    (mins: number | null) => {
      if (sleepTimerRef.current) {
        window.clearTimeout(sleepTimerRef.current);
        sleepTimerRef.current = null;
      }
      setSleepTimerMinutes(mins);
      if (mins && mins > 0) {
        sleepTimerRef.current = window.setTimeout(() => {
          globalAudio.pause();
          setIsPlaying(false);
          setSleepTimerMinutes(null);
          showToast('定时关闭已触发，已暂停播放');
        }, mins * 60 * 1000);
        showToast(`将在 ${mins} 分钟后暂停播放`);
      } else {
        showToast('已关闭定时停止');
      }
    },
    [showToast]
  );

  // Wire global audio events
  useEffect(() => {
    const onTimeUpdate = () => {
      setCurrentTime(globalAudio.currentTime || 0);
    };
    const onLoadedMetadata = () => {
      if (Number.isFinite(globalAudio.duration) && globalAudio.duration > 0) {
        setDuration(globalAudio.duration);
      }
    };
    const onEnded = () => {
      playNext();
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    globalAudio.addEventListener('timeupdate', onTimeUpdate);
    globalAudio.addEventListener('loadedmetadata', onLoadedMetadata);
    globalAudio.addEventListener('ended', onEnded);
    globalAudio.addEventListener('play', onPlay);
    globalAudio.addEventListener('pause', onPause);

    return () => {
      globalAudio.removeEventListener('timeupdate', onTimeUpdate);
      globalAudio.removeEventListener('loadedmetadata', onLoadedMetadata);
      globalAudio.removeEventListener('ended', onEnded);
      globalAudio.removeEventListener('play', onPlay);
      globalAudio.removeEventListener('pause', onPause);
    };
  }, [playNext]);

  const deleteTrack = useCallback(
    async (trackId: string) => {
      if (currentTrackRef.current?.id === trackId) {
        closePlayer();
      }
      await deleteFromStore('musicTracks', trackId);
      await reloadMusicData();
    },
    [closePlayer, reloadMusicData]
  );

  const unbindPlaylist = useCallback(
    async (playlistId: string) => {
      const related = tracks.filter((t) => t.playlistId === playlistId);
      for (const t of related) {
        if (currentTrackRef.current?.id === t.id) {
          closePlayer();
        }
        await deleteFromStore('musicTracks', t.id);
      }
      await deleteFromStore('musicPlaylists', playlistId);
      await reloadMusicData();
      showToast('已解绑歌单');
    },
    [closePlayer, reloadMusicData, showToast, tracks]
  );

  const clearAllMusic = useCallback(async () => {
    closePlayer();
    await clearMusicDataConfirmed();
    savePreferences({ musicServiceUrl: loadPreferences().musicServiceUrl });
    await reloadMusicData();
    showToast('已清空音乐数据');
  }, [closePlayer, reloadMusicData, showToast]);

  const updateTrackLyrics = useCallback(
    async (trackId: string, lyricText: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target) return;
      const updated = { ...target, lyricText };
      await putToStore('musicTracks', updated);
      if (currentTrackRef.current?.id === trackId) {
        setCurrentTrack(updated);
      }
      await reloadMusicData();
    },
    [reloadMusicData, tracks]
  );

  const renameTrack = useCallback(
    async (trackId: string, newTitle: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target || !newTitle.trim()) return;
      const updated = { ...target, title: newTitle.trim() };
      await putToStore('musicTracks', updated);
      if (currentTrackRef.current?.id === trackId) {
        setCurrentTrack(updated);
      }
      await reloadMusicData();
    },
    [reloadMusicData, tracks]
  );

  return (
    <MusicContext.Provider
      value={{
        tracks,
        playlists,
        queue,
        currentTrack,
        isPlaying,
        currentTime,
        duration,
        playMode,
        playerActive,
        playerSheetOpen,
        sleepTimerMinutes,
        quality,
        setQuality,
        setSleepTimer,
        setPlayerSheetOpen,
        playTrack,
        togglePlay,
        pauseOnly,
        closePlayer,
        playNext,
        playPrev,
        seekTo,
        cyclePlayMode,
        reloadMusicData,
        deleteTrack,
        unbindPlaylist,
        clearAllMusic,
        updateTrackLyrics,
        renameTrack,
      }}
    >
      {children}
    </MusicContext.Provider>
  );
}
