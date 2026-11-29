import {
  AppSettings,
  Book,
  BookProgress,
  Chapter,
  DailyBookBreakdown,
  DailyStatRecord,
  ReadingNote,
  ReadingSession,
  ReadingSpeedInfo,
  StatsRangeType,
} from '../types/models';
import { addDays, countWords, toDateKey } from './format';

export function getSessionSeconds(s: ReadingSession): number {
  return Math.max(0, Math.round(s.seconds ?? s.durationSeconds ?? 0));
}

export function getSessionWords(s: ReadingSession): number {
  return Math.max(0, Math.round(s.wordsDelta ?? s.wordsRead ?? 0));
}

export function getSessionStartedAt(s: ReadingSession): number {
  return s.startAt ?? s.startedAt ?? Date.now();
}

export interface BookWordIndex {
  totalWords: number;
  chapterStarts: Map<string, number>;
  chapterTotals: Map<string, number>;
}

export function computeBookWordIndex(bookChapters: Chapter[]): BookWordIndex {
  const sorted = [...bookChapters].sort((a, b) => a.order - b.order);
  const chapterStarts = new Map<string, number>();
  const chapterTotals = new Map<string, number>();
  let cursor = 0;

  for (const ch of sorted) {
    const wc = ch.wordCount > 0 ? ch.wordCount : countWords(ch.content || '');
    chapterStarts.set(ch.id, cursor);
    chapterTotals.set(ch.id, wc);
    cursor += wc;
  }

  return {
    totalWords: cursor,
    chapterStarts,
    chapterTotals,
  };
}

export function getEffectiveBookProgress(
  book: Book,
  chapters: Chapter[],
  bookProgresses: BookProgress[]
): {
  percent: number;
  ratio: number;
  totalSeconds: number;
  totalWords: number;
  wordsReadMax: number;
  currentOffset: number;
  currentChapterId?: string;
  currentPage?: number;
  finishedAt?: number;
} {
  const bp = bookProgresses.find((p) => p.bookId === book.id);
  const bookChaps = chapters.filter((c) => c.bookId === book.id);
  const computedTotalWords = bookChaps.reduce(
    (sum, c) => sum + (c.wordCount > 0 ? c.wordCount : countWords(c.content || '')),
    0
  );

  if (bp) {
    const totalWords = computedTotalWords > 0 ? computedTotalWords : bp.totalWords || 0;
    const clampedWordsMax =
      totalWords > 0 ? Math.min(totalWords, Math.max(0, bp.wordsReadMax || 0)) : 0;
    const rawPct =
      totalWords > 0
        ? Number(((clampedWordsMax / totalWords) * 100).toFixed(1))
        : Math.min(100, Math.max(0, Number((bp.percent || 0).toFixed(1))));
    const ratio = Math.min(1, Math.max(0, rawPct / 100));
    return {
      percent: rawPct,
      ratio,
      totalSeconds: Math.max(0, bp.totalSeconds || book.totalReadSeconds || 0),
      totalWords,
      wordsReadMax: clampedWordsMax,
      currentOffset: Math.min(totalWords || Infinity, Math.max(0, bp.currentOffset || 0)),
      currentChapterId: bp.currentChapterId || book.currentChapterId,
      currentPage: bp.currentPage || book.currentPage,
      finishedAt: bp.finishedAt || book.finishedAt,
    };
  }

  const ratio = Math.min(1, Math.max(0, book.currentProgressRatio || 0));
  const percent = Number((ratio * 100).toFixed(1));
  const wordsReadMax = Math.round(computedTotalWords * ratio);
  return {
    percent,
    ratio,
    totalSeconds: Math.max(0, book.totalReadSeconds || 0),
    totalWords: computedTotalWords,
    wordsReadMax,
    currentOffset: wordsReadMax,
    currentChapterId: book.currentChapterId,
    currentPage: book.currentPage,
    finishedAt: book.finishedAt,
  };
}

/**
 * 计算用户真实阅读速度（字/分钟）：
 * 1. 手动模式优先使用 settings.readingSpeedWpm；
 * 2. 自动模式筛选 duration >= 15s 且 words > 0、单次速度在 30~3000 字/分之间的有效记录；
 * 3. 近 30 天样本 >= 600s 且 >= 3000 字，返回 30 天加权平均；
 * 4. 否则回退到历史全量样本（需同样 >= 600s 且 >= 3000 字）；
 * 5. 仍不足时返回 value: null，effectiveWpm 兜底 400 并标记 isEstimated: true。
 */
