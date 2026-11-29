export interface LyricLine {
  time: number; // seconds
  text: string;
}

export function parseLrc(lrcText: string): LyricLine[] {
  if (!lrcText.trim()) return [];
  const lines = lrcText.split(/\r?\n/);
  const result: LyricLine[] = [];
  const timeRegex = /\[(\d{1,3}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;

  for (const rawLine of lines) {
    const matches = Array.from(rawLine.matchAll(timeRegex));
    const lyricContent = rawLine.replace(timeRegex, '').trim();
    if (matches.length === 0 || !lyricContent) continue;

    for (const m of matches) {
      const min = Number(m[1]);
      const sec = Number(m[2]);
      const msRaw = m[3] || '0';
      const ms = Number(msRaw.padEnd(3, '0').slice(0, 3)) / 1000;
      result.push({
        time: min * 60 + sec + ms,
        text: lyricContent,
      });
    }
  }

  result.sort((a, b) => a.time - b.time);
  return result;
}

export function findActiveLyricIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1;
  let active = -1;
  for (let i = 0; i < lines.length; i += 1) {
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
