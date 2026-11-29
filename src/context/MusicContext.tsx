import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { dbApi, isQuotaError } from '../db/indexedDb';
import { MusicPlayMode, MusicPlaylist, MusicSettings, MusicTrack } from '../types/models';
import { uid } from '../utils/format';
import {
  clearMusicCookies,
  fetchPlaylistTracksFromRemote,
  getMusicCookie,
  loadMusicSettings,
  RemotePlaylistPreview,
  resolveRemoteSongStreamAndLyric,
  saveMusicSettings,
} from '../utils/music';
import { useApp } from './AppContext';

export type SleepTimerOption = 'off' | 15 | 30 | 60 | 'end';

const AUDIO_EXT_RE = /\.(mp3|flac|m4a|wav|ogg|aac|opus)$/i;
const MAX_LOCAL_AUDIO_BYTES = 30 * 1024 * 1024;
const LOCAL_AUDIO_WARN_BYTES = 300 * 1024 * 1024;

interface MusicContextValue {
  tracks: MusicTrack[];
  playlists: MusicPlaylist[];
  queue: MusicTrack[];
  currentTrack: MusicTrack | null;
  hasSession: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  playMode: MusicPlayMode;
  sleepTimer: SleepTimerOption;
  sleepRemainingSec: number | null;
  musicSettings: MusicSettings;
  localAudioTotalBytes: number;
  storageWarning: boolean;

  fullPlayerOpen: boolean;
  setFullPlayerOpen: (open: boolean) => void;
  settingsModalOpen: boolean;
  setSettingsModalOpen: (open: boolean) => void;
  addPlaylistOpen: boolean;
  setAddPlaylistOpen: (open: boolean) => void;

  updateMusicSettings: (patch: Partial<MusicSettings>) => void;
  reloadMusicData: () => Promise<void>;
  playTrack: (track: MusicTrack, customQueue?: MusicTrack[]) => Promise<void>;
  playPlaylist: (playlistId: string, startIndex?: number) => Promise<void>;
  togglePlay: () => Promise<void>;
  pauseKeepSession: () => void;
  endSession: () => void;
  playNext: (fromAutoEnd?: boolean) => Promise<void>;
  playPrev: () => Promise<void>;
  seekTo: (seconds: number) => void;
  cyclePlayMode: () => void;
  setSleepTimer: (opt: SleepTimerOption) => void;

  addLocalTracks: (files: FileList | File[]) => Promise<{ added: number; matchedLrc: number }>;
  updateTrackLrc: (trackId: string, lrcText: string) => Promise<void>;
  renameTrack: (trackId: string, newTitle: string) => Promise<void>;
  deleteTrack: (trackId: string) => Promise<void>;

  bindRemotePlaylists: (
    previews: RemotePlaylistPreview[],
    platform: 'netease' | 'qq'
  ) => Promise<number>;
  refreshPlaylist: (playlistId: string) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  clearAllMusicData: () => Promise<void>;
}

const MusicContext = createContext<MusicContextValue | null>(null);