export function computeReadingSpeed(
  sessions: ReadingSession[],
  settings: Pick<AppSettings, 'readingSpeedWpm' | 'readingSpeedSource'>,
  now: number = Date.now()
): ReadingSpeedInfo {
  const thirtyDaysAgo = now - 30 * 86400_000;
  let sec30 = 0;
  let words30 = 0;
  let secAll = 0;
  let wordsAll = 0;

  for (const s of sessions) {
    const sec = getSessionSeconds(s);
    const words = getSessionWords(s);
    if (sec < 15 || words <= 0) continue;
    const wpm = words / (sec / 60);
    if (!Number.isFinite(wpm) || wpm < 30 || wpm > 3000) continue;

    secAll += sec;
    wordsAll += words;
    if (getSessionStartedAt(s) >= thirtyDaysAgo) {
      sec30 += sec;
      words30 += words;
    }
  }

  const sample30Ok = sec30 >= 600 && words30 >= 3000;
  const sampleAllOk = secAll >= 600 && wordsAll >= 3000;
  const refSec = sample30Ok ? sec30 : secAll;
  const refWords = sample30Ok ? words30 : wordsAll;

  if (settings.readingSpeedSource === 'manual') {
    const manualWpm = Math.min(3000, Math.max(30, Math.round(settings.readingSpeedWpm || 400)));
    return {
      value: manualWpm,
      effectiveWpm: manualWpm,
      isEstimated: false,
      source: 'manual',
      sampleHours: Number((refSec / 3600).toFixed(1)),
      sampleSeconds: refSec,
      sampleWords: refWords,
    };
  }

  if (sample30Ok) {
    const val = Math.round(words30 / (sec30 / 60));
    return {
      value: val,
      effectiveWpm: val,
      isEstimated: false,
      source: '30d',
      sampleHours: Number((sec30 / 3600).toFixed(1)),
      sampleSeconds: sec30,
      sampleWords: words30,
    };
  }

  if (sampleAllOk) {
    const val = Math.round(wordsAll / (secAll / 60));
    return {
      value: val,
      effectiveWpm: val,
      isEstimated: false,
      source: 'history',
      sampleHours: Number((secAll / 3600).toFixed(1)),
      sampleSeconds: secAll,
      sampleWords: wordsAll,
    };
  }

  return {
    value: null,
    effectiveWpm: 400,
    isEstimated: true,
    source: 'insufficient',
    sampleHours: Number((refSec / 3600).toFixed(1)),
    sampleSeconds: refSec,
    sampleWords: refWords,
  };
}

export function formatRemainingDuration(
  remainingWords: number,
  totalWords: number,
  speedInfo: ReadingSpeedInfo
): string {
  if (totalWords <= 0) return '尚无正文';
  if (remainingWords <= 0) return '已读完';
  const secs = Math.round((remainingWords / Math.max(30, speedInfo.effectiveWpm)) * 60);
  const estSuffix = speedInfo.isEstimated ? '（估算）' : '';
  if (secs < 60) return `剩余不足 1 分钟${estSuffix}`;
  const hours = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (hours > 0) {
    return `剩余 ${hours} 小时 ${mins} 分钟${estSuffix}`;
  }
  return `剩余 ${Math.max(1, Math.round(secs / 60))} 分钟${estSuffix}`;
}

export interface DaySummaryRecord {
  date: string;
  seconds: number;
  words: number;
  books: DailyBookBreakdown[];
}

/**
 * 合并 sessions 与 dailyStats（以单次 session 为准，若某天无 session 明细则回退到 dailyStats 快照）
 */
export function buildMergedDailyMap(
  sessions: ReadingSession[],
  dailyStats: DailyStatRecord[],
  filterBookId: string = 'all'
): Map<string, DaySummaryRecord> {
  const sessionDateMap = new Map<string, Map<string, { seconds: number; words: number }>>();

  for (const s of sessions) {
    if (filterBookId !== 'all' && s.bookId !== filterBookId) continue;
    const sec = getSessionSeconds(s);
    const words = getSessionWords(s);
    if (sec <= 0 && words <= 0) continue;

    let bookMap = sessionDateMap.get(s.date);
    if (!bookMap) {
      bookMap = new Map();
      sessionDateMap.set(s.date, bookMap);
    }
    const prev = bookMap.get(s.bookId) || { seconds: 0, words: 0 };
    bookMap.set(s.bookId, {
      seconds: prev.seconds + sec,
      words: prev.words + words,
    });
  }

  const merged = new Map<string, DaySummaryRecord>();
  for (const [date, bookMap] of sessionDateMap.entries()) {
    const books: DailyBookBreakdown[] = [];
    let seconds = 0;
    let words = 0;
    for (const [bookId, stat] of bookMap.entries()) {
      books.push({ bookId, seconds: stat.seconds, words: stat.words });
      seconds += stat.seconds;
      words += stat.words;
    }
    merged.set(date, { date, seconds, words, books });
  }

  for (const ds of dailyStats) {
    if (!ds || !ds.date || merged.has(ds.date)) continue;
    const books = (ds.books || []).filter((b) =>
      filterBookId === 'all' ? true : b.bookId === filterBookId
    );
    const seconds = books.reduce((acc, b) => acc + (b.seconds || 0), 0);
    const words = books.reduce((acc, b) => acc + (b.words || 0), 0);
    if (seconds > 0 || words > 0) {
      merged.set(ds.date, { date: ds.date, seconds, words, books });
    }
  }

  return merged;
}

