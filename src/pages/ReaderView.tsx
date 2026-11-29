import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Copy,
  FileEdit,
  Highlighter,
  List,
  MessageCircle,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  StickyNote,
} from 'lucide-react';
import { ContinueGenerateSheet } from '../components/modals/ContinueGenerateSheet';
import { ReaderSettingsSheet, ReaderSheetTab } from '../components/reader/ReaderSettingsSheet';
import { SegCommentSheet } from '../components/reader/SegCommentSheet';
import { SegCommentsSettingsView } from '../components/reader/SegCommentsSettingsView';
import { BlobImage } from '../components/ui/BlobImage';
import { BottomSheet, ConfirmDialog } from '../components/ui/CommonUI';
import { ThreeDotsIcon } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { useMusic } from '../context/MusicContext';
import {
  generateChapterSegComments,
  regenerateParagraphSegComments,
} from '../services/segCommentGenerator';
import { Book, Chapter, ChapterSegComments, ReaderHighlight, SegCommentSettings, SegCommentThread } from '../types/models';
import { formatChapterDisplayTitle } from '../utils/chapter';
import { countWords, uid } from '../utils/format';
import { useImageUrl } from '../utils/imageUrlCache';
import { computeBookWordIndex } from '../utils/readingStats';
import {
  hashChapterContent,
  splitChapterParagraphs,
} from '../utils/segComments';
import {
  buildNotebookBackgroundStyle,
  getAutoBorderColor,
  getAutoMutedColor,
  getAutoNotebookLineColor,
  getAutoTextColor,
  hexToRgba,
  isDarkBackground,
  loadReaderExtendedSettings,
  ReaderExtendedSettings,
  saveReaderExtendedSettings,
} from '../utils/readerSettings';
import { detectFontWeightSupport } from '../utils/readerFonts';
import {
  acquireOrRenewReaderLock,
  loadSegCommentSettings,
  releaseReaderLock,
  saveSegCommentSettings,
} from '../utils/storage';
import { preloadImage } from '../utils/theme';

interface ReaderViewProps {
  book: Book;
  initialChapterId?: string;
  onExit: () => void;
  onOpenBookDetail?: (book: Book) => void;
  onOpenChapterEditor: (book: Book, chapter: Chapter) => void;
  onOpenApiConfig?: () => void;
}

interface ReaderPageParaItem {
  text: string;
  paraIndex: number; // 1-based index in canonical chapter paragraphs
  isEnd: boolean;
}

interface ReaderPage {
  chapterId: string;
  chapterOrder: number;
  chapterIndex: number;
  chapterTitle: string;
  isFirstPageOfChapter: boolean;
  paragraphs: string[];
  paraItems: ReaderPageParaItem[];
  wordCount: number;
  chapterStartWordOffset: number;
  chapterEndWordOffset: number;
}

const WIDTH_MAX_EM: Record<'narrow' | 'standard' | 'wide', string> = {
  narrow: '28em',
  standard: '33em',
  wide: '39em',
};

const READER_ISOLATED_VARS: React.CSSProperties = {
  ['--bg' as string]: '#FFFFFF',
  ['--surface' as string]: '#FFFFFF',
  ['--surface-2' as string]: '#F2F2F3',
  ['--surface-hover' as string]: '#FAFAFB',
  ['--border' as string]: '#EFEFF1',
  ['--border-deep' as string]: '#E8E8EA',
  ['--divider' as string]: '#F0F0F1',
  ['--text-1' as string]: '#111113',
  ['--text-2' as string]: '#2A2A2E',
  ['--text-3' as string]: '#8A8A92',
  ['--text-4' as string]: '#9C9CA3',
  ['--ink' as string]: '#111113',
  ['--on-ink' as string]: '#FFFFFF',
};

