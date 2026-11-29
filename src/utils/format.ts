import { StatsRangeType } from '../types/models';

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// 统计有效文字数（中文字、日韩字符、英文单词、数字均计入，忽略空白与纯标点噪声或按中文习惯统计非空字符）
export function countWords(text: string): number {
  if (!text) return 0;
  const cleaned = text.replace(/\s+/g, '');
  return cleaned.length;
}

export function formatWordCount(count: number): { value: string; unit: string } {
  if (count >= 10000) {
    return { value: (count / 10000).toFixed(1), unit: '万字' };
  }
  return { value: count.toLocaleString('zh-CN'), unit: '字' };
}

export function formatDurationChinese(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (hours > 0) {
    return `${hours} 小时 ${minutes} 分钟`;
  }
  if (minutes > 0) {
    return `${minutes} 分钟`;
  }
  if (s > 0) {
    return `${s} 秒`;
  }
  return '0 分钟';
}

export function formatTimerMMSS(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(date: Date, delta: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + delta);
  return next;
}

// 获取统计周期的起止日期（含上一对比周期）
export function getPeriodRange(
  type: StatsRangeType,
  offset: number,
  now: Date = new Date()
): {
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
  label: string;
} {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (type === 'day') {
    const target = addDays(base, offset);
    const prev = addDays(target, -1);
    return {
      start: target,
      end: target,
      prevStart: prev,
      prevEnd: prev,
      label: `${target.getMonth() + 1}月${target.getDate()}日`,
    };
  }

  if (type === 'week') {
    // 周一为每周第一天
    const dayOfWeek = base.getDay() === 0 ? 6 : base.getDay() - 1;
    const monday = addDays(base, -dayOfWeek + offset * 7);
    const sunday = addDays(monday, 6);
    const prevMonday = addDays(monday, -7);
    const prevSunday = addDays(sunday, -7);
    return {
      start: monday,
      end: sunday,
      prevStart: prevMonday,
      prevEnd: prevSunday,
      label: `${monday.getMonth() + 1}月${monday.getDate()}日 至 ${sunday.getMonth() + 1}月${sunday.getDate()}日`,
    };
  }

  if (type === 'month') {
    const start = new Date(base.getFullYear(), base.getMonth() + offset, 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    const prevStart = new Date(start.getFullYear(), start.getMonth() - 1, 1);
    const prevEnd = new Date(start.getFullYear(), start.getMonth(), 0);
    return {
      start,
      end,
      prevStart,
      prevEnd,
      label: `${start.getFullYear()}年${start.getMonth() + 1}月`,
    };
  }

  if (type === 'year') {
    const year = base.getFullYear() + offset;
    const start = new Date(year, 0, 1);
    const end = new Date(year, 11, 31);
    const prevStart = new Date(year - 1, 0, 1);
    const prevEnd = new Date(year - 1, 11, 31);
    return {
      start,
      end,
      prevStart,
      prevEnd,
      label: `${year}年`,
    };
  }

  // total
  const start = new Date(2000, 0, 1);
  const end = new Date(2100, 11, 31);
  return {
    start,
    end,
    prevStart: start,
    prevEnd: start,
    label: '全部累计',
  };
}

export function formatDeltaLabel(
  current: number | null,
  prev: number | null,
  isTotal = false
): string {
  if (isTotal) return '—';
  if (current === null || prev === null || prev === 0) return '— 无对比';
  if (prev === current) return '— 持平';
  const pct = Math.round(((current - prev) / prev) * 100);
  if (pct === 0) return '— 持平';
  return pct > 0 ? `↑ +${pct}%` : `↓ ${pct}%`;
}

export function formatRelativeSyncTime(timestamp?: number): string {
  if (!timestamp) return '从未同步';
  const diffMin = Math.floor((Date.now() - timestamp) / 60000);
  if (diffMin < 1) return '刚刚同步';
  if (diffMin < 60) return `${diffMin} 分钟前同步`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前同步`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} 天前同步`;
}
