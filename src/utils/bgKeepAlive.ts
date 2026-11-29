import { STORAGE_KEYS } from './storage';

let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;

function createSilentWavDataUrl(): string {
  // 1 秒单声道 8000Hz 8-bit PCM 静音 WAV（数据极小，避免额外网络请求）
  const sampleRate = 8000;
  const numSamples = sampleRate;
  const dataSize = numSamples;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true); // 8-bit
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  for (let i = 0; i < numSamples; i++) {
    view.setUint8(44 + i, 128); // 8-bit unsigned PCM silence = 128
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

/**
 * 必须直接在用户点击生成按钮的同步调用栈内调用，才能通过移动端自动播放限制。
 * 注意：绝不在后台被系统强制暂停时尝试强行重播，也不使用 Wake Lock API。
 */
export function startSilentAudioKeepAlive(): { started: boolean; firstTimeHint: boolean } {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') {
    return { started: false, firstTimeHint: false };
  }

  stopSilentAudioKeepAlive();

  try {
    const url = createSilentWavDataUrl();
    const audio = new Audio(url);
    audio.loop = true;
    audio.volume = 0.001;
    audio.setAttribute('playsinline', 'true');
    activeAudioEl = audio;
    activeAudioUrl = url;

    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        // 浏览器策略拒绝时静默降级
      });
    }

    let firstTimeHint = false;
    try {
      if (!localStorage.getItem(STORAGE_KEYS.BG_AUDIO_HINT_SHOWN)) {
        localStorage.setItem(STORAGE_KEYS.BG_AUDIO_HINT_SHOWN, '1');
        firstTimeHint = true;
      }
    } catch {
      // ignore
    }

    return { started: true, firstTimeHint };
  } catch {
    return { started: false, firstTimeHint: false };
  }
}

export function stopSilentAudioKeepAlive(): void {
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = '';
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // ignore
    }
    activeAudioUrl = null;
  }
}

export interface BgHeartbeatPayload {
  draftId: string;
  ts: number;
}

export function writeBgHeartbeat(draftId: string): void {
  try {
    localStorage.setItem(
      STORAGE_KEYS.BG_HEARTBEAT,
      JSON.stringify({ draftId, ts: Date.now() } satisfies BgHeartbeatPayload)
    );
  } catch {
    // ignore
  }
}

export function readBgHeartbeat(): BgHeartbeatPayload | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.BG_HEARTBEAT);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BgHeartbeatPayload;
    if (!parsed || typeof parsed.ts !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearBgHeartbeat(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.BG_HEARTBEAT);
  } catch {
    // ignore
  }
}

export function isHeartbeatFrozen(draftId: string, maxGapMs = 30000): boolean {
  const hb = readBgHeartbeat();
  if (!hb) return false;
  if (hb.draftId !== draftId) return false;
  return Date.now() - hb.ts > maxGapMs;
}

export function formatDurationMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/**
 * 续写拼接去重：检查原有草稿末尾与新续写开头是否存在 <=30 字的重合，自动去重合并。
 */
export function stitchResumedContent(existingPrefix: string, appendedDelta: string): string {
  if (!existingPrefix) return appendedDelta;
  if (!appendedDelta) return existingPrefix;
  const maxCheck = Math.min(30, existingPrefix.length, appendedDelta.length);
  for (let len = maxCheck; len >= 2; len--) {
    const tail = existingPrefix.slice(-len);
    if (appendedDelta.startsWith(tail)) {
      return existingPrefix + appendedDelta.slice(len);
    }
  }
  return existingPrefix + appendedDelta;
}