export interface WindowReadingMetrics {
  totalSeconds: number;
  totalMinutes: number;
  activeDays: number;
  calendarDays: number;
  avgDayMinutes: number;
  maxDaySeconds: number;
  maxDayMinutes: number;
  maxDayDate: string | null;
  booksReadCount: number;
  finishedCount: number;
  readingCount: number;
  notesCount: number;
  totalWords: number;
  speedWpm: number | null;
}

export function computeWindowReadingMetrics(params: {
  start: Date;
  end: Date;
  rangeType: StatsRangeType;
  mergedDailyMap: Map<string, DaySummaryRecord>;
  books: Book[];
  bookProgresses: BookProgress[];
  notes: ReadingNote[];
  filterBookId: string;
  avgMode: 'active' | 'calendar';
}): WindowReadingMetrics {
  const {
    start,
    end,
    rangeType,
    mergedDailyMap,
    books,
    bookProgresses,
    notes,
    filterBookId,
    avgMode,
  } = params;

  const startKey = toDateKey(start);
  const endKey = toDateKey(end);
  const today = new Date();
  const todayEndMs = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999).getTime();

  let totalSeconds = 0;
  let totalWords = 0;
  let activeDays = 0;
  let maxDaySeconds = 0;
  let maxDayDate: string | null = null;
  const bookSet = new Set<string>();
  let firstActiveDateKey: string | null = null;

  for (const [date, day] of mergedDailyMap.entries()) {
    if (date < startKey || date > endKey) continue;
    if (day.seconds <= 0 && day.words <= 0) continue;

    totalSeconds += day.seconds;
    totalWords += day.words;
    if (day.seconds > 0) {
      activeDays += 1;
      if (day.seconds > maxDaySeconds) {
        maxDaySeconds = day.seconds;
        maxDayDate = date;
      }
      if (!firstActiveDateKey || date < firstActiveDateKey) {
        firstActiveDateKey = date;
      }
    }
    for (const bk of day.books) {
      if (bk.seconds > 0 || bk.words > 0) {
        bookSet.add(bk.bookId);
      }
    }
  }

  let calendarDays = 1;
  if (rangeType === 'total') {
    if (firstActiveDateKey) {
      const [fy, fm, fd] = firstActiveDateKey.split('-').map(Number);
      const firstMs = new Date(fy, (fm || 1) - 1, fd || 1).getTime();
      const todayStartMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
      calendarDays = Math.max(1, Math.floor((todayStartMs - firstMs) / 86400_000) + 1);
    } else {
      calendarDays = 1;
    }
  } else {
    const startMs = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
    const rawEndMs = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();
    const clampedEndMs = Math.min(rawEndMs, todayEndMs);
    if (clampedEndMs >= startMs) {
      calendarDays = Math.max(1, Math.floor((clampedEndMs - startMs) / 86400_000) + 1);
    } else {
      calendarDays = Math.max(1, Math.floor((rawEndMs - startMs) / 86400_000) + 1);
    }
  }

  const avgDayMinutes =
    avgMode === 'calendar'
      ? Math.round(totalSeconds / 60 / Math.max(1, calendarDays))
      : activeDays > 0
      ? Math.round(totalSeconds / 60 / activeDays)
      : 0;

  const startMs = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, 0, 0, 0).getTime();
  const endMs = new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999).getTime();

  const scopedNotes = filterBookId === 'all' ? notes : notes.filter((n) => n.bookId === filterBookId);
  const notesCount = scopedNotes.filter((n) => n.createdAt >= startMs && n.createdAt <= endMs).length;

  const scopedBooks = filterBookId === 'all' ? books : books.filter((b) => b.id === filterBookId);
  const finishedCount = scopedBooks.filter((b) => {
    if (b.status !== 'finished') return false;
    if (rangeType === 'total') return true;
    const bp = bookProgresses.find((p) => p.bookId === b.id);
    const finAt = bp?.finishedAt || b.finishedAt || b.updatedAt;
    return finAt >= startMs && finAt <= endMs;
  }).length;

  const readingCount = scopedBooks.filter((b) => b.status === 'reading').length;

  const speedWpm =
    totalSeconds >= 60 && totalWords > 0 ? Math.round(totalWords / (totalSeconds / 60)) : null;

  return {
    totalSeconds,
    totalMinutes: Math.round(totalSeconds / 60),
    activeDays,
    calendarDays,
    avgDayMinutes,
    maxDaySeconds,
    maxDayMinutes: Math.round(maxDaySeconds / 60),
    maxDayDate,
    booksReadCount: bookSet.size,
    finishedCount,
    readingCount,
    notesCount,
    totalWords,
    speedWpm,
  };
}

