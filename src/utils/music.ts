import { MusicPlayMode, MusicPlaylist, MusicSettings, MusicSourcePlatform, MusicTrack } from '../types/models';
import { uid } from './format';

const MUSIC_SETTINGS_KEY = 'mielle:music_settings';
const MUSIC_COOKIE_KEY = 'mielle:music_cookies';

export const DEFAULT_MUSIC_SETTINGS: MusicSettings = {
  serviceUrl: '',
  cacheAudio: true,
  maxCacheMb: 500,
  playMode: 'order',
  volume: 0.9,
};

export function loadMusicSettings(): MusicSettings {
  try {
    const raw = localStorage.getItem(MUSIC_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_MUSIC_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_MUSIC_SETTINGS,
      ...parsed,
      playMode:
        parsed.playMode === 'loop-one' || parsed.playMode === 'shuffle'
          ? parsed.playMode
          : 'order',
    };
  } catch {
    return { ...DEFAULT_MUSIC_SETTINGS };
  }
}

export function saveMusicSettings(settings: MusicSettings): void {
  try {
    localStorage.setItem(MUSIC_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

function loadMusicCookies(): Partial<Record<MusicSourcePlatform, string>> {
  try {
    const raw = localStorage.getItem(MUSIC_COOKIE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveMusicCookie(platform: MusicSourcePlatform, cookie: string): void {
  try {
    const prev = loadMusicCookies();
    localStorage.setItem(
      MUSIC_COOKIE_KEY,
      JSON.stringify({ ...prev, [platform]: cookie })
    );
  } catch {
    // ignore
  }
}

export function getMusicCookie(platform: MusicSourcePlatform): string {
  return loadMusicCookies()[platform] || '';
}

export function clearMusicCookies(): void {
  try {
    localStorage.removeItem(MUSIC_COOKIE_KEY);
  } catch {
    // ignore
  }
}

export interface LrcLine {
  time: number;
  text: string;
}

export function parseLrcLyrics(lrc?: string): LrcLine[] {
  if (!lrc || !lrc.trim()) return [];
  const rows = lrc.replace(/\r\n/g, '\n').split('\n');
  const result: LrcLine[] = [];
  const timeTagRe = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const row of rows) {
    const tags: number[] = [];
    let match: RegExpExecArray | null;
    timeTagRe.lastIndex = 0;
    while ((match = timeTagRe.exec(row)) !== null) {
      const mins = parseInt(match[1], 10);
      const secs = parseInt(match[2], 10);
      const msRaw = match[3] || '0';
      const ms =
        msRaw.length === 1
          ? parseInt(msRaw, 10) * 100
          : msRaw.length === 2
          ? parseInt(msRaw, 10) * 10
          : parseInt(msRaw.slice(0, 3), 10);
      tags.push(mins * 60 + secs + ms / 1000);
    }
    const text = row.replace(timeTagRe, '').trim();
    if (tags.length > 0 && text) {
      for (const t of tags) {
        result.push({ time: t, text });
      }
    }
  }

  if (result.length === 0) {
    // 纯文本歌词回退：无时间轴则逐行展示
    return rows
      .map((line, i) => ({ time: i * 4, text: line.trim() }))
      .filter((x) => x.text && !/^\[(ti|ar|al|by|offset):/i.test(x.text));
  }

  return result.sort((a, b) => a.time - b.time);
}

export function findActiveLyricIndex(lines: LrcLine[], currentTime: number): number {
  if (lines.length === 0) return -1;
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= currentTime + 0.15) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const MUSIC_PLAY_MODE_LABEL: Record<MusicPlayMode, string> = {
  order: '顺序播放',
  shuffle: '随机播放',
  'loop-one': '单曲循环',
};

function normalizeServiceUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

async function readMusicApiJson(url: string, timeoutMs = 12000): Promise<any> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const text = await res.text();
    if (!text.trim()) {
      throw new Error(`音乐服务返回空内容（HTTP ${res.status}）`);
    }
    if (ct.includes('text/html') || text.trimStart().startsWith('<')) {
      throw new Error('音乐服务返回的是网页而不是接口数据，请检查服务地址是否正确');
    }
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('音乐服务返回的不是有效 JSON 数据');
    }
    if (!res.ok) {
      throw new Error(json?.message || json?.msg || `音乐服务错误（HTTP ${res.status}）`);
    }
    return json;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('音乐服务请求超时');
    }
    throw err instanceof Error ? err : new Error('音乐服务连接失败');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function testMusicServiceConnection(serviceUrl: string): Promise<{ ok: boolean; message: string }> {
  const base = normalizeServiceUrl(serviceUrl);
  if (!base || !/^https?:\/\/.+/i.test(base)) {
    return { ok: false, message: '请输入合法的 http(s) 音乐服务地址' };
  }
  try {
    await readMusicApiJson(`${base}/login/status?timestamp=${Date.now()}`, 8000);
    return { ok: true, message: '✓ 音乐服务连接正常' };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '连接失败' };
  }
}

export async function createMusicQrSession(
  serviceUrl: string,
  platform: 'netease' | 'qq'
): Promise<{ key: string; qrImageUrl: string }> {
  const base = normalizeServiceUrl(serviceUrl);
  if (!base) throw new Error('请先在音乐设置中配置音乐服务地址');

  if (platform === 'qq') {
    // 探测自建服务是否支持 QQ 音乐登录路由
    try {
      const probe = await readMusicApiJson(`${base}/qq/login/qr/key?timestamp=${Date.now()}`, 8000);
      const key = probe?.data?.unikey || probe?.unikey || '';
      if (!key) throw new Error('NO_QQ');
      const qrRes = await readMusicApiJson(
        `${base}/qq/login/qr/create?key=${encodeURIComponent(key)}&qrimg=true&timestamp=${Date.now()}`,
        8000
      );
      const qrImg = qrRes?.data?.qrimg || qrRes?.qrimg || '';
      if (!qrImg) throw new Error('NO_QQ');
      return { key, qrImageUrl: qrImg };
    } catch {
      throw new Error('当前音乐服务不支持 QQ 音乐登录');
    }
  }

  const keyRes = await readMusicApiJson(`${base}/login/qr/key?timestamp=${Date.now()}`, 10000);
  const unikey = keyRes?.data?.unikey;
  if (!unikey) throw new Error('未能获取网易云登录二维码 Key');

  const createRes = await readMusicApiJson(
    `${base}/login/qr/create?key=${encodeURIComponent(unikey)}&qrimg=true&timestamp=${Date.now()}`,
    10000
  );
  const qrimg = createRes?.data?.qrimg;
  if (!qrimg) throw new Error('未能生成二维码图片');
  return { key: unikey, qrImageUrl: qrimg };
}

export async function checkMusicQrStatus(
  serviceUrl: string,
  platform: 'netease' | 'qq',
  key: string
): Promise<{
  code: 800 | 801 | 802 | 803;
  cookie?: string;
  nickname?: string;
}> {
  const base = normalizeServiceUrl(serviceUrl);
  const path =
    platform === 'qq'
      ? `${base}/qq/login/qr/check?key=${encodeURIComponent(key)}&timestamp=${Date.now()}`
      : `${base}/login/qr/check?key=${encodeURIComponent(key)}&timestamp=${Date.now()}`;
  const res = await readMusicApiJson(path, 10000);
  const codeNum = Number(res?.code);
  const code: 800 | 801 | 802 | 803 =
    codeNum === 800 || codeNum === 801 || codeNum === 802 || codeNum === 803 ? codeNum : 801;
  return {
    code,
    cookie: res?.cookie ? String(res.cookie) : undefined,
    nickname: res?.nickname ? String(res.nickname) : undefined,
  };
}

export interface RemotePlaylistPreview {
  remoteId: string;
  name: string;
  coverUrl?: string;
  trackCount: number;
  platform: 'netease' | 'qq';
}

export async function fetchUserRemotePlaylists(
  serviceUrl: string,
  platform: 'netease' | 'qq',
  cookie: string
): Promise<RemotePlaylistPreview[]> {
  const base = normalizeServiceUrl(serviceUrl);
  const ck = encodeURIComponent(cookie);

  if (platform === 'qq') {
    const res = await readMusicApiJson(`${base}/qq/user/playlist?cookie=${ck}&timestamp=${Date.now()}`);
    const list = res?.data?.list || res?.playlist || [];
    return list.map((p: any) => ({
      remoteId: String(p.dissid || p.id),
      name: String(p.dissname || p.name || '未命名歌单'),
      coverUrl: p.picurl || p.coverImgUrl || undefined,
      trackCount: Number(p.song_count || p.trackCount || 0),
      platform: 'qq' as const,
    }));
  }

  const acc = await readMusicApiJson(`${base}/user/account?cookie=${ck}&timestamp=${Date.now()}`);
  const userId = acc?.account?.id || acc?.profile?.userId;
  if (!userId) throw new Error('未能读取网易云账号信息，请重新扫码');

  const plRes = await readMusicApiJson(
    `${base}/user/playlist?uid=${encodeURIComponent(String(userId))}&cookie=${ck}&timestamp=${Date.now()}`
  );
  const list = plRes?.playlist || [];
  return list.map((p: any) => ({
    remoteId: String(p.id),
    name: String(p.name || '未命名歌单'),
    coverUrl: p.coverImgUrl || undefined,
    trackCount: Number(p.trackCount || 0),
    platform: 'netease' as const,
  }));
}

export async function fetchPlaylistTracksFromRemote(
  serviceUrl: string,
  preview: RemotePlaylistPreview,
  cookie: string
): Promise<{ playlist: MusicPlaylist; tracks: MusicTrack[] }> {
  const base = normalizeServiceUrl(serviceUrl);
  const ck = encodeURIComponent(cookie);
  const now = Date.now();

  let rawSongs: any[] = [];
  if (preview.platform === 'qq') {
    const res = await readMusicApiJson(
      `${base}/qq/playlist/detail?id=${encodeURIComponent(preview.remoteId)}&cookie=${ck}&timestamp=${now}`
    );
    rawSongs = res?.data?.songlist || res?.songs || [];
  } else {
    const res = await readMusicApiJson(
      `${base}/playlist/track/all?id=${encodeURIComponent(preview.remoteId)}&limit=300&cookie=${ck}&timestamp=${now}`
    );
    rawSongs = res?.songs || [];
  }

  const tracks: MusicTrack[] = rawSongs.map((s: any) => {
    const remoteId = String(s.id || s.songmid || uid('trk'));
    const artists = Array.isArray(s.ar)
      ? s.ar.map((a: any) => a.name).filter(Boolean).join(' / ')
      : Array.isArray(s.singer)
      ? s.singer.map((a: any) => a.name).filter(Boolean).join(' / ')
      : s.artist || '';
    const coverUrl = s.al?.picUrl || s.album?.picUrl || undefined;
    const durationSec =
      typeof s.dt === 'number'
        ? Math.round(s.dt / 1000)
        : typeof s.interval === 'number'
        ? s.interval
        : undefined;

    return {
      id: `${preview.platform}_${remoteId}`,
      title: String(s.name || s.songname || '未知曲目'),
      artist: artists || '未知歌手',
      album: s.al?.name || s.album?.name || undefined,
      source: preview.platform,
      remoteId,
      coverUrl,
      duration: durationSec,
      createdAt: now,
      updatedAt: now,
    };
  });

  const playlist: MusicPlaylist = {
    id: `pl_${preview.platform}_${preview.remoteId}`,
    name: preview.name,
    platform: preview.platform,
    remoteId: preview.remoteId,
    coverUrl: preview.coverUrl,
    trackIds: tracks.map((t) => t.id),
    createdAt: now,
    updatedAt: now,
  };

  return { playlist, tracks };
}

export async function resolveRemoteSongStreamAndLyric(
  serviceUrl: string,
  track: MusicTrack,
  cookie: string
): Promise<{ streamUrl: string; lyrics?: string }> {
  const base = normalizeServiceUrl(serviceUrl);
  if (!base) throw new Error('未配置音乐服务地址');
  if (!track.remoteId) throw new Error('曲目缺少远端 ID');

  const ck = encodeURIComponent(cookie);
  const id = encodeURIComponent(track.remoteId);

  if (track.source === 'qq') {
    const urlRes = await readMusicApiJson(
      `${base}/qq/song/url?id=${id}&cookie=${ck}&timestamp=${Date.now()}`
    );
    const streamUrl = urlRes?.data?.url || urlRes?.url || '';
    if (!streamUrl) throw new Error('NO_COPYRIGHT');
    let lyrics: string | undefined;
    try {
      const lyr = await readMusicApiJson(`${base}/qq/lyric?id=${id}&cookie=${ck}`);
      lyrics = lyr?.lyric || lyr?.data?.lyric || undefined;
    } catch {
      // ignore lyric fetch error
    }
    return { streamUrl, lyrics };
  }

  const urlRes = await readMusicApiJson(
    `${base}/song/url/v1?id=${id}&level=exhigh&cookie=${ck}&timestamp=${Date.now()}`
  );
  const item = Array.isArray(urlRes?.data) ? urlRes.data[0] : urlRes?.data;
  const streamUrl = item?.url || '';
  const code = Number(item?.code || 200);
  if (!streamUrl || code === 403 || code === -110) {
    throw new Error('NO_COPYRIGHT');
  }

  let lyrics: string | undefined;
  if (!track.lyrics) {
    try {
      const lyrRes = await readMusicApiJson(`${base}/lyric?id=${id}`);
      lyrics = lyrRes?.lrc?.lyric || undefined;
    } catch {
      // ignore lyric error
    }
  }
  return { streamUrl, lyrics };
}