// 半黑半白主题圆形图标（严格灰阶）
const HalfCircleThemeIcon: React.FC<{ className?: string }> = ({ className = 'w-[22px] h-[22px]' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
    <path d="M12 3a9 9 0 0 1 0 18V3z" fill="currentColor" />
  </svg>
);

// 精确分页计算（第一章起直接呈现章节标题 + 正文）
function paginateChapters(
  bookChapters: Chapter[],
  viewportW: number,
  viewportH: number,
  effectiveFontSizePx: number,
  lineHeight: number,
  paddingPx: number,
  paragraphGapEm: number,
  contentWidth: 'narrow' | 'standard' | 'wide'
): ReaderPage[] {
  if (bookChapters.length === 0) return [];

  const emFactor = contentWidth === 'narrow' ? 28 : contentWidth === 'wide' ? 39 : 33;
  const effectiveWidth = Math.max(180, Math.min(viewportW - paddingPx * 2, emFactor * effectiveFontSizePx));
  const charsPerLine = Math.max(10, Math.floor(effectiveWidth / effectiveFontSizePx));
  const usableHeight = Math.max(240, viewportH - 120);
  const linePx = effectiveFontSizePx * lineHeight;
  const maxLinesPerPage = Math.max(6, Math.floor(usableHeight / linePx));
  const paraGapLinesFactor = Math.max(0.2, (paragraphGapEm * effectiveFontSizePx) / linePx);

  const pages: ReaderPage[] = [];

  bookChapters.forEach((chap, cIdx) => {
    const chapWordTotal = chap.wordCount > 0 ? chap.wordCount : countWords(chap.content || '');
    const chapStartIdx = pages.length;
    const rawParas = splitChapterParagraphs(chap.content || '');

    const paras =
      rawParas.length > 0
        ? rawParas
        : ['（本章暂无正文，可前往章节管理编辑或使用 AI 生成）'];

    // 章节首行标题区占用约 4.5 行高度
    let currentItems: ReaderPageParaItem[] = [];
    let currentLines = 4.5;
    let isFirst = true;
    let chapCursor = 0;

    const pushPage = (pageItems: ReaderPageParaItem[]) => {
      const pageParas = pageItems.map((it) => it.text);
      const wc = rawParas.length > 0 ? countWords(pageParas.join('')) : 0;
      const startOff = Math.min(chapWordTotal, chapCursor);
      const endOff = Math.min(chapWordTotal, chapCursor + wc);
      chapCursor = endOff;
      pages.push({
        chapterId: chap.id,
        chapterOrder: chap.order,
        chapterIndex: cIdx,
        chapterTitle: formatChapterDisplayTitle(chap.order, chap.title),
        isFirstPageOfChapter: isFirst,
        paragraphs: pageParas,
        paraItems: pageItems,
        wordCount: wc,
        chapterStartWordOffset: startOff,
        chapterEndWordOffset: endOff,
      });
      isFirst = false;
    };

    paras.forEach((para, pIdx) => {
      const paraIndex = rawParas.length > 0 ? pIdx + 1 : 0;
      let remaining = para;
      while (remaining.length > 0) {
        const gap = currentItems.length > 0 ? paraGapLinesFactor : 0;
        const availLines = Math.floor(maxLinesPerPage - currentLines - gap);
        if (availLines <= 0) {
          pushPage(currentItems);
          currentItems = [];
          currentLines = 0;
          continue;
        }
        const maxCharsNow = availLines * charsPerLine;
        if (remaining.length <= maxCharsNow) {
          const linesUsed = Math.max(1, Math.ceil(remaining.length / charsPerLine));
          currentItems.push({ text: remaining, paraIndex, isEnd: paraIndex > 0 });
          currentLines += linesUsed + gap;
          remaining = '';
        } else {
          const slice = remaining.slice(0, maxCharsNow);
          currentItems.push({ text: slice, paraIndex, isEnd: false });
          pushPage(currentItems);
          currentItems = [];
          currentLines = 0;
          remaining = remaining.slice(maxCharsNow);
        }
      }
    });

    if (currentItems.length > 0 || isFirst) {
      pushPage(currentItems);
    }

    if (pages.length - 1 >= chapStartIdx) {
      pages[pages.length - 1].chapterEndWordOffset = chapWordTotal;
    }
  });

  return pages;
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  book,
  initialChapterId,
  onExit,
  onOpenBookDetail,
  onOpenChapterEditor,
  onOpenApiConfig,
}) => {
  const {
    chapters,
    characters,
    worldBooks,
    bookmarks,
    segComments,
    highlights,
    drafts,
    readerFonts,
    bookProgresses,
    activeApiProfile,
    proxyPrefix,
    hasAnyAi,
    settings,
    updateSettings,
    recordReadingProgress,
    saveBookmark,
    deleteBookmark,
    saveSegComments,
    deleteChapterSegComments,
    saveHighlight,
    saveNote,
    saveReaderFont,
    deleteReaderFont,
    deleteDraft,
    addUsageRecord,
    showToast,
  } = useApp();

  const {
    hasSession: hasMusicSession,
    currentTrack: musicTrack,
    isPlaying: musicPlaying,
    fullPlayerOpen,
    togglePlay: toggleMusicPlay,
    setFullPlayerOpen,
  } = useMusic();

  const [ext, setExt] = useState<ReaderExtendedSettings>(() =>
    loadReaderExtendedSettings(settings)
  );
  const [segSettings, setSegSettings] = useState<SegCommentSettings>(() =>
    loadSegCommentSettings()
  );

  const handleUpdateSegSettings = useCallback((patch: Partial<SegCommentSettings>) => {
    setSegSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSegCommentSettings(next);
      return next;
    });
  }, []);

  const handleUpdateExt = useCallback((patch: Partial<ReaderExtendedSettings>) => {
    setExt((prev) => {
      const next = { ...prev, ...patch };
      saveReaderExtendedSettings(next);
      return next;
    });
  }, []);

  // 跟随系统深色模式监听
  const [systemPrefersDark, setSystemPrefersDark] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const bookChapters = useMemo(
    () => chapters.filter((c) => c.bookId === book.id).sort((a, b) => a.order - b.order),
    [chapters, book.id]
  );
  const bookWordIndex = useMemo(() => computeBookWordIndex(bookChapters), [bookChapters]);
  const bookProgress = useMemo(
    () => bookProgresses.find((p) => p.bookId === book.id),
    [bookProgresses, book.id]
  );
  const bookBookmarks = useMemo(
    () => bookmarks.filter((b) => b.bookId === book.id),
    [bookmarks, book.id]
  );
  const bookHighlights = useMemo(
    () => highlights.filter((h) => h.bookId === book.id),
    [highlights, book.id]
  );

  const [vp, setVp] = useState({
    w: typeof window !== 'undefined' ? window.innerWidth : 390,
    h: typeof window !== 'undefined' ? window.innerHeight : 844,
  });
  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const activeCustomFont = useMemo(
    () => readerFonts.find((f) => f.id === ext.customFontId || f.id === ext.fontFamily),
    [readerFonts, ext.customFontId, ext.fontFamily]
  );

  const effectiveFontSizePx = useMemo(() => {
    const scale = activeCustomFont ? activeCustomFont.scale ?? ext.fontScale ?? 1 : 1;
    return Number((ext.fontSize * scale).toFixed(1));
  }, [ext.fontSize, ext.fontScale, activeCustomFont]);

  const resolvedFontFamilyCss = useMemo(() => {
    if (ext.fontFamily === 'song') {
      return '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif';
    }
    if (ext.fontFamily === 'hei') {
      return '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    }
    if (ext.fontFamily === 'system') {
      return 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    }
    if (activeCustomFont) {
      return `"${activeCustomFont.familyName}", system-ui, -apple-system, sans-serif`;
    }
    return 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  }, [ext.fontFamily, activeCustomFont]);

  const resolvedFontWeight = useMemo(() => {
    const sup = detectFontWeightSupport(ext.fontFamily, activeCustomFont);
    if (ext.weight === 700 && !sup.w700) return sup.w500 ? 500 : 400;
    if (ext.weight === 500 && !sup.w500) return 400;
    return ext.weight;
  }, [ext.fontFamily, ext.weight, activeCustomFont]);

  const pages = useMemo(
    () =>
      paginateChapters(
        bookChapters,
        vp.w,
        vp.h,
        effectiveFontSizePx,
        ext.lineHeight,
        ext.padding,
        ext.paragraphGap,
        ext.contentWidth
      ),
    [
      bookChapters,
      vp.w,
      vp.h,
      effectiveFontSizePx,
      ext.lineHeight,
      ext.padding,
      ext.paragraphGap,
      ext.contentWidth,
    ]
  );

  const getPageBookOffset = useCallback(
    (pg?: ReaderPage): number => {
      if (!pg) return 0;
      return (bookWordIndex.chapterStarts.get(pg.chapterId) || 0) + pg.chapterEndWordOffset;
    },
    [bookWordIndex]
  );

  const computeInitialIndex = useCallback(() => {
    if (pages.length === 0) return 0;
    if (initialChapterId) {
      const idx = pages.findIndex((p) => p.chapterId === initialChapterId);
      if (idx >= 0) return idx;
    }
    const savedOffset = bookProgress?.currentOffset || 0;
    if (savedOffset > 0) {
      const matched = pages.findIndex((p) => getPageBookOffset(p) >= savedOffset);
      if (matched >= 0) return matched;
    }
    const targetChapId = bookProgress?.currentChapterId || book.currentChapterId;
    const savedPage = bookProgress?.currentPage || book.currentPage;
    if (targetChapId) {
      const chapStartIdx = pages.findIndex((p) => p.chapterId === targetChapId);
      if (chapStartIdx >= 0) {
        if (savedPage && savedPage > 0) {
          return Math.min(pages.length - 1, savedPage - 1);
        }
        return chapStartIdx;
      }
    }
    return 0;
  }, [
    pages,
    initialChapterId,
    bookProgress?.currentOffset,
    bookProgress?.currentChapterId,
    bookProgress?.currentPage,
    book.currentChapterId,
    book.currentPage,
    getPageBookOffset,
  ]);

  const [pageIdx, setPageIdx] = useState<number>(computeInitialIndex);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<ReaderSheetTab>('toc');
  const [topMoreOpen, setTopMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [timerPaused, setTimerPaused] = useState(false);
  const [otherTabActive, setOtherTabActive] = useState(false);

  // 上下滚动模式状态与节流
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollChapterId, setScrollChapterId] = useState<string>(
    initialChapterId || bookProgress?.currentChapterId || bookChapters[0]?.id || ''
  );
  const [scrollPercent, setScrollPercent] = useState<number>(0);
  const [isActivelyScrolling, setIsActivelyScrolling] = useState(false);
  const scrollStopTimerRef = useRef<number | null>(null);

  // 底部进度条拖动预览气泡
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const [draggingProgress, setDraggingProgress] = useState<{
    active: boolean;
    percent: number;
    chapterOrder: number;
  }>({ active: false, percent: 0, chapterOrder: 1 });

  // 长按 / 划词浮动菜单 & 快速笔记弹窗
  const [selectionMenu, setSelectionMenu] = useState<{
    text: string;
    chapterId: string;
    paraIndex: number;
    top: number;
    left: number;
  } | null>(null);
  const [selectionNoteOpen, setSelectionNoteOpen] = useState(false);
  const [selectionNoteDraft, setSelectionNoteDraft] = useState('');

  // 段评状态（设置页、抽屉、后台生成追踪）
  const [segSettingsOpen, setSegSettingsOpen] = useState(false);
  const [activeSegModal, setActiveSegModal] = useState<{
    chapterId: string;
    paragraphIndex: number;
    quote: string;
  } | null>(null);
  const [generatingChapIds, setGeneratingChapIds] = useState<Set<string>>(() => new Set());
  const generatingChapRef = useRef<Set<string>>(new Set());
  const attemptedSegHashRef = useRef<Record<string, string>>({});
  const [segErrorByChap, setSegErrorByChap] = useState<Record<string, string>>({});
  const [regeneratingPara, setRegeneratingPara] = useState(false);

  // 章末继续生成状态
  const [continueSheetOpen, setContinueSheetOpen] = useState(false);
  const [resumeDraftConfirmOpen, setResumeDraftConfirmOpen] = useState(false);
  const [resumeDraftChoice, setResumeDraftChoice] = useState(false);
  const [pendingJumpChapterId, setPendingJumpChapterId] = useState<string | null>(null);
  const [liveAppend, setLiveAppend] = useState<{
    active: boolean;
    chapterNumber: number;
    chapterTitle: string;
    content: string;
  }>({ active: false, chapterNumber: 1, chapterTitle: '', content: '' });

  // 左右拖拽跟随动画
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDraggingX, setIsDraggingX] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  // 背景图预加载防闪白
  const bgBlobId = ext.bgType === 'image' && ext.bgImage?.startsWith('img_') ? ext.bgImage : undefined;
  const bgBlobUrl = useImageUrl(bgBlobId, 'full', Boolean(bgBlobId));
  const rawBgImageSrc =
    ext.bgType === 'image' && ext.bgImage
      ? bgBlobId
        ? bgBlobUrl
        : ext.bgImage
      : undefined;
  const [stableBgSrc, setStableBgSrc] = useState<string | undefined>(rawBgImageSrc);
  useEffect(() => {
    if (!rawBgImageSrc) {
      setStableBgSrc(undefined);
      return;
    }
    let cancelled = false;
    void preloadImage(rawBgImageSrc, 8000).then((ok) => {
      if (!cancelled && ok) setStableBgSrc(rawBgImageSrc);
    });
    return () => {
      cancelled = true;
    };
  }, [rawBgImageSrc]);

  const safePageIdx = Math.min(Math.max(0, pageIdx), Math.max(0, pages.length - 1));
  const currentPage = pages[safePageIdx];
  const totalPages = pages.length;

  const activeChapter = useMemo(() => {
    if (ext.turnMode === 'scroll') {
      return bookChapters.find((c) => c.id === scrollChapterId) || bookChapters[0];
    }
    return bookChapters.find((c) => c.id === currentPage?.chapterId) || bookChapters[0];
  }, [ext.turnMode, bookChapters, scrollChapterId, currentPage?.chapterId]);

  const lastBookChapter = bookChapters[bookChapters.length - 1];
  const nextChapterNumber = bookChapters.length + 1;
  const nextChapterDraft = useMemo(
    () =>
      drafts.find(
        (d) =>
          d.bookId === book.id &&
          (d.targetOrder || d.chapterNumber) === nextChapterNumber
      ) || null,
    [drafts, book.id, nextChapterNumber]
  );

  const showEndContinueCapsule = Boolean(
    lastBookChapter &&
      (lastBookChapter.status === 'final' || lastBookChapter.status === 'generated') &&
      currentPage &&
      currentPage.chapterId === lastBookChapter.id &&
      safePageIdx === totalPages - 1 &&
      !liveAppend.active
  );

  // 初始位置同步
  const initSyncedRef = useRef(false);
  useEffect(() => {
    if (!initSyncedRef.current && pages.length > 0) {
      initSyncedRef.current = true;
      const idx = computeInitialIndex();
      setPageIdx(idx);
      const targetChap = pages[idx]?.chapterId;
      if (targetChap) setScrollChapterId(targetChap);
    }
  }, [pages, computeInitialIndex]);

  // 滚动模式初次进入或切至滚动模式时自动定位目标章节
  const lastAlignedScrollModeRef = useRef<'horizontal' | 'scroll' | null>(null);
  useEffect(() => {
    if (ext.turnMode !== 'scroll') {
      lastAlignedScrollModeRef.current = 'horizontal';
      return;
    }
    if (lastAlignedScrollModeRef.current === 'scroll') return;
    lastAlignedScrollModeRef.current = 'scroll';
    const targetId =
      initialChapterId || currentPage?.chapterId || bookProgress?.currentChapterId || bookChapters[0]?.id;
    if (!targetId) return;
    const rafId = window.requestAnimationFrame(() => {
      const el = scrollContainerRef.current?.querySelector(`[data-scroll-chap="${targetId}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
        setScrollChapterId(targetId);
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [ext.turnMode, initialChapterId, currentPage?.chapterId, bookProgress?.currentChapterId, bookChapters]);

  // 滚动模式进入或切章定位
  const jumpToChapterStart = useCallback(
    (chapId: string) => {
      if (ext.turnMode === 'scroll') {
        const el = scrollContainerRef.current?.querySelector(`[data-scroll-chap="${chapId}"]`);
        if (el instanceof HTMLElement) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        setScrollChapterId(chapId);
      } else {
        const idx = pages.findIndex((p) => p.chapterId === chapId);
        if (idx >= 0) setPageIdx(idx);
      }
    },
    [ext.turnMode, pages]
  );

  useEffect(() => {
    if (!pendingJumpChapterId) return;
    const exists = bookChapters.some((c) => c.id === pendingJumpChapterId);
    if (exists) {
      jumpToChapterStart(pendingJumpChapterId);
      setPendingJumpChapterId(null);
    }
  }, [bookChapters, pendingJumpChapterId, jumpToChapterStart]);

  // 阅读计时与进度保存
  const sessionIdRef = useRef<string>(uid('sess'));
  const sessionStartAtRef = useRef<number>(Date.now());
  const accumulatedSecRef = useRef<number>(0);
  const lastInteractionAtRef = useRef<number>(Date.now());
  const lastTickMsRef = useRef<number>(Date.now());
  const hiddenAtRef = useRef<number | null>(null);
  const lastPageStayStartRef = useRef<number>(Date.now());
  const finishedTriggeredRef = useRef<boolean>(book.status === 'finished');

  const currentPageRef = useRef(currentPage);
  const safeIdxRef = useRef(safePageIdx);
  const totalPagesRef = useRef(totalPages);
  const bookWordIndexRef = useRef(bookWordIndex);
  const activeChapterRef = useRef(activeChapter);
  const scrollPctRef = useRef(scrollPercent);
  const turnModeRef = useRef(ext.turnMode);
  currentPageRef.current = currentPage;
  safeIdxRef.current = safePageIdx;
  totalPagesRef.current = totalPages;
  bookWordIndexRef.current = bookWordIndex;
  activeChapterRef.current = activeChapter;
  scrollPctRef.current = scrollPercent;
  turnModeRef.current = ext.turnMode;

  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = Boolean(
    fullPlayerOpen ||
      sheetOpen ||
      searchOpen ||
      topMoreOpen ||
      continueSheetOpen ||
      resumeDraftConfirmOpen ||
      segSettingsOpen ||
      activeSegModal
  );
  const timerPausedRef = useRef(false);
  timerPausedRef.current = timerPaused;

  const rotateReadingSession = useCallback(() => {
    sessionIdRef.current = uid('sess');
    sessionStartAtRef.current = Date.now();
  }, []);

  const flushReadingStats = useCallback(
    async (forcePositionSync = false, markFinished = false) => {
      const chap = activeChapterRef.current;
      const pg = currentPageRef.current;
      if (!chap && !pg) return;
      const sec = accumulatedSecRef.current;
      if (sec === 0 && !forcePositionSync && !markFinished) return;
      accumulatedSecRef.current = 0;

      const idx = bookWordIndexRef.current;
      let offset = 0;
      let ratio = 0;
      if (turnModeRef.current === 'scroll') {
        ratio = Math.min(1, Math.max(0, scrollPctRef.current / 100));
        offset = Math.round(idx.totalWords * ratio);
      } else if (pg) {
        offset = (idx.chapterStarts.get(pg.chapterId) || 0) + pg.chapterEndWordOffset;
        ratio =
          idx.totalWords > 0
            ? Math.min(1, offset / idx.totalWords)
            : totalPagesRef.current > 0
            ? (safeIdxRef.current + 1) / totalPagesRef.current
            : 0;
      }

      await recordReadingProgress({
        bookId: book.id,
        chapterId: pg?.chapterId || chap?.id || '',
        page: safeIdxRef.current + 1,
        currentOffset: offset,
        totalWords: idx.totalWords,
        progressRatio: ratio,
        sessionId: sessionIdRef.current,
        sessionStartAt: sessionStartAtRef.current,
        sessionEndAt: Date.now(),
        deltaSeconds: sec,
        markFinished,
      });
    },
    [book.id, recordReadingProgress]
  );

  const handleExit = useCallback(async () => {
    await flushReadingStats(true);
    releaseReaderLock(book.id);
    onExit();
  }, [flushReadingStats, book.id, onExit]);

  useEffect(() => {
    acquireOrRenewReaderLock(book.id);
    lastTickMsRef.current = Date.now();
    lastInteractionAtRef.current = Date.now();

    const markInteraction = () => {
      lastInteractionAtRef.current = Date.now();
    };
    const events = ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll', 'selectionchange'] as const;
    events.forEach((ev) => window.addEventListener(ev, markInteraction, { passive: true }));

    const tick = window.setInterval(() => {
      const now = Date.now();
      const wallDelta = now - lastTickMsRef.current;
      lastTickMsRef.current = now;
      if (wallDelta < -5000 || wallDelta > 600_000) {
        void flushReadingStats();
        rotateReadingSession();
        return;
      }
      const lockOk = acquireOrRenewReaderLock(book.id);
      setOtherTabActive(!lockOk);

      const visible = !document.hidden && document.visibilityState === 'visible';
      const idleTooLong = now - lastInteractionAtRef.current > 120_000;
      const active =
        visible &&
        !overlayOpenRef.current &&
        !timerPausedRef.current &&
        !idleTooLong &&
        lockOk &&
        bookChapters.length > 0;

      if (!active) return;
      accumulatedSecRef.current += 1;

      if (
        turnModeRef.current === 'horizontal' &&
        safeIdxRef.current === totalPagesRef.current - 1 &&
        bookWordIndexRef.current.totalWords > 0 &&
        !finishedTriggeredRef.current &&
        now - lastPageStayStartRef.current >= 15_000
      ) {
        finishedTriggeredRef.current = true;
        void flushReadingStats(true, true);
      }

      if (now - sessionStartAtRef.current >= 21_600_000) {
        void flushReadingStats().then(() => rotateReadingSession());
        return;
      }
      if (accumulatedSecRef.current >= 15) {
        void flushReadingStats();
      }
    }, 1000);

    const onVis = () => {
      const now = Date.now();
      if (document.hidden) {
        hiddenAtRef.current = now;
        void flushReadingStats();
      } else {
        lastTickMsRef.current = now;
        lastInteractionAtRef.current = now;
        if (hiddenAtRef.current && now - hiddenAtRef.current > 600_000) rotateReadingSession();
        hiddenAtRef.current = null;
      }
    };
    const onHide = () => {
      void flushReadingStats();
      releaseReaderLock(book.id);
    };

    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
    return () => {
      window.clearInterval(tick);
      events.forEach((ev) => window.removeEventListener(ev, markInteraction));
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onHide);
      void flushReadingStats();
      releaseReaderLock(book.id);
    };
  }, [book.id, bookChapters.length, flushReadingStats, rotateReadingSession]);

  const goToPage = useCallback(
    (nextIdx: number) => {
      if (totalPages === 0) return;
      lastInteractionAtRef.current = Date.now();
      const clamped = Math.min(Math.max(0, nextIdx), totalPages - 1);
      if (clamped !== safePageIdx) {
        lastPageStayStartRef.current = Date.now();
        setPageIdx(clamped);
        setSelectionMenu(null);
        const target = pages[clamped];
        if (target) {
          currentPageRef.current = target;
          safeIdxRef.current = clamped;
          void flushReadingStats(true);
        }
      }
    },
    [totalPages, safePageIdx, pages, flushReadingStats]
  );

  // 键盘快捷键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === 'Escape') setSearchOpen(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (e.key === 'Escape') {
        if (sheetOpen) setSheetOpen(false);
        else if (searchOpen) setSearchOpen(false);
        else if (topMoreOpen) setTopMoreOpen(false);
        else void handleExit();
      } else if (ext.turnMode === 'horizontal') {
        if (e.key === 'ArrowRight' || e.key === ' ') {
          e.preventDefault();
          goToPage(safePageIdx + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goToPage(safePageIdx - 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goToPage, safePageIdx, sheetOpen, searchOpen, topMoreOpen, ext.turnMode, handleExit]);

  // 音乐胶囊 3 秒淡化
  const [musicCapsuleDimmed, setMusicCapsuleDimmed] = useState(false);
  const musicIdleTimerRef = useRef<number | null>(null);
  const bumpMusicActivity = useCallback(() => {
    setMusicCapsuleDimmed(false);
    if (musicIdleTimerRef.current !== null) window.clearTimeout(musicIdleTimerRef.current);
    musicIdleTimerRef.current = window.setTimeout(() => setMusicCapsuleDimmed(true), 3000);
  }, []);
  useEffect(() => {
    if (!hasMusicSession || settings.readerShowMusicCapsule === false) return;
    bumpMusicActivity();
    return () => {
      if (musicIdleTimerRef.current !== null) window.clearTimeout(musicIdleTimerRef.current);
    };
  }, [hasMusicSession, settings.readerShowMusicCapsule, bumpMusicActivity]);

  // 计算实际生效的颜色体系（隔离于主应用）
  const resolvedBgHex =
    ext.followSystemDark && systemPrefersDark ? '#121214' : ext.bgColor || '#FFFFFF';
  const isDark = isDarkBackground(resolvedBgHex);
  const resolvedTextColor =
    ext.textColorMode === 'custom' ? ext.textColor : getAutoTextColor(resolvedBgHex);
  const resolvedMutedColor = getAutoMutedColor(resolvedBgHex);
  const resolvedBorderColor = getAutoBorderColor(resolvedBgHex);
  const resolvedNotebookLineColor =
    ext.lineColorMode === 'custom' ? ext.lineColor : getAutoNotebookLineColor(resolvedBgHex);

  const notebookBgStyle = useMemo(() => {
    const linePeriodPx =
      effectiveFontSizePx *
      ext.lineHeight *
      (ext.lineSpacingMode === 'custom' ? ext.lineSpacing : 1);
    return buildNotebookBackgroundStyle({
      pageStyle: ext.pageStyle,
      lineStyle: ext.lineStyle,
      lineColor: resolvedNotebookLineColor,
      lineOpacity: ext.lineOpacity,
      linePeriodPx,
      firstLineOffsetPx: ext.firstLineOffset,
      // 极端组合滚动降级：滚动时暂隐方格/点阵纸，停滚 200ms 后恢复
      paused: ext.turnMode === 'scroll' && isActivelyScrolling && ext.pageStyle === 'grid',
    });
  }, [
    effectiveFontSizePx,
    ext.lineHeight,
    ext.lineSpacingMode,
    ext.lineSpacing,
    ext.pageStyle,
    ext.lineStyle,
    resolvedNotebookLineColor,
    ext.lineOpacity,
    ext.firstLineOffset,
    ext.turnMode,
    isActivelyScrolling,
  ]);

  const paragraphDecorationStyle = useMemo<React.CSSProperties>(() => {
    if (ext.textDecoration === 'none') return {};
    const decColor = hexToRgba(resolvedTextColor, 0.4);
    return {
      textDecorationLine: 'underline',
      textDecorationStyle: ext.textDecoration,
      textDecorationColor: decColor,
      textDecorationThickness: '1px',
      textUnderlineOffset: '4px',
    };
  }, [ext.textDecoration, resolvedTextColor]);

  // 进度百分比计算
  const currentBookOffset = getPageBookOffset(currentPage);
  const progressPct = useMemo(() => {
    if (ext.turnMode === 'scroll') return Number(scrollPercent.toFixed(1));
    if (bookWordIndex.totalWords > 0) {
      return Number(
        ((Math.min(currentBookOffset, bookWordIndex.totalWords) / bookWordIndex.totalWords) * 100).toFixed(1)
      );
    }
    return totalPages > 0 ? Math.round(((safePageIdx + 1) / totalPages) * 100) : 0;
  }, [ext.turnMode, scrollPercent, bookWordIndex.totalWords, currentBookOffset, totalPages, safePageIdx]);

  // 点击区域划分 & 触摸滑动翻页
  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const sel = window.getSelection();
    if (sel && sel.toString().trim().length > 0) return;

    if (selectionMenu) {
      setSelectionMenu(null);
      return;
    }

    // 工具栏显示时，点击任意正文区域先收起工具栏
    if (controlsVisible) {
      setControlsVisible(false);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width;

    if (relX < 0.33) {
      if (ext.turnMode === 'scroll') {
        scrollContainerRef.current?.scrollBy({ top: -vp.h * 0.82, behavior: 'smooth' });
      } else {
        goToPage(safePageIdx - 1);
      }
    } else if (relX > 0.67) {
      if (ext.turnMode === 'scroll') {
        scrollContainerRef.current?.scrollBy({ top: vp.h * 0.82, behavior: 'smooth' });
      } else {
        goToPage(safePageIdx + 1);
      }
    } else {
      setControlsVisible(true);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (ext.turnMode !== 'horizontal' || liveAppend.active) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
    setIsDraggingX(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (ext.turnMode !== 'horizontal' || !touchStartRef.current || liveAppend.active) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 6) {
      // 首尾边界轻微阻尼
      const atStart = safePageIdx === 0 && dx > 0;
      const atEnd = safePageIdx === totalPages - 1 && dx < 0;
      setDragOffsetX(atStart || atEnd ? dx * 0.28 : Math.max(-vp.w * 0.65, Math.min(vp.w * 0.65, dx)));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (ext.turnMode !== 'horizontal' || !touchStartRef.current) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    const dt = Date.now() - touchStartRef.current.time;
    touchStartRef.current = null;
    setIsDraggingX(false);
    setDragOffsetX(0);

    const isSwipe =
      (Math.abs(dx) > 48 || (Math.abs(dx) > 22 && dt < 240)) &&
      Math.abs(dx) > Math.abs(dy) * 1.1;
    if (isSwipe) {
      if (dx < 0) goToPage(safePageIdx + 1);
      else goToPage(safePageIdx - 1);
    }
  };

  // 长按/划词捕获浮动菜单
  const handleSelectionCapture = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() || '';
    if (!text || text.length > 500) {
      setSelectionMenu(null);
      return;
    }
    try {
      const range = sel?.getRangeAt(0);
      const rect = range?.getBoundingClientRect();
      const top = rect ? Math.max(66, rect.top - 48) : 110;
      const left = rect ? Math.min(vp.w - 130, Math.max(130, rect.left + rect.width / 2)) : vp.w / 2;
      setSelectionMenu({
        text,
        chapterId: activeChapter?.id || '',
        paraIndex: 0,
        top,
        left,
      });
    } catch {
      setSelectionMenu(null);
    }
  };

  // 滚动模式监听：更新当前章、进度、防抖恢复网格
  const handleVerticalScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const scroller = e.currentTarget;
    const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
    const pct = Math.min(100, Math.max(0, (scroller.scrollTop / maxScroll) * 100));
    setScrollPercent(pct);

    const chapEls = Array.from(scroller.querySelectorAll('[data-scroll-chap]')) as HTMLElement[];
    for (let i = chapEls.length - 1; i >= 0; i--) {
      if (chapEls[i].offsetTop - scroller.scrollTop <= 120) {
        const cid = chapEls[i].dataset.scrollChap;
        if (cid) setScrollChapterId(cid);
        break;
      }
    }

    if (!isActivelyScrolling) setIsActivelyScrolling(true);
    if (scrollStopTimerRef.current !== null) window.clearTimeout(scrollStopTimerRef.current);
    scrollStopTimerRef.current = window.setTimeout(() => {
      setIsActivelyScrolling(false);
    }, 200);
  };

  // 进度条拖动逻辑
  const seekByBarClientX = (clientX: number, commit: boolean) => {
    const bar = progressBarRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const targetPct = Number((ratio * 100).toFixed(1));

    if (ext.turnMode === 'scroll') {
      const chapIdx = Math.min(
        bookChapters.length - 1,
        Math.floor(ratio * Math.max(1, bookChapters.length))
      );
      const chapOrder = bookChapters[chapIdx]?.order || 1;
      setDraggingProgress({ active: !commit, percent: targetPct, chapterOrder: chapOrder });
      if (commit && scrollContainerRef.current) {
        const maxScroll = Math.max(
          0,
          scrollContainerRef.current.scrollHeight - scrollContainerRef.current.clientHeight
        );
        scrollContainerRef.current.scrollTo({ top: maxScroll * ratio, behavior: 'auto' });
      }
    } else if (totalPages > 0) {
      const targetPageIdx = Math.min(totalPages - 1, Math.round(ratio * (totalPages - 1)));
      const chapOrder = pages[targetPageIdx]?.chapterOrder || 1;
      setDraggingProgress({ active: !commit, percent: targetPct, chapterOrder: chapOrder });
      if (commit) goToPage(targetPageIdx);
    }
  };

  // 全文搜索匹配页
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: { pageIdx: number; chapterId: string; chapterTitle: string; snippet: string }[] = [];
    pages.forEach((p, idx) => {
      const joined = p.paragraphs.join(' ');
      const pos = joined.toLowerCase().indexOf(q);
      if (pos >= 0) {
        const start = Math.max(0, pos - 16);
        const end = Math.min(joined.length, pos + q.length + 32);
        results.push({
          pageIdx: idx,
          chapterId: p.chapterId,
          chapterTitle: p.chapterTitle,
          snippet: joined.slice(start, end),
        });
      }
    });
    return results.slice(0, 40);
  }, [pages, searchQuery]);

  // 渲染段落文本（叠加搜索高亮 & 本地划线记录）
  const renderParagraphText = (para: string, chapId: string) => {
    const q = searchQuery.trim();
    const chapHighlights = bookHighlights.filter(
      (h) => h.chapterId === chapId && h.quote && para.includes(h.quote)
    );

    if (q) {
      return para
        .split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'))
        .map((part, pIdx) =>
          part.toLowerCase() === q.toLowerCase() ? (
            <mark key={pIdx} className="bg-[#111113] text-white px-0.5 rounded-[2px]">
              {part}
            </mark>
          ) : (
            part
          )
        );
    }

    if (chapHighlights.length > 0) {
      const targetQuote = chapHighlights[0].quote;
      const idx = para.indexOf(targetQuote);
      if (idx >= 0) {
        return (
          <>
            {para.slice(0, idx)}
            <span
              style={{
                borderBottom: `1.5px solid ${hexToRgba(resolvedTextColor, 0.55)}`,
                backgroundColor: hexToRgba(resolvedTextColor, 0.06),
              }}
            >
              {targetQuote}
            </span>
            {para.slice(idx + targetQuote.length)}
          </>
        );
      }
    }

    return para;
  };

  // 本书按章节索引的规范化段落与有效段评缓存（自动校验正文 contentHash，正文改动则失效重算）
  const chapterParagraphMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const ch of bookChapters) {
      map.set(ch.id, splitChapterParagraphs(ch.content || ''));
    }
    return map;
  }, [bookChapters]);

  const validSegCommentsMap = useMemo(() => {
    const map = new Map<string, ChapterSegComments>();
    for (const ch of bookChapters) {
      const rec = segComments.find((sc) => sc.chapterId === ch.id);
      if (!rec) continue;
      if (rec.contentHash === hashChapterContent(ch.content || '')) {
        map.set(ch.id, rec);
      }
    }
    return map;
  }, [bookChapters, segComments]);

  const triggerSegCommentsForChapter = useCallback(
    async (chap: Chapter, forceRetry = false) => {
      if (!segSettings.enabled || !hasAnyAi) return;
      if (!chap.content || !chap.content.trim()) return;
      const cHash = hashChapterContent(chap.content);
      const existing = segComments.find((sc) => sc.chapterId === chap.id);
      if (!forceRetry && existing && existing.contentHash === cHash) return;
      if (generatingChapRef.current.has(chap.id)) return;
      if (!forceRetry && attemptedSegHashRef.current[chap.id] === cHash) return;

      generatingChapRef.current.add(chap.id);
      attemptedSegHashRef.current[chap.id] = cHash;
      setGeneratingChapIds((prev) => new Set(prev).add(chap.id));
      setSegErrorByChap((prev) => {
        if (!prev[chap.id]) return prev;
        const copy = { ...prev };
        delete copy[chap.id];
        return copy;
      });

      if (!segSettings.silent) {
        showToast('正在为本章生成段评…');
      }

      try {
        const threads = await generateChapterSegComments({
          book,
          chapter: chap,
          characters,
          worldBooks,
          settings: segSettings,
          activeApiProfile: activeApiProfile || null,
          proxyPrefix,
          onUsageSaved: addUsageRecord,
        });

        const record: ChapterSegComments = {
          id: existing?.id || uid('segc'),
          bookId: book.id,
          chapterId: chap.id,
          contentHash: cHash,
          items: threads,
          generatedAt: Date.now(),
        };
        await saveSegComments(record);
        if (!segSettings.silent) {
          showToast(threads.length > 0 ? '本章段评已就绪' : '本章暂未匹配到可评段落');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message.split('\n')[0] : '请求失败';
        setSegErrorByChap((prev) => ({ ...prev, [chap.id]: msg }));
        if (!segSettings.silent) {
          showToast(`段评生成失败：${msg}`);
        }
      } finally {
        generatingChapRef.current.delete(chap.id);
        setGeneratingChapIds((prev) => {
          const next = new Set(prev);
          next.delete(chap.id);
          return next;
        });
      }
    },
    [
      segSettings,
      hasAnyAi,
      segComments,
      book,
      characters,
      worldBooks,
      activeApiProfile,
      proxyPrefix,
      addUsageRecord,
      saveSegComments,
      showToast,
    ]
  );

  // 进入或切换章节时，若段评开启且无当前版本缓存，则在后台静默生成
  useEffect(() => {
    if (!activeChapter || !segSettings.enabled || !hasAnyAi) return;
    void triggerSegCommentsForChapter(activeChapter, false);
  }, [activeChapter, segSettings.enabled, hasAnyAi, triggerSegCommentsForChapter]);

  const getThreadForParagraph = useCallback(
    (chapId: string, paraIndex: number): SegCommentThread | undefined => {
      if (!segSettings.enabled || paraIndex <= 0) return undefined;
      const rec = validSegCommentsMap.get(chapId);
      if (!rec) return undefined;
      return rec.items.find((t) => t.paragraph === paraIndex && t.comments.length > 0);
    },
    [segSettings.enabled, validSegCommentsMap]
  );

  const handleOpenSegThread = useCallback(
    (chapId: string, paraIndex: number) => {
      const paras = chapterParagraphMap.get(chapId) || [];
      const quote = paras[paraIndex - 1] || '';
      setActiveSegModal({ chapterId: chapId, paragraphIndex: paraIndex, quote });
    },
    [chapterParagraphMap]
  );

  const renderSegCapsuleAnchor = (chapId: string, paraIndex: number) => {
    const thread = getThreadForParagraph(chapId, paraIndex);
    if (!thread) return null;
    const isActiveDrawer =
      activeSegModal?.chapterId === chapId && activeSegModal?.paragraphIndex === paraIndex;
    return (
      <span
        className="relative inline-block w-0 align-baseline select-none"
        style={{ height: '1em', lineHeight: 1 }}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleOpenSegThread(chapId, paraIndex);
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          aria-label={`查看第 ${paraIndex} 段 ${thread.comments.length} 条段评`}
          className="absolute left-[6px] top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] flex items-center justify-start z-10"
        >
          <span
            style={{
              backgroundColor: isDark ? '#232326' : '#F2F2F3',
              color: isDark ? '#B4B4BA' : '#111114',
              borderColor: isDark ? (isActiveDrawer ? '#55555E' : '#323236') : isActiveDrawer ? '#B4B4BA' : '#E9E9EA',
              fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
            }}
            className="h-[20px] px-[7px] rounded-[10px] border inline-flex items-center gap-[3px] text-[11px] font-medium leading-none tabular-nums whitespace-nowrap"
          >
            <MessageCircle className="w-[10px] h-[10px] stroke-[1.8]" />
            <span>{thread.comments.length}</span>
          </span>
        </button>
      </span>
    );
  };

  const activeSegThread = useMemo(() => {
    if (!activeSegModal) return null;
    const rec = validSegCommentsMap.get(activeSegModal.chapterId);
    return rec?.items.find((t) => t.paragraph === activeSegModal.paragraphIndex) || null;
  }, [activeSegModal, validSegCommentsMap]);

  const handleToggleSegLike = useCallback(
    async (paragraphIndex: number, commentId: string) => {
      if (!activeSegModal) return;
      const rec = validSegCommentsMap.get(activeSegModal.chapterId);
      if (!rec) return;
      const nextItems = rec.items.map((th) => {
        if (th.paragraph !== paragraphIndex) return th;
        return {
          ...th,
          comments: th.comments.map((cm, idx) => {
            const cid = cm.id || `${th.paragraph}_${idx}`;
            if (cid !== commentId) return cm;
            const liked = !cm.likedByMe;
            return {
              ...cm,
              likedByMe: liked,
              likes: Math.max(0, cm.likes + (liked ? 1 : -1)),
            };
          }),
        };
      });
      await saveSegComments({ ...rec, items: nextItems, generatedAt: Date.now() });
    },
    [activeSegModal, validSegCommentsMap, saveSegComments]
  );

  const handleRegenerateParagraph = useCallback(
    async (paragraphIndex: number) => {
      if (!activeSegModal || regeneratingPara) return;
      if (!hasAnyAi) {
        showToast('请先配置 AI 接口后再重新生成段评');
        return;
      }
      const targetChap = bookChapters.find((c) => c.id === activeSegModal.chapterId);
      const rec = validSegCommentsMap.get(activeSegModal.chapterId);
      if (!targetChap || !rec) return;
      setRegeneratingPara(true);
      try {
        const nextThread = await regenerateParagraphSegComments({
          book,
          chapter: targetChap,
          paragraphIndex,
          paragraphText: activeSegModal.quote,
          characters,
          worldBooks,
          settings: segSettings,
          activeApiProfile: activeApiProfile || null,
          proxyPrefix,
          onUsageSaved: addUsageRecord,
        });
        if (!nextThread) {
          showToast('本段重新生成结果为空');
          return;
        }
        const nextItems = rec.items.map((th) =>
          th.paragraph === paragraphIndex ? nextThread : th
        );
        await saveSegComments({ ...rec, items: nextItems, generatedAt: Date.now() });
        showToast('已重新生成本段评论');
      } catch (err) {
        const msg = err instanceof Error ? err.message.split('\n')[0] : '生成失败';
        showToast(`重新生成失败：${msg}`);
      } finally {
        setRegeneratingPara(false);
      }
    },
    [
      activeSegModal,
      regeneratingPara,
      hasAnyAi,
      bookChapters,
      validSegCommentsMap,
      book,
      characters,
      worldBooks,
      segSettings,
      activeApiProfile,
      proxyPrefix,
      addUsageRecord,
      saveSegComments,
      showToast,
    ]
  );

  if (bookChapters.length === 0) {
    return (
      <div
        style={{ ...READER_ISOLATED_VARS, backgroundColor: '#FFFFFF', color: '#111113' }}
        className="fixed inset-0 z-[70] flex flex-col items-center justify-center px-6 text-center"
      >
        <p className="text-[16px] font-semibold text-[#111113]">《{book.title}》暂无章节正文</p>
        <p className="mt-1.5 text-[13px] text-[#8E8E96]">请返回目录页生成第一章内容</p>
        <button
          type="button"
          onClick={() => void handleExit()}
          className="mt-5 px-6 h-[42px] rounded-full bg-[#111113] text-white text-[14px] font-semibold"
        >
          返回目录
        </button>
      </div>
    );
  }

  const toolbarBg = isDark ? 'rgba(18, 18, 20, 0.92)' : 'rgba(255, 255, 255, 0.94)';
  const toolbarBorder = isDark ? '#27272C' : '#F0F0F1';
  const toolbarMuted = isDark ? '#A0A0A8' : '#8E8E96';
  const toolbarPrimary = isDark ? '#E1E1E4' : '#111113';

  return (
    <div
      style={{ ...READER_ISOLATED_VARS, backgroundColor: resolvedBgHex, color: resolvedTextColor }}
      onPointerDown={bumpMusicActivity}
      onTouchStart={bumpMusicActivity}
      onMouseMove={bumpMusicActivity}
      className="fixed inset-0 z-[70] flex flex-col overflow-hidden transition-colors duration-200"
    >
      {/* 自定义背景图（预加载防闪白 + 填充/模糊/透明度/遮罩，仅作用于阅读器内） */}
      {ext.bgType === 'image' && stableBgSrc && (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none z-0"
            style={{
              backgroundImage: `url(${stableBgSrc})`,
              backgroundSize:
                ext.bgFit === 'repeat'
                  ? 'auto'
                  : ext.bgFit === 'contain'
                  ? 'contain'
                  : 'cover',
              backgroundRepeat: ext.bgFit === 'repeat' ? 'repeat' : 'no-repeat',
              backgroundPosition: 'center',
              opacity: ext.bgImageOpacity / 100,
              filter: ext.bgBlur > 0 ? `blur(${ext.bgBlur}px)` : undefined,
              transform: ext.bgBlur > 0 ? 'scale(1.05)' : undefined,
            }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none z-0"
            style={{
              backgroundColor: ext.bgOverlayColor === 'black' ? '#000000' : '#FFFFFF',
              opacity: Math.min(0.7, Math.max(0, ext.bgOverlay / 100)),
            }}
          />
          {ext.bgTextScrim && (
            <div
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none z-0"
              style={{
                backgroundColor: isDark ? 'rgba(18, 18, 20, 0.42)' : 'rgba(255, 255, 255, 0.42)',
              }}
            />
          )}
        </>
      )}

      {/* 顶部工具栏（点击中央呼出/隐藏，白底/夜读半透明模糊 + 1px 细底线，56px） */}
      <header
        style={{
          backgroundColor: toolbarBg,
          borderColor: toolbarBorder,
          color: toolbarPrimary,
        }}
        className={`fixed top-0 left-0 right-0 h-[56px] px-3 border-b backdrop-blur-[8px] flex items-center justify-between gap-2 z-30 transition-all duration-200 ${
          controlsVisible
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 -translate-y-2 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => void handleExit()}
          aria-label="退出阅读"
          className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
        >
          <ArrowLeft className="w-[20px] h-[20px] stroke-[1.75]" />
        </button>

        <span style={{ color: toolbarMuted }} className="flex-1 min-w-0 text-center text-[12px] truncate">
          {book.title}
        </span>

        <button
          type="button"
          onClick={() => setTopMoreOpen(true)}
          aria-label="更多操作"
          className="w-10 h-10 rounded-full flex items-center justify-center shrink-0"
        >
          <ThreeDotsIcon />
        </button>
      </header>

      {/* 阅读正文主画布 */}
      {ext.turnMode === 'scroll' ? (
        <main
          ref={scrollContainerRef}
          onScroll={handleVerticalScroll}
          onClick={handleCanvasClick}
          onMouseUp={handleSelectionCapture}
          onTouchEnd={handleSelectionCapture}
          style={{
            paddingLeft: `${ext.padding}px`,
            paddingRight: `${ext.padding}px`,
          }}
          className="relative z-10 flex-1 min-h-0 overflow-y-auto no-scrollbar overscroll-contain pt-10 pb-28"
        >
          <div
            style={{
              ...notebookBgStyle,
              maxWidth: WIDTH_MAX_EM[ext.contentWidth],
              fontFamily: resolvedFontFamilyCss,
              fontSize: `${effectiveFontSizePx}px`,
              lineHeight: ext.lineHeight,
              fontWeight: resolvedFontWeight,
            }}
            className="mx-auto w-full space-y-12"
          >
            {bookChapters.map((ch) => {
              const paras = (ch.content || '')
                .split(/\n+/)
                .map((p) => p.trim())
                .filter(Boolean);
              return (
                <section key={ch.id} data-scroll-chap={ch.id} className="space-y-4">
                  <div className="py-[24px] text-center space-y-1.5">
                    <div style={{ color: resolvedMutedColor }} className="text-[12px] tabular-nums">
                      第 {ch.order} 章
                    </div>
                    <h2 className="text-[20px] font-semibold leading-snug">
                      {formatChapterDisplayTitle(ch.order, ch.title)}
                    </h2>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: `${ext.paragraphGap}em`,
                    }}
                  >
                    {(paras.length > 0 ? paras : ['（本章暂无正文）']).map((para, pIdx) => (
                      <p
                        key={pIdx}
                        style={{
                          ...paragraphDecorationStyle,
                          textIndent: ext.indent ? '2em' : '0',
                          textAlign: ext.align,
                        }}
                        className="break-words"
                      >
                        {renderParagraphText(para, ch.id)}
                        {paras.length > 0 && renderSegCapsuleAnchor(ch.id, pIdx + 1)}
                      </p>
                    ))}
                  </div>
                </section>
              );
            })}

            {/* 章末「继续生成」胶囊 */}
            {lastBookChapter && !liveAppend.active && (
              <div className="mt-[40px] pt-6 flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!hasAnyAi) {
                      showToast('请先配置 API 接口后继续生成');
                      onOpenApiConfig?.();
                      return;
                    }
                    if (nextChapterDraft) {
                      setResumeDraftConfirmOpen(true);
                    } else {
                      setResumeDraftChoice(false);
                      setContinueSheetOpen(true);
                    }
                  }}
                  className="h-[36px] px-[18px] rounded-full bg-[#F5F5F6] border border-[#ECECEF] text-[13px] text-[#55555E] inline-flex items-center gap-1.5 pressable"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[1.75]" />
                  <span>
                    {nextChapterDraft
                      ? `继续生成第 ${nextChapterNumber} 章（草稿）`
                      : '继续生成'}
                  </span>
                </button>
                <span style={{ color: resolvedMutedColor }} className="text-[11px]">
                  下一章：第 {nextChapterNumber} 章
                </span>
                {book.status === 'finished' && (
                  <span style={{ color: resolvedMutedColor }} className="text-[12px] pt-2">
                    全书完
                  </span>
                )}
              </div>
            )}

            {liveAppend.active && (
              <div
                style={{ borderColor: resolvedBorderColor }}
                className="mt-10 pt-8 border-t pb-[35vh] space-y-5"
              >
                <div className="text-center space-y-1">
                  <div style={{ color: resolvedMutedColor }} className="text-[12px] tabular-nums">
                    第 {liveAppend.chapterNumber} 章
                  </div>
                  {liveAppend.chapterTitle && (
                    <div className="text-[18px] font-semibold">{liveAppend.chapterTitle}</div>
                  )}
                </div>
                <div className="whitespace-pre-wrap break-words text-justify">
                  {liveAppend.content}
                  <span
                    aria-hidden="true"
                    className="inline-block w-[2px] h-[16px] bg-current align-middle ml-1 animate-cursor"
                  />
                </div>
              </div>
            )}
          </div>
        </main>
      ) : (
        <main
          onClick={handleCanvasClick}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={(e) => {
            handleTouchEnd(e);
            handleSelectionCapture();
          }}
          onMouseUp={handleSelectionCapture}
          style={{
            paddingLeft: `${ext.padding}px`,
            paddingRight: `${ext.padding}px`,
          }}
          className={`relative z-10 flex-1 min-h-0 flex justify-center cursor-pointer ${
            liveAppend.active ? 'items-start overflow-y-auto py-10' : 'items-center overflow-hidden'
          }`}
        >
          <div
            style={{
              ...notebookBgStyle,
              maxWidth: WIDTH_MAX_EM[ext.contentWidth],
              fontFamily: resolvedFontFamilyCss,
              fontSize: `${effectiveFontSizePx}px`,
              lineHeight: ext.lineHeight,
              fontWeight: resolvedFontWeight,
              transform: dragOffsetX !== 0 ? `translateX(${dragOffsetX}px)` : undefined,
              transition: isDraggingX ? 'none' : 'transform 200ms ease-out',
            }}
            className="w-full py-2"
          >
            {currentPage?.isFirstPageOfChapter && (
              <div className="py-[24px] text-center space-y-1.5">
                <div style={{ color: resolvedMutedColor }} className="text-[12px] tabular-nums">
                  第 {currentPage.chapterOrder} 章
                </div>
                <h1 className="text-[20px] font-semibold leading-snug">
                  {currentPage.chapterTitle}
                </h1>
              </div>
            )}

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: `${ext.paragraphGap}em`,
              }}
            >
              {(currentPage?.paraItems || []).map((item, idx) => (
                <p
                  key={idx}
                  style={{
                    ...paragraphDecorationStyle,
                    textIndent: ext.indent ? '2em' : '0',
                    textAlign: ext.align,
                  }}
                  className="break-words"
                >
                  {renderParagraphText(item.text, currentPage.chapterId)}
                  {item.isEnd && renderSegCapsuleAnchor(currentPage.chapterId, item.paraIndex)}
                </p>
              ))}
            </div>

            {showEndContinueCapsule && (
              <div className="mt-[40px] flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!hasAnyAi) {
                      showToast('请先配置 API 接口后继续生成');
                      onOpenApiConfig?.();
                      return;
                    }
                    if (nextChapterDraft) {
                      setResumeDraftConfirmOpen(true);
                    } else {
                      setResumeDraftChoice(false);
                      setContinueSheetOpen(true);
                    }
                  }}
                  className="h-[36px] px-[18px] rounded-full bg-[#F5F5F6] border border-[#ECECEF] text-[13px] text-[#55555E] active:bg-[#EDEDEF] inline-flex items-center gap-1.5 pressable"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[1.75]" />
                  <span>
                    {nextChapterDraft
                      ? `继续生成第 ${nextChapterNumber} 章（草稿）`
                      : '继续生成'}
                  </span>
                </button>
                <span style={{ color: resolvedMutedColor }} className="text-[11px]">
                  下一章：第 {nextChapterNumber} 章
                </span>
                {book.status === 'finished' && (
                  <span style={{ color: resolvedMutedColor }} className="text-[12px] pt-1">
                    全书完
                  </span>
                )}
              </div>
            )}

            {safePageIdx === totalPages - 1 && !showEndContinueCapsule && !liveAppend.active && (
              <div style={{ color: resolvedMutedColor }} className="mt-8 text-center text-[12px]">
                全书完
              </div>
            )}

            {liveAppend.active && (
              <div
                style={{ borderColor: resolvedBorderColor }}
                className="mt-10 pt-8 border-t pb-[40vh] space-y-5"
              >
                <div className="text-center space-y-1">
                  <div style={{ color: resolvedMutedColor }} className="text-[12px] tabular-nums">
                    第 {liveAppend.chapterNumber} 章
                  </div>
                  {liveAppend.chapterTitle && (
                    <div className="text-[18px] font-semibold">{liveAppend.chapterTitle}</div>
                  )}
                </div>
                <div className="whitespace-pre-wrap break-words text-justify">
                  {liveAppend.content}
                  <span
                    aria-hidden="true"
                    className="inline-block w-[2px] h-[16px] bg-current align-middle ml-1 animate-cursor"
                  />
                </div>
              </div>
            )}
          </div>
        </main>
      )}

      {/* 极简右下角页码/百分比页脚（仅工具栏收起时显示） */}
      {!controlsVisible && (
        <div
          style={{ color: isDark ? '#6E6E76' : '#B4B4BA' }}
          className="fixed bottom-[calc(10px+env(safe-area-inset-bottom))] right-5 z-20 text-[11px] tabular-nums pointer-events-none"
        >
          {ext.turnMode === 'scroll' ? `${progressPct}%` : `${safePageIdx + 1} / ${totalPages}`}
        </div>
      )}

      {/* 底部交互工具栏（显示时）：2px 可拖动进度条 + 章节百分比 + 4 枚等分图标按钮 */}
      <footer
        style={{
          backgroundColor: toolbarBg,
          borderColor: toolbarBorder,
          color: toolbarMuted,
        }}
        className={`fixed bottom-0 left-0 right-0 z-30 border-t backdrop-blur-[8px] px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] transition-all duration-200 ${
          controlsVisible
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-4 pointer-events-none'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="max-w-[640px] mx-auto space-y-2.5">
          {/* 拖动时的浮出时间气泡 */}
          {draggingProgress.active && (
            <div className="flex justify-center">
              <div className="px-3 py-1 rounded-full bg-[#111113] text-white text-[11px] tabular-nums">
                第 {draggingProgress.chapterOrder} 章 · {draggingProgress.percent}%
              </div>
            </div>
          )}

          {/* 第一条：2px 可拖动细线进度条 */}
          <div
            ref={progressBarRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              seekByBarClientX(e.clientX, false);
            }}
            onPointerMove={(e) => {
              if (e.buttons > 0 || draggingProgress.active) {
                seekByBarClientX(e.clientX, false);
              }
            }}
            onPointerUp={(e) => {
              seekByBarClientX(e.clientX, true);
              setDraggingProgress((prev) => ({ ...prev, active: false }));
            }}
            className="py-2 cursor-pointer touch-none"
            role="slider"
            aria-label="阅读进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPct}
          >
            <div
              style={{ backgroundColor: isDark ? '#2C2C32' : '#F0F0F1' }}
              className="w-full h-[2px] rounded-full overflow-hidden"
            >
              <div
                style={{
                  width: `${draggingProgress.active ? draggingProgress.percent : progressPct}%`,
                  backgroundColor: isDark ? '#E1E1E4' : '#55555E',
                }}
                className="h-full rounded-full"
              />
            </div>
          </div>

          {/* 第二条：居中「第 6 章 / 共 12 章 · 52%」 */}
          <div style={{ color: toolbarMuted }} className="text-center text-[11px] tabular-nums">
            第 {activeChapter?.order || 1} 章 / 共 {bookChapters.length} 章 · {progressPct}%
            {timerPaused ? ' · 计时已暂停' : otherTabActive ? ' · 另一标签页阅读中' : ''}
          </div>

          {/* 第三条：4 枚等分图标按钮（目录 / 主题 / 字体 / 段评） */}
          <div className="grid grid-cols-4 pt-0.5">
            <button
              type="button"
              onClick={() => {
                setSheetTab('toc');
                setSheetOpen(true);
              }}
              style={{ color: toolbarMuted }}
              className="flex flex-col items-center justify-center gap-1 py-1 hover:opacity-80 pressable"
            >
              <List className="w-[22px] h-[22px] stroke-[1.6]" />
              <span className="text-[10px]">目录</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSheetTab('bg');
                setSheetOpen(true);
              }}
              style={{ color: toolbarMuted }}
              className="flex flex-col items-center justify-center gap-1 py-1 hover:opacity-80 pressable"
            >
              <HalfCircleThemeIcon className="w-[22px] h-[22px]" />
              <span className="text-[10px]">主题</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSheetTab('font');
                setSheetOpen(true);
              }}
              style={{ color: toolbarMuted }}
              className="flex flex-col items-center justify-center gap-1 py-1 hover:opacity-80 pressable"
            >
              <span className="h-[22px] flex items-center justify-center text-[17px] font-semibold leading-none">
                Aa
              </span>
              <span className="text-[10px]">字体</span>
            </button>

            <button
              type="button"
              onClick={() => setSegSettingsOpen(true)}
              style={{
                color: segSettings.enabled
                  ? isDark
                    ? '#E1E1E4'
                    : '#55555E'
                  : isDark
                  ? '#6E6E76'
                  : '#B4B4BA',
              }}
              className="flex flex-col items-center justify-center gap-1 py-1 hover:opacity-80 pressable"
            >
              <span className="relative inline-flex items-center justify-center">
                <MessageCircle className="w-[22px] h-[22px] stroke-[1.6]" />
                {activeChapter && generatingChapIds.has(activeChapter.id) && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1 w-[4px] h-[4px] rounded-full bg-current"
                  />
                )}
              </span>
              <span className="text-[10px]">段评</span>
            </button>
          </div>
        </div>
      </footer>

      {/* 长按选中文字浮动菜单：复制 / 划线 / 添加笔记 */}
      {selectionMenu && (
        <div
          style={{
            top: `${selectionMenu.top}px`,
            left: `${selectionMenu.left}px`,
            transform: 'translateX(-50%)',
          }}
          onClick={(e) => e.stopPropagation()}
          className="fixed z-40 h-[38px] px-1.5 rounded-full bg-[#111113] text-white flex items-center gap-0.5 text-[12px] animate-toast-enter"
        >
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(selectionMenu.text);
                showToast('已复制选中文字');
              } catch {
                showToast('复制失败');
              }
              setSelectionMenu(null);
            }}
            className="px-2.5 h-[30px] rounded-full hover:bg-white/15 inline-flex items-center gap-1"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const hl: ReaderHighlight = {
                id: uid('hl'),
                bookId: book.id,
                chapterId: selectionMenu.chapterId,
                paragraphIndex: selectionMenu.paraIndex,
                quote: selectionMenu.text,
                createdAt: Date.now(),
              };
              await saveHighlight(hl);
              setSelectionMenu(null);
              showToast('已添加本地划线');
            }}
            className="px-2.5 h-[30px] rounded-full hover:bg-white/15 inline-flex items-center gap-1"
          >
            <Highlighter className="w-3.5 h-3.5" />
            <span>划线</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectionNoteDraft('');
              setSelectionNoteOpen(true);
            }}
            className="px-2.5 h-[30px] rounded-full hover:bg-white/15 inline-flex items-center gap-1"
          >
            <StickyNote className="w-3.5 h-3.5" />
            <span>添加笔记</span>
          </button>
        </div>
      )}

      {/* 亮度全局滤镜层（位于页面最上层、面板之下，不改变底色自身） */}
      {ext.brightness < 100 && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[72] pointer-events-none"
          style={{
            backgroundColor: '#000000',
            opacity: Number((((100 - ext.brightness) / 100) * 0.78).toFixed(3)),
          }}
        />
      )}

      {/* 四 Tab 阅读设置面板：目录 / 字体 / 背景 / 样式 */}
      <ReaderSettingsSheet
        open={sheetOpen}
        activeTab={sheetTab}
        onTabChange={setSheetTab}
        onClose={() => setSheetOpen(false)}
        ext={ext}
        onUpdateExt={handleUpdateExt}
        chapters={bookChapters}
        currentChapterId={activeChapter?.id}
        currentPageNumber={safePageIdx + 1}
        currentChapterTitle={
          activeChapter ? formatChapterDisplayTitle(activeChapter.order, activeChapter.title) : ''
        }
        bookmarks={bookBookmarks}
        onJumpToChapter={(chapId) => jumpToChapterStart(chapId)}
        onJumpToBookmark={(bm) => {
          if (ext.turnMode === 'scroll') jumpToChapterStart(bm.chapterId);
          else goToPage(bm.page - 1);
        }}
        onAddBookmark={async () => {
          if (!activeChapter) return;
          await saveBookmark({
            id: uid('bm'),
            bookId: book.id,
            chapterId: activeChapter.id,
            label: `${formatChapterDisplayTitle(activeChapter.order, activeChapter.title)} · 第 ${
              safePageIdx + 1
            } 页`,
            page: safePageIdx + 1,
            createdAt: Date.now(),
          });
          showToast('已添加书签');
        }}
        onDeleteBookmark={deleteBookmark}
        onSaveQuickNote={async (text) => {
          await saveNote({
            id: uid('note'),
            bookId: book.id,
            chapterId: activeChapter?.id,
            quote: currentPage?.paragraphs[0]?.slice(0, 60),
            content: text,
            createdAt: Date.now(),
          });
          showToast('已保存阅读笔记');
        }}
        readerFonts={readerFonts}
        onSaveFont={saveReaderFont}
        onDeleteFont={deleteReaderFont}
        showMusicCapsule={settings.readerShowMusicCapsule !== false}
        onToggleMusicCapsule={(next) => updateSettings({ readerShowMusicCapsule: next })}
        timerPaused={timerPaused}
        onToggleTimerPaused={() => setTimerPaused((v) => !v)}
        segCommentsEnabled={segSettings.enabled}
        onOpenSegCommentsSettings={() => setSegSettingsOpen(true)}
        onToast={showToast}
      />

      {/* 段评详情抽屉 */}
      <SegCommentSheet
        open={Boolean(activeSegModal && activeSegThread)}
        onClose={() => setActiveSegModal(null)}
        thread={activeSegThread}
        paragraphQuote={activeSegModal?.quote || ''}
        showLikes={segSettings.showLikes}
        isDark={isDark}
        regenerating={regeneratingPara}
        onToggleLike={(pIdx, cId) => void handleToggleSegLike(pIdx, cId)}
        onRegenerateParagraph={(pIdx) => void handleRegenerateParagraph(pIdx)}
        onToast={showToast}
      />

      {/* 段评设置全屏页 */}
      <SegCommentsSettingsView
        open={segSettingsOpen}
        onClose={() => setSegSettingsOpen(false)}
        settings={segSettings}
        onUpdateSettings={handleUpdateSegSettings}
        hasActiveChapterComments={Boolean(
          activeChapter && segComments.some((sc) => sc.chapterId === activeChapter.id)
        )}
        activeChapterTitle={
          activeChapter ? formatChapterDisplayTitle(activeChapter.order, activeChapter.title) : ''
        }
        onClearActiveChapter={async () => {
          if (!activeChapter) return;
          delete attemptedSegHashRef.current[activeChapter.id];
          await deleteChapterSegComments(activeChapter.id);
        }}
        lastError={activeChapter ? segErrorByChap[activeChapter.id] || null : null}
        isGenerating={Boolean(activeChapter && generatingChapIds.has(activeChapter.id))}
        onRetryActiveChapter={() => {
          if (activeChapter) void triggerSegCommentsForChapter(activeChapter, true);
        }}
        onToast={showToast}
      />

      {/* 顶部 ⋯ 菜单（书籍详情 / 章节管理 / 全文搜索 / 加入书签） */}
      <BottomSheet open={topMoreOpen} onClose={() => setTopMoreOpen(false)} title="阅读操作">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setTopMoreOpen(false);
              if (activeChapter) {
                void flushReadingStats(true).then(() => {
                  releaseReaderLock(book.id);
                  onOpenChapterEditor(book, activeChapter);
                });
              }
            }}
            className="w-full h-[46px] px-4 rounded-[12px] bg-[#111113] text-white text-[14px] font-semibold flex items-center justify-center gap-2"
          >
            <FileEdit className="w-4 h-4" />
            <span>章节管理（前往编辑）</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTopMoreOpen(false);
              if (onOpenBookDetail) {
                void flushReadingStats(true).then(() => {
                  releaseReaderLock(book.id);
                  onOpenBookDetail(book);
                });
              } else {
                void handleExit();
              }
            }}
            className="w-full h-[44px] rounded-[12px] border border-[#E8E8EA] text-[14px] text-[#111113]"
          >
            书籍详情与目录
          </button>

          <button
            type="button"
            onClick={() => {
              setTopMoreOpen(false);
              setSearchOpen(true);
            }}
            className="w-full h-[44px] rounded-[12px] border border-[#E8E8EA] text-[14px] text-[#111113] inline-flex items-center justify-center gap-1.5"
          >
            <Search className="w-4 h-4" />
            <span>全文搜索</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              setTopMoreOpen(false);
              if (!activeChapter) return;
              await saveBookmark({
                id: uid('bm'),
                bookId: book.id,
                chapterId: activeChapter.id,
                label: `${formatChapterDisplayTitle(activeChapter.order, activeChapter.title)} · 第 ${
                  safePageIdx + 1
                } 页`,
                page: safePageIdx + 1,
                createdAt: Date.now(),
              });
              showToast('已加入书签');
            }}
            className="w-full h-[44px] rounded-[12px] border border-[#E8E8EA] text-[14px] text-[#111113]"
          >
            加入书签
          </button>
        </div>
      </BottomSheet>

      {/* 全文搜索面板 */}
      <BottomSheet open={searchOpen} onClose={() => setSearchOpen(false)} title="全文搜索">
        <div className="space-y-3">
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="输入关键词在全书正文中查找..."
            autoFocus
            className="w-full h-[44px] px-4 rounded-full bg-[#F2F2F3] text-[14px] text-[#111113]"
          />
          {searchQuery.trim() && (
            <div className="max-h-[45vh] overflow-y-auto divide-y divide-[#F0F0F1]">
              {searchMatches.length === 0 ? (
                <div className="py-8 text-center text-[13px] text-[#B0B0B6]">未找到匹配内容</div>
              ) : (
                searchMatches.map((m, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      if (ext.turnMode === 'scroll') jumpToChapterStart(m.chapterId);
                      else goToPage(m.pageIdx);
                      setSearchOpen(false);
                    }}
                    className="w-full py-3 text-left hover:bg-[#FAFAFB]"
                  >
                    <div className="text-[12px] text-[#8A8A92] tabular-nums">
                      {m.chapterTitle} · 第 {m.pageIdx + 1} 页
                    </div>
                    <div className="mt-1 text-[13px] text-[#111113] line-clamp-2">{m.snippet}</div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* 划词添加笔记弹窗 */}
      <BottomSheet
        open={selectionNoteOpen}
        onClose={() => {
          setSelectionNoteOpen(false);
          setSelectionMenu(null);
        }}
        title="添加阅读笔记"
      >
        <div className="space-y-3">
          {selectionMenu && (
            <div className="p-3 rounded-[10px] bg-[#F5F5F6] text-[12px] text-[#55555E] line-clamp-3">
              “{selectionMenu.text}”
            </div>
          )}
          <textarea
            rows={3}
            value={selectionNoteDraft}
            onChange={(e) => setSelectionNoteDraft(e.target.value)}
            placeholder="写下你的想法（可留空直接保存划线引文）..."
            className="w-full p-3 rounded-[10px] border border-[#E8E8EA] text-[13px] text-[#111113]"
          />
          <button
            type="button"
            onClick={async () => {
              if (!selectionMenu) return;
              await saveNote({
                id: uid('note'),
                bookId: book.id,
                chapterId: selectionMenu.chapterId,
                quote: selectionMenu.text,
                content: selectionNoteDraft.trim() || selectionMenu.text,
                createdAt: Date.now(),
              });
              setSelectionNoteOpen(false);
              setSelectionMenu(null);
              showToast('已保存阅读笔记');
            }}
            className="w-full h-[44px] rounded-full bg-[#111113] text-white text-[14px] font-semibold"
          >
            保存笔记
          </button>
        </div>
      </BottomSheet>

      {/* 有未完成草稿时提示是否接着上次续写 */}
      <ConfirmDialog
        open={resumeDraftConfirmOpen}
        title="检测到未完成的续写草稿"
        description={`第 ${nextChapterNumber} 章已有 ${countWords(
          nextChapterDraft?.content || ''
        )} 字草稿，是否接着上次续写？`}
        confirmLabel="接着上次续写"
        cancelLabel="重新开始"
        onConfirm={() => {
          setResumeDraftConfirmOpen(false);
          setResumeDraftChoice(true);
          setContinueSheetOpen(true);
        }}
        onCancel={async () => {
          if (nextChapterDraft) {
            await deleteDraft(nextChapterDraft.id);
          }
          setResumeDraftConfirmOpen(false);
          setResumeDraftChoice(false);
          setContinueSheetOpen(true);
        }}
      />

      {lastBookChapter && (
        <ContinueGenerateSheet
          open={continueSheetOpen}
          book={book}
          lastChapter={lastBookChapter}
          allBookChapters={bookChapters}
          nextChapterNumber={nextChapterNumber}
          initialDraft={nextChapterDraft}
          resumeFromDraft={resumeDraftChoice}
          onClose={() => setContinueSheetOpen(false)}
          onOpenApiConfig={onOpenApiConfig}
          onStreamingChange={setLiveAppend}
          onCompleted={(newChap) => {
            setContinueSheetOpen(false);
            setPendingJumpChapterId(newChap.id);
          }}
        />
      )}

      {/* 阅读器右下角极简音乐迷你胶囊 */}
      {hasMusicSession && musicTrack && settings.readerShowMusicCapsule !== false && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            bumpMusicActivity();
          }}
          style={{
            backgroundColor: isDark ? 'rgba(24, 24, 28, 0.9)' : 'rgba(255, 255, 255, 0.92)',
            borderColor: resolvedBorderColor,
            color: resolvedTextColor,
          }}
          className={`fixed right-[12px] bottom-[calc(24px+env(safe-area-inset-bottom))] z-30 h-[40px] max-w-[196px] pl-[7px] pr-[8px] rounded-full border backdrop-blur-[8px] flex items-center gap-2 transition-opacity duration-300 ${
            controlsVisible ? 'translate-y-[-104px]' : 'translate-y-0'
          } ${musicCapsuleDimmed ? 'opacity-[0.55]' : 'opacity-[0.92]'}`}
        >
          <button
            type="button"
            onClick={() => setFullPlayerOpen(true)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left"
            aria-label="打开完整音乐播放器"
          >
            <div
              className={`w-[26px] h-[26px] rounded-full overflow-hidden shrink-0 flex items-center justify-center border border-black/10 animate-music-spin ${
                !musicPlaying ? '[animation-play-state:paused]' : ''
              }`}
            >
              {musicTrack.coverImageId || musicTrack.coverUrl ? (
                <BlobImage
                  imageId={musicTrack.coverImageId}
                  srcFallback={musicTrack.coverUrl}
                  variant="thumb"
                  lazy={false}
                  alt={musicTrack.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Music2 className="w-3 h-3 stroke-[1.75]" />
              )}
            </div>
            <span className="text-[12px] font-medium truncate">{musicTrack.title}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleMusicPlay()}
            aria-label={musicPlaying ? '暂停音乐' : '播放音乐'}
            className="w-[26px] h-[26px] rounded-full flex items-center justify-center shrink-0 pressable"
          >
            {musicPlaying ? (
              <Pause className="w-3.5 h-3.5 stroke-[2]" />
            ) : (
              <Play className="w-3.5 h-3.5 stroke-[2] translate-x-[0.5px]" />
            )}
          </button>
        </div>
      )}
    </div>
  );
};