export interface TrendBucketPoint {
  label: string;
  fullLabel: string;
  minutes: number;
  seconds: number;
  words: number;
  kind: 'hour' | 'day' | 'month';
  dateKey?: string;
  hour?: number;
  monthPrefix?: string;
}

export function computeTrendBuckets(params: {
  rangeType: StatsRangeType;
  start: Date;
  end: Date;
  sessions: ReadingSession[];
  mergedDailyMap: Map<string, DaySummaryRecord>;
  filterBookId: string;
}): TrendBucketPoint[] {
  const { rangeType, start, end, sessions, mergedDailyMap, filterBookId } = params;
  const startKey = toDateKey(start);
  const endKey = toDateKey(end);

  if (rangeType === 'day') {
    const buckets: TrendBucketPoint[] = Array.from({ length: 24 }, (_, h) => ({
      label: h % 4 === 0 ? `${h}时` : '',
      fullLabel: `${startKey} ${String(h).padStart(2, '0')}:00`,
      minutes: 0,
      seconds: 0,
      words: 0,
      kind: 'hour',
      dateKey: startKey,
      hour: h,
    }));

    const scopedDaySessions = sessions.filter(
      (s) => s.date === startKey && (filterBookId === 'all' || s.bookId === filterBookId)
    );

    if (scopedDaySessions.length > 0) {
      for (const s of scopedDaySessions) {
        const sec = getSessionSeconds(s);
        const words = getSessionWords(s);
        const hr = Math.min(23, Math.max(0, new Date(getSessionStartedAt(s)).getHours()));
        buckets[hr].seconds += sec;
        buckets[hr].words += words;
      }
      for (const b of buckets) {
        b.minutes = Math.round(b.seconds / 60);
      }
    } else {
      // 无 session 小时明细时，若 dailyStats 有记录则不虚构小时分布，保持空或提示查看当日明细
      const dayRec = mergedDailyMap.get(startKey);
      if (dayRec && dayRec.seconds > 0) {
        buckets[12].seconds = dayRec.seconds;
        buckets[12].minutes = Math.round(dayRec.seconds / 60);
        buckets[12].words = dayRec.words;
      }
    }
    return buckets;
  }

  if (rangeType === 'year' || rangeType === 'total') {
    const year = rangeType === 'year' ? start.getFullYear() : new Date().getFullYear();
    const months: TrendBucketPoint[] = Array.from({ length: 12 }, (_, m) => {
      const prefix = `${year}-${String(m + 1).padStart(2, '0')}`;
      return {
        label: `${m + 1}月`,
        fullLabel: `${year}年${m + 1}月`,
        minutes: 0,
        seconds: 0,
        words: 0,
        kind: 'month',
        monthPrefix: prefix,
      };
    });

    for (const [date, day] of mergedDailyMap.entries()) {
      if (!date.startsWith(`${year}-`)) continue;
      const monthIdx = Math.max(0, Math.min(11, parseInt(date.slice(5, 7), 10) - 1));
      months[monthIdx].seconds += day.seconds;
      months[monthIdx].words += day.words;
    }
    for (const m of months) {
      m.minutes = Math.round(m.seconds / 60);
    }
    return months;
  }

  // week / month
  const days: TrendBucketPoint[] = [];
  let cursor = new Date(start);
  let guard = 0;
  while (toDateKey(cursor) <= endKey && guard < 35) {
    const k = toDateKey(cursor);
    const day = mergedDailyMap.get(k);
    const sec = day?.seconds || 0;
    const words = day?.words || 0;
    days.push({
      label:
        rangeType === 'week'
          ? `${cursor.getMonth() + 1}/${cursor.getDate()}`
          : `${cursor.getDate()}`,
      fullLabel: k,
      minutes: Math.round(sec / 60),
      seconds: sec,
      words,
      kind: 'day',
      dateKey: k,
    });
    cursor = addDays(cursor, 1);
    guard++;
  }
  return days;
}