export const MusicProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { showToast } = useApp();

  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [queue, setQueue] = useState<MusicTrack[]>([]);
  const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
  const [hasSession, setHasSession] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [musicSettings, setMusicSettings] = useState<MusicSettings>(() => loadMusicSettings());
  const [sleepTimer, setSleepTimerState] = useState<SleepTimerOption>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

  const [fullPlayerOpen, setFullPlayerOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [addPlaylistOpen, setAddPlaylistOpen] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const queueRef = useRef<MusicTrack[]>([]);
  queueRef.current = queue;
  const currentTrackRef = useRef<MusicTrack | null>(null);
  currentTrackRef.current = currentTrack;
  const musicSettingsRef = useRef(musicSettings);
  musicSettingsRef.current = musicSettings;
  const sleepTimerRef = useRef<SleepTimerOption>(sleepTimer);
  sleepTimerRef.current = sleepTimer;
  const skipGuardRef = useRef(0);

  const revokeCurrentAudioUrl = useCallback(() => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const reloadMusicData = useCallback(async () => {
    const [t, p] = await Promise.all([dbApi.getMusicTracks(), dbApi.getMusicPlaylists()]);
    setTracks(t.sort((a, b) => b.createdAt - a.createdAt));
    setPlaylists(p.sort((a, b) => b.createdAt - a.createdAt));
  }, []);

  useEffect(() => {
    void reloadMusicData();
  }, [reloadMusicData]);

  const updateMusicSettings = useCallback((patch: Partial<MusicSettings>) => {
    setMusicSettings((prev) => {
      const next = { ...prev, ...patch };
      saveMusicSettings(next);
      if (audioRef.current && typeof next.volume === 'number') {
        audioRef.current.volume = Math.min(1, Math.max(0, next.volume));
      }
      return next;
    });
  }, []);

  const localAudioTotalBytes = useMemo(
    () =>
      tracks
        .filter((t) => t.source === 'local')
        .reduce((sum, t) => sum + (t.bytes || t.audioBlob?.size || 0), 0),
    [tracks]
  );

  const storageWarning = localAudioTotalBytes > LOCAL_AUDIO_WARN_BYTES;

  const ensureAudioElement = useCallback(() => {
    if (!audioRef.current) {
      const el = new Audio();
      el.preload = 'metadata';
      el.volume = musicSettingsRef.current.volume ?? 0.9;
      audioRef.current = el;
    }
    return audioRef.current;
  }, []);

  const playTrackInternal = useCallback(
    async (track: MusicTrack, customQueue?: MusicTrack[]) => {
      const el = ensureAudioElement();
      if (customQueue && customQueue.length > 0) {
        setQueue(customQueue);
      } else if (queueRef.current.length === 0) {
        setQueue(tracks.length > 0 ? tracks : [track]);
      } else if (!queueRef.current.some((t) => t.id === track.id)) {
        setQueue((prev) => [track, ...prev]);
      }

      setCurrentTrack(track);
      setHasSession(true);
      setCurrentTime(0);
      setDuration(track.duration || 0);
      setIsBuffering(true);
      revokeCurrentAudioUrl();

      try {
        let srcUrl = '';
        if (track.source === 'local') {
          if (track.audioBlob) {
            srcUrl = URL.createObjectURL(track.audioBlob);
            activeObjectUrlRef.current = srcUrl;
          } else if (track.url) {
            srcUrl = track.url;
          } else {
            throw new Error('本地音频文件缺失');
          }
        } else {
          // 优先检查 500MB FIFO 音频缓存
          const cached = await dbApi.getCachedAudioByTrackId(track.id);
          if (cached?.blob) {
            srcUrl = URL.createObjectURL(cached.blob);
            activeObjectUrlRef.current = srcUrl;
            void dbApi.saveCachedAudio(
              { ...cached, lastPlayedAt: Date.now() },
              (musicSettingsRef.current.maxCacheMb || 500) * 1024 * 1024
            );
          } else {
            const cookie = getMusicCookie(track.source);
            const resolved = await resolveRemoteSongStreamAndLyric(
              musicSettingsRef.current.serviceUrl,
              track,
              cookie
            );
            srcUrl = resolved.streamUrl;
            if (resolved.lyrics && !track.lyrics) {
              const updatedTrack = { ...track, lyrics: resolved.lyrics, updatedAt: Date.now() };
              void dbApi.saveMusicTrack(updatedTrack);
              setCurrentTrack(updatedTrack);
              setTracks((prev) => prev.map((x) => (x.id === updatedTrack.id ? updatedTrack : x)));
            }
            if (musicSettingsRef.current.cacheAudio) {
              // 后台静默缓存音频（上限 500MB FIFO）
              void fetch(srcUrl)
                .then((r) => (r.ok ? r.blob() : null))
                .then((blob) => {
                  if (!blob || blob.size === 0 || blob.size > 40 * 1024 * 1024) return;
                  return dbApi.saveCachedAudio(
                    {
                      id: `cache_${track.id}`,
                      trackId: track.id,
                      blob,
                      bytes: blob.size,
                      lastPlayedAt: Date.now(),
                      createdAt: Date.now(),
                    },
                    (musicSettingsRef.current.maxCacheMb || 500) * 1024 * 1024
                  );
                })
                .catch(() => {});
            }
          }
        }

        if (currentTrackRef.current?.id !== track.id) return;
        el.src = srcUrl;
        el.load();
        await el.play();
        skipGuardRef.current = 0;
        setIsPlaying(true);
      } catch (err) {
        setIsPlaying(false);
        const msg = err instanceof Error ? err.message : '';
        if (msg === 'NO_COPYRIGHT' || /403|copyright/i.test(msg)) {
          showToast(`《${track.title}》暂无版权，已跳过`);
          const q = customQueue || queueRef.current;
          if (q.length > 1 && skipGuardRef.current < Math.min(q.length - 1, 5)) {
            skipGuardRef.current += 1;
            const idx = q.findIndex((x) => x.id === track.id);
            const next = q[(idx + 1) % q.length];
            if (next) {
              window.setTimeout(() => {
                void playTrackInternal(next, q);
              }, 200);
            }
          }
        } else if (err instanceof Error && err.name === 'NotAllowedError') {
          showToast('浏览器拦截了自动播放，请再次点击播放');
        } else {
          showToast(msg || `无法播放《${track.title}》`);
        }
      } finally {
        setIsBuffering(false);
      }
    },
    [ensureAudioElement, revokeCurrentAudioUrl, showToast, tracks]
  );

  const playNext = useCallback(
    async (fromAutoEnd = false) => {
      const q = queueRef.current.length > 0 ? queueRef.current : tracks;
      if (q.length === 0) return;

      if (fromAutoEnd && sleepTimerRef.current === 'end') {
        setSleepTimerState('off');
        setSleepRemainingSec(null);
        setIsPlaying(false);
        showToast('播完本曲后已定时暂停');
        return;
      }

      const mode = musicSettingsRef.current.playMode;
      const cur = currentTrackRef.current;
      if (fromAutoEnd && mode === 'loop-one' && cur) {
        const el = audioRef.current;
        if (el) {
          el.currentTime = 0;
          await el.play().catch(() => {});
          setIsPlaying(true);
          return;
        }
      }

      if (mode === 'shuffle' && q.length > 1) {
        const candidates = q.filter((x) => x.id !== cur?.id);
        const pick = candidates[Math.floor(Math.random() * candidates.length)] || q[0];
        await playTrackInternal(pick, q);
        return;
      }

      const idx = cur ? q.findIndex((x) => x.id === cur.id) : -1;
      const next = q[(idx + 1) % q.length];
      if (next) await playTrackInternal(next, q);
    },
    [playTrackInternal, showToast, tracks]
  );

  const playPrev = useCallback(async () => {
    const q = queueRef.current.length > 0 ? queueRef.current : tracks;
    if (q.length === 0) return;
    const el = audioRef.current;
    if (el && el.currentTime > 4) {
      el.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const cur = currentTrackRef.current;
    const idx = cur ? q.findIndex((x) => x.id === cur.id) : 0;
    const prevIdx = (idx - 1 + q.length) % q.length;
    await playTrackInternal(q[prevIdx], q);
  }, [playTrackInternal, tracks]);

  useEffect(() => {
    const el = ensureAudioElement();
    const onTimeUpdate = () => setCurrentTime(el.currentTime || 0);
    const onLoadedMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
      }
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsBuffering(true);
    const onCanPlay = () => setIsBuffering(false);
    const onEnded = () => {
      void playNext(true);
    };
    const onError = () => {
      setIsBuffering(false);
      setIsPlaying(false);
    };

    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('loadedmetadata', onLoadedMeta);
    el.addEventListener('play', onPlay);
    el.addEventListener('pause', onPause);
    el.addEventListener('waiting', onWaiting);
    el.addEventListener('canplay', onCanPlay);
    el.addEventListener('ended', onEnded);
    el.addEventListener('error', onError);

    return () => {
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('loadedmetadata', onLoadedMeta);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('waiting', onWaiting);
      el.removeEventListener('canplay', onCanPlay);
      el.removeEventListener('ended', onEnded);
      el.removeEventListener('error', onError);
    };
  }, [ensureAudioElement, playNext]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      revokeCurrentAudioUrl();
    };
  }, [revokeCurrentAudioUrl]);

  // 定时停止倒计时
  useEffect(() => {
    if (sleepTimer === 'off' || sleepTimer === 'end') {
      setSleepRemainingSec(null);
      return;
    }
    setSleepRemainingSec(sleepTimer * 60);
    const interval = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          audioRef.current?.pause();
          setIsPlaying(false);
          setSleepTimerState('off');
          showToast('定时停止已到，已暂停播放');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [sleepTimer, showToast]);

  const setSleepTimer = useCallback((opt: SleepTimerOption) => {
    setSleepTimerState(opt);
  }, []);

  const togglePlay = useCallback(async () => {
    const el = ensureAudioElement();
    if (!currentTrackRef.current) {
      const first = queueRef.current[0] || tracks[0];
      if (first) await playTrackInternal(first);
      return;
    }
    if (el.paused) {
      if (!el.src) {
        await playTrackInternal(currentTrackRef.current);
      } else {
        await el.play().catch(() => {
          showToast('播放恢复失败，请重试');
        });
      }
    } else {
      el.pause();
    }
  }, [ensureAudioElement, playTrackInternal, showToast, tracks]);

  const pauseKeepSession = useCallback(() => {
    audioRef.current?.pause();
    setIsPlaying(false);
  }, []);

  const endSession = useCallback(() => {
    audioRef.current?.pause();
    if (audioRef.current) {
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    revokeCurrentAudioUrl();
    setIsPlaying(false);
    setIsBuffering(false);
    setHasSession(false);
    setCurrentTrack(null);
    setCurrentTime(0);
    setDuration(0);
    setFullPlayerOpen(false);
    setSleepTimerState('off');
    setSleepRemainingSec(null);
  }, [revokeCurrentAudioUrl]);

  const seekTo = useCallback((seconds: number) => {
    const el = audioRef.current;
    if (!el || !Number.isFinite(seconds)) return;
    const clamped = Math.max(0, Math.min(el.duration || duration || seconds, seconds));
    el.currentTime = clamped;
    setCurrentTime(clamped);
  }, [duration]);

  const cyclePlayMode = useCallback(() => {
    const order: MusicPlayMode[] = ['order', 'shuffle', 'loop-one'];
    const idx = order.indexOf(musicSettingsRef.current.playMode);
    const next = order[(idx + 1) % order.length];
    updateMusicSettings({ playMode: next });
  }, [updateMusicSettings]);

  const playPlaylist = useCallback(
    async (playlistId: string, startIndex = 0) => {
      const pl = playlists.find((p) => p.id === playlistId);
      if (!pl) return;
      const trackMap = new Map<string, MusicTrack>(tracks.map((t) => [t.id, t]));
      const plTracks = pl.trackIds.map((id) => trackMap.get(id)).filter((x): x is MusicTrack => !!x);
      if (plTracks.length === 0) {
        showToast('该歌单暂无可播放曲目');
        return;
      }
      const target = plTracks[Math.min(Math.max(0, startIndex), plTracks.length - 1)];
      await playTrackInternal(target, plTracks);
    },
    [playTrackInternal, playlists, showToast, tracks]
  );

  const addLocalTracks = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      const audioFiles = list.filter((f) => AUDIO_EXT_RE.test(f.name) || f.type.startsWith('audio/'));
      const lrcFiles = list.filter((f) => /\.lrc$/i.test(f.name));

      const lrcByBase = new Map<string, string>();
      for (const lrcFile of lrcFiles) {
        const baseName = lrcFile.name.replace(/\.[^.]+$/, '').trim().toLowerCase();
        try {
          const text = await lrcFile.text();
          lrcByBase.set(baseName, text);
        } catch {
          // ignore
        }
      }

      let added = 0;
      let matchedLrc = 0;
      const now = Date.now();
      const newTracks: MusicTrack[] = [];

      for (const f of audioFiles) {
        if (f.size > MAX_LOCAL_AUDIO_BYTES) {
          showToast(`《${f.name}》超过 30MB 上限，已跳过`);
          continue;
        }
        const baseName = f.name.replace(/\.[^.]+$/, '').trim();
        const lrc = lrcByBase.get(baseName.toLowerCase());
        if (lrc) matchedLrc += 1;

        const parts = baseName.split(/\s*-\s*/);
        const artist = parts.length >= 2 ? parts[0].trim() : '本地音频';
        const title = parts.length >= 2 ? parts.slice(1).join(' - ').trim() : baseName;

        const track: MusicTrack = {
          id: uid('trk'),
          title: title || f.name,
          artist,
          source: 'local',
          audioBlob: f,
          mimeType: f.type || 'audio/mpeg',
          bytes: f.size,
          lyrics: lrc,
          createdAt: now + added,
          updatedAt: now,
        };
        newTracks.push(track);
        added += 1;
      }

      // 若用户只上传了 .lrc 文件且库中已有同名本地曲目，也自动匹配
      if (audioFiles.length === 0 && lrcFiles.length > 0) {
        for (const tr of tracks) {
          const matched = lrcByBase.get(tr.title.toLowerCase()) ||
            lrcByBase.get(`${tr.artist} - ${tr.title}`.toLowerCase());
          if (matched) {
            await dbApi.saveMusicTrack({ ...tr, lyrics: matched, updatedAt: Date.now() });
            matchedLrc += 1;
          }
        }
      }

      if (newTracks.length > 0) {
        try {
          await dbApi.saveMusicTracks(newTracks);
        } catch (err) {
          if (isQuotaError(err)) {
            showToast('本地存储空间不足，无法导入更多音频');
            return { added: 0, matchedLrc: 0 };
          }
          throw err;
        }
      }

      await reloadMusicData();
      return { added, matchedLrc };
    },
    [reloadMusicData, showToast, tracks]
  );

  const updateTrackLrc = useCallback(
    async (trackId: string, lrcText: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target) return;
      const updated = { ...target, lyrics: lrcText, updatedAt: Date.now() };
      await dbApi.saveMusicTrack(updated);
      if (currentTrackRef.current?.id === trackId) {
        setCurrentTrack(updated);
      }
      setTracks((prev) => prev.map((x) => (x.id === trackId ? updated : x)));
      setQueue((prev) => prev.map((x) => (x.id === trackId ? updated : x)));
    },
    [tracks]
  );

  const renameTrack = useCallback(
    async (trackId: string, newTitle: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target || !newTitle.trim()) return;
      const updated = { ...target, title: newTitle.trim(), updatedAt: Date.now() };
      await dbApi.saveMusicTrack(updated);
      if (currentTrackRef.current?.id === trackId) setCurrentTrack(updated);
      setTracks((prev) => prev.map((x) => (x.id === trackId ? updated : x)));
      setQueue((prev) => prev.map((x) => (x.id === trackId ? updated : x)));
    },
    [tracks]
  );

  const deleteTrack = useCallback(
    async (trackId: string) => {
      await dbApi.deleteMusicTrack(trackId);
      setTracks((prev) => prev.filter((t) => t.id !== trackId));
      setQueue((prev) => prev.filter((t) => t.id !== trackId));
      if (currentTrackRef.current?.id === trackId) {
        endSession();
      }
      // 从歌单中移除引用
      for (const pl of playlists) {
        if (pl.trackIds.includes(trackId)) {
          await dbApi.saveMusicPlaylist({
            ...pl,
            trackIds: pl.trackIds.filter((id) => id !== trackId),
            updatedAt: Date.now(),
          });
        }
      }
      await reloadMusicData();
    },
    [endSession, playlists, reloadMusicData]
  );

  const bindRemotePlaylists = useCallback(
    async (previews: RemotePlaylistPreview[], platform: 'netease' | 'qq') => {
      const cookie = getMusicCookie(platform);
      let count = 0;
      for (const pv of previews) {
        const { playlist, tracks: plTracks } = await fetchPlaylistTracksFromRemote(
          musicSettingsRef.current.serviceUrl,
          pv,
          cookie
        );
        if (plTracks.length > 0) {
          await dbApi.saveMusicTracks(plTracks);
        }
        await dbApi.saveMusicPlaylist(playlist);
        count += 1;
      }
      await reloadMusicData();
      return count;
    },
    [reloadMusicData]
  );

  const refreshPlaylist = useCallback(
    async (playlistId: string) => {
      const pl = playlists.find((p) => p.id === playlistId);
      if (!pl || !pl.remoteId || pl.platform === 'local') return;
      const cookie = getMusicCookie(pl.platform);
      const { playlist, tracks: plTracks } = await fetchPlaylistTracksFromRemote(
        musicSettingsRef.current.serviceUrl,
        {
          remoteId: pl.remoteId,
          name: pl.name,
          coverUrl: pl.coverUrl,
          trackCount: pl.trackIds.length,
          platform: pl.platform,
        },
        cookie
      );
      if (plTracks.length > 0) {
        await dbApi.saveMusicTracks(plTracks);
      }
      await dbApi.saveMusicPlaylist(playlist);
      await reloadMusicData();
    },
    [playlists, reloadMusicData]
  );

  const deletePlaylist = useCallback(
    async (playlistId: string) => {
      await dbApi.deleteMusicPlaylist(playlistId);
      await reloadMusicData();
    },
    [reloadMusicData]
  );

  const clearAllMusicData = useCallback(async () => {
    endSession();
    clearMusicCookies();
    await dbApi.clearMusicData();
    setTracks([]);
    setPlaylists([]);
    setQueue([]);
  }, [endSession]);

  return (
    <MusicContext.Provider
      value={{
        tracks,
        playlists,
        queue,
        currentTrack,
        hasSession,
        isPlaying,
        isBuffering,
        currentTime,
        duration,
        playMode: musicSettings.playMode,
        sleepTimer,
        sleepRemainingSec,
        musicSettings,
        localAudioTotalBytes,
        storageWarning,
        fullPlayerOpen,
        setFullPlayerOpen,
        settingsModalOpen,
        setSettingsModalOpen,
        addPlaylistOpen,
        setAddPlaylistOpen,
        updateMusicSettings,
        reloadMusicData,
        playTrack: playTrackInternal,
        playPlaylist,
        togglePlay,
        pauseKeepSession,
        endSession,
        playNext,
        playPrev,
        seekTo,
        cyclePlayMode,
        setSleepTimer,
        addLocalTracks,
        updateTrackLrc,
        renameTrack,
        deleteTrack,
        bindRemotePlaylists,
        refreshPlaylist,
        deletePlaylist,
        clearAllMusicData,
      }}
    >
      {children}
    </MusicContext.Provider>
  );
};

export function useMusic(): MusicContextValue {
  const ctx = useContext(MusicContext);
  if (!ctx) throw new Error('useMusic must be used inside MusicProvider');
  return ctx;
}