export interface HeatmapResult {
  months: { month: number; cells: { date: string; sec: number; words: number; level: number }[] }[];
  thresholds: [number, number, number]; // 分钟分段阈值 [P25, P50, P75]
}

export function computeQuantileHeatmap(
  mergedDailyMap: Map<string, DaySummaryRecord>,
  year: number
): HeatmapResult {
  const nonZeroMins: number[] = [];
  for (const [date, day] of mergedDailyMap.entries()) {
    if (date.startsWith(`${year}-`) && day.seconds > 0) {
      nonZeroMins.push(day.seconds / 60);
    }
  }
  nonZeroMins.sort((a, b) => a - b);

  let t1 = 10;
  let t2 = 30;
  let t3 = 60;

  if (nonZeroMins.length >= 4) {
    const pick = (q: number) =>
      Math.max(1, Math.round(nonZeroMins[Math.min(nonZeroMins.length - 1, Math.floor(nonZeroMins.length * q))]));
    t1 = pick(0.25);
    t2 = Math.max(t1 + 1, pick(0.5));
    t3 = Math.max(t2 + 1, pick(0.75));
  }

  const months = Array.from({ length: 12 }, (_, m) => {
    const daysInMonth = new Date(year, m + 1, 0).getDate();
    const cells = Array.from({ length: daysInMonth }, (_, dIdx) => {
      const date = `${year}-${String(m + 1).padStart(2, '0')}-${String(dIdx + 1).padStart(2, '0')}`;
      const day = mergedDailyMap.get(date);
      const sec = day?.seconds || 0;
      const words = day?.words || 0;
      let level = 0;
      if (sec > 0) {
        const mins = sec / 60;
        if (mins <= t1) level = 1;
        else if (mins <= t2) level = 2;
        else if (mins <= t3) level = 3;
        else level = 4;
      }
      return { date, sec, words, level };
    });
    return { month: m + 1, cells };
  });

  return { months, thresholds: [t1, t2, t3] };
}

export interface BookBreakdownItem {
  bookId: string;
  title: string;
  seconds: number;
  words: number;
}

export function getBreakdownForSelection(params: {
  selection:
    | { kind: 'day'; dateKey: string; title: string }
    | { kind: 'hour'; dateKey: string; hour: number; title: string }
    | { kind: 'month'; monthPrefix: string; title: string };
  sessions: ReadingSession[];
  mergedDailyMap: Map<string, DaySummaryRecord>;
  books: Book[];
  filterBookId: string;
}): BookBreakdownItem[] {
  const { selection, sessions, mergedDailyMap, books, filterBookId } = params;
  const bookMap = new Map<string, { seconds: number; words: number }>();

  const add = (bookId: string, sec: number, words: number) => {
    if (filterBookId !== 'all' && bookId !== filterBookId) return;
    if (sec <= 0 && words <= 0) return;
    const prev = bookMap.get(bookId) || { seconds: 0, words: 0 };
    bookMap.set(bookId, { seconds: prev.seconds + sec, words: prev.words + words });
  };

  if (selection.kind === 'hour') {
    const daySessions = sessions.filter(
      (s) =>
        s.date === selection.dateKey &&
        new Date(getSessionStartedAt(s)).getHours() === selection.hour
    );
    for (const s of daySessions) {
      add(s.bookId, getSessionSeconds(s), getSessionWords(s));
    }
  } else if (selection.kind === 'day') {
    const day = mergedDailyMap.get(selection.dateKey);
    if (day) {
      for (const b of day.books) {
        add(b.bookId, b.seconds, b.words);
      }
    }
  } else {
    for (const [date, day] of mergedDailyMap.entries()) {
      if (!date.startsWith(selection.monthPrefix)) continue;
      for (const b of day.books) {
        add(b.bookId, b.seconds, b.words);
      }
    }
  }

  return Array.from(bookMap.entries())
    .map(([bookId, stat]) => ({
      bookId,
      title: books.find((b) => b.id === bookId)?.title || '已删书籍',
      seconds: stat.seconds,
      words: stat.words,
    }))
    .sort((a, b) => b.seconds - a.seconds);
}
