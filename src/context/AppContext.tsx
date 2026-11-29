import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { dbApi, runStartupMigration } from '../db/indexedDb';
import {
  AiPersonaSetting,
  ApiProfile,
  AppearanceScheme,
  AppSettings,
  Book,
  BookGroup,
  BookList,
  Bookmark,
  BookProgress,
  BookReview,
  Chapter,
  ChapterSegComments,
  CharacterCard,
  CoverItem,
  DailyStatRecord,
  GenerationDraft,
  GenerationLog,
  PromptTemplate,
  ReaderFontItem,
  ReaderHighlight,
  ReadingNote,
  ReadingSession,
  ReadingSpeedInfo,
  UsageRecord,
  Volume,
  WorldBook,
  WritingStyle,
} from '../types/models';
import { createDefaultAiPersonaSetting } from '../utils/aiPersona';
import { isHeartbeatFrozen } from '../utils/bgKeepAlive';
import { sortWorldBooks } from '../utils/worldbook';
import {
  normalizeAllChaptersSequence,
  normalizeBookChapterOrders,
  stripLeadingChapterPrefix,
} from '../utils/chapter';
import { countWords, toDateKey, uid } from '../utils/format';
import { preloadStoredReaderFonts } from '../utils/readerFonts';
import { computeBookWordIndex, computeReadingSpeed } from '../utils/readingStats';
import {
  broadcastSyncEvent,
  CURRENT_TAB_ID,
  getActiveDefaultProfile,
  getStorageEstimate,
  loadApiProfiles,
  loadAppSettings,
  loadProxyPrefix,
  requestPersistentStorage,
  saveApiProfiles,
  saveAppSettings,
  saveProxyPrefix,
  StorageEstimateInfo,
} from '../utils/storage';
import { scheduleLegacyImageIdleMigration } from '../utils/image';
import { applyAppearanceSchemeToRoot, BUILTIN_DEFAULT_SCHEME, preloadImage } from '../utils/theme';

interface AppContextValue {
  loading: boolean;
  bootProgress: number;
  bootStage: string;
  books: Book[];
  volumes: Volume[];
  chapters: Chapter[];
  characters: CharacterCard[];
  worldBooks: WorldBook[];
  aiPersona: AiPersonaSetting;
  styles: WritingStyle[];
  appearanceSchemes: AppearanceScheme[];
  activeScheme: AppearanceScheme;
  covers: CoverItem[];
  drafts: GenerationDraft[];
  interruptedDraft: GenerationDraft | null;
  bgCompletedNotice: {
    bookId: string;
    bookTitle: string;
    chapterId?: string;
    chapterNumber: number;
    wordsCount: number;
    durationMs: number;
    isContinue?: boolean;
  } | null;
  sessions: ReadingSession[];
  bookProgresses: BookProgress[];
  dailyStats: DailyStatRecord[];
  readingSpeedInfo: ReadingSpeedInfo;
  notes: ReadingNote[];
  highlights: ReaderHighlight[];
  readerFonts: ReaderFontItem[];
  bookmarks: Bookmark[];
  segComments: ChapterSegComments[];
  reviews: BookReview[];
  groups: BookGroup[];
  lists: BookList[];
  templates: PromptTemplate[];
  logs: GenerationLog[];
  usageRecords: UsageRecord[];

  apiProfiles: ApiProfile[];
  proxyPrefix: string;
  activeApiProfile: ApiProfile | undefined;
  serverAiAvailable: boolean;
  hasAnyAi: boolean;
  settings: AppSettings;
  storageEstimate: StorageEstimateInfo;

  toastMessage: string | null;
  toastAction: { label: string; onClick: () => void } | null;
  showToast: (msg: string, opts?: { durationMs?: number; action?: { label: string; onClick: () => void } }) => void;
  dismissToast: () => void;

  reloadAll: () => Promise<void>;
  refreshStorageEstimate: () => Promise<void>;
  requestPersistence: () => Promise<boolean>;
  refreshServerAiStatus: () => Promise<boolean>;
  updateSettings: (patch: Partial<AppSettings>) => void;
  setApiProfiles: (next: ApiProfile[]) => void;
  setProxyPrefix: (prefix: string) => void;

  // Book & Chapter & Character actions
  saveBook: (book: Book) => Promise<void>;
  deleteBook: (bookId: string) => Promise<void>;
  saveVolume: (volume: Volume) => Promise<void>;
  deleteVolume: (volumeId: string) => Promise<void>;
  saveChapter: (chapter: Chapter, opts?: { checkConflict?: boolean; expectedUpdatedAt?: number }) => Promise<void>;
  insertChapterAfter: (afterChapterId: string | null, newChapter: Chapter) => Promise<void>;
  reorderBookChapters: (bookId: string, orderedIds: string[]) => Promise<void>;
  deleteChapter: (chapterId: string) => Promise<void>;
  saveCharacter: (char: CharacterCard) => Promise<void>;
  deleteCharacter: (charId: string) => Promise<void>;

  // Writing Style actions
  saveStyle: (style: WritingStyle) => Promise<void>;
  deleteStyle: (styleId: string) => Promise<void>;
  setDefaultStyle: (styleId: string | null) => Promise<void>;

  // Cover Gallery actions
  saveCover: (cover: CoverItem) => Promise<void>;
  deleteCover: (coverId: string) => Promise<void>;

  // Draft recovery & background generation actions
  saveDraft: (draft: GenerationDraft) => Promise<void>;
  deleteDraft: (draftId: string) => Promise<void>;
  markDraftLive: (draftId: string, live: boolean) => void;
  dismissInterruptedDraft: () => void;
  setBgCompletedNotice: (
    notice: {
      bookId: string;
      bookTitle: string;
      chapterId?: string;
      chapterNumber: number;
      wordsCount: number;
      durationMs: number;
      isContinue?: boolean;
    } | null
  ) => void;

  // WorldBooks & AI Persona actions
  saveWorldBook: (wb: WorldBook) => Promise<void>;
  deleteWorldBook: (wbId: string) => Promise<void>;
  saveAiPersona: (setting: AiPersonaSetting) => Promise<void>;
  resetAiPersonaWithUndo: () => Promise<void>;

  // Appearance Scheme actions
  saveAppearanceScheme: (scheme: AppearanceScheme) => Promise<void>;
  deleteAppearanceScheme: (schemeId: string) => Promise<void>;
  applyAppearanceScheme: (scheme: AppearanceScheme) => Promise<void>;

  // Reader Fonts & Highlights
  saveReaderFont: (font: ReaderFontItem) => Promise<void>;
  deleteReaderFont: (fontId: string) => Promise<void>;
  saveHighlight: (highlight: ReaderHighlight) => Promise<void>;
  deleteHighlight: (id: string) => Promise<void>;

  // Reading tracking
  recordReadingProgress: (params: {
    bookId: string;
    chapterId: string;
    page: number;
    currentOffset: number;
    totalWords: number;
    progressRatio?: number;
    sessionId?: string;
    sessionStartAt?: number;
    sessionEndAt?: number;
    deltaSeconds: number;
    markFinished?: boolean;
  }) => Promise<void>;

  // Notes, Bookmarks, Reviews, Groups, Lists, Templates, Logs, Usage
  saveNote: (note: ReadingNote) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  saveBookmark: (bm: Bookmark) => Promise<void>;
  deleteBookmark: (id: string) => Promise<void>;
  saveSegComments: (record: ChapterSegComments) => Promise<void>;
  deleteChapterSegComments: (chapterId: string) => Promise<void>;
  saveReview: (review: BookReview) => Promise<void>;
  deleteReview: (id: string) => Promise<void>;
  saveGroup: (group: BookGroup) => Promise<void>;
  deleteGroup: (id: string) => Promise<void>;
  saveList: (list: BookList) => Promise<void>;
  deleteList: (id: string) => Promise<void>;
  saveTemplate: (tpl: PromptTemplate) => Promise<void>;
  deleteTemplate: (id: string) => Promise<void>;
  addGenerationLog: (log: GenerationLog) => Promise<void>;
  addUsageRecord: (record: UsageRecord) => Promise<void>;
  clearUsageRecords: () => Promise<void>;
  clearCacheOnly: () => Promise<void>;
  clearAllData: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [bootProgress, setBootProgress] = useState(0);
  const [bootStage, setBootStage] = useState('正在准备字体…');
  const [books, setBooks] = useState<Book[]>([]);
  const [volumes, setVolumes] = useState<Volume[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [characters, setCharacters] = useState<CharacterCard[]>([]);
  const [worldBooks, setWorldBooks] = useState<WorldBook[]>([]);
  const [aiPersona, setAiPersona] = useState<AiPersonaSetting>(() => createDefaultAiPersonaSetting());
  const [styles, setStyles] = useState<WritingStyle[]>([]);
  const [appearanceSchemes, setAppearanceSchemes] = useState<AppearanceScheme[]>([
    BUILTIN_DEFAULT_SCHEME,
  ]);
  const [covers, setCovers] = useState<CoverItem[]>([]);
  const [drafts, setDrafts] = useState<GenerationDraft[]>([]);
  const [interruptedDraft, setInterruptedDraft] = useState<GenerationDraft | null>(null);
  const [bgCompletedNotice, setBgCompletedNotice] = useState<{
    bookId: string;
    bookTitle: string;
    chapterId?: string;
    chapterNumber: number;
    wordsCount: number;
    durationMs: number;
    isContinue?: boolean;
  } | null>(null);
  const [sessions, setSessions] = useState<ReadingSession[]>([]);
  const [bookProgresses, setBookProgresses] = useState<BookProgress[]>([]);
  const [dailyStats, setDailyStats] = useState<DailyStatRecord[]>([]);
  const [notes, setNotes] = useState<ReadingNote[]>([]);
  const [highlights, setHighlights] = useState<ReaderHighlight[]>([]);
  const [readerFonts, setReaderFonts] = useState<ReaderFontItem[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [segComments, setSegComments] = useState<ChapterSegComments[]>([]);
  const [reviews, setReviews] = useState<BookReview[]>([]);
  const [groups, setGroups] = useState<BookGroup[]>([]);
  const [lists, setLists] = useState<BookList[]>([]);
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [logs, setLogs] = useState<GenerationLog[]>([]);
  const [usageRecords, setUsageRecords] = useState<UsageRecord[]>([]);

  const [apiProfiles, setApiProfilesState] = useState<ApiProfile[]>(() => loadApiProfiles());
  const [proxyPrefix, setProxyPrefixState] = useState<string>(() => loadProxyPrefix());
  const [settings, setSettingsState] = useState<AppSettings>(() => loadAppSettings());
  const [serverAiAvailable, setServerAiAvailable] = useState(false);
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimateInfo>({
    usage: 0,
    quota: 0,
    ratio: 0,
    persisted: false,
    supported: false,
  });

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastAction, setToastAction] = useState<{ label: string; onClick: () => void } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const crossTabUpdatedMapRef = useRef<Record<string, number>>({});
  const liveGeneratingDraftIdsRef = useRef<Set<string>>(new Set());
  const dismissedInterruptedIdsRef = useRef<Set<string>>(new Set());

  // 最新快照 refs，防止高频阅读落盘与章节保存发生闭包陈旧覆盖
  const booksRef = useRef<Book[]>(books);
  const chaptersRef = useRef<Chapter[]>(chapters);
  const bookProgressesRef = useRef<BookProgress[]>(bookProgresses);
  const sessionsRef = useRef<ReadingSession[]>(sessions);
  const dailyStatsRef = useRef<DailyStatRecord[]>(dailyStats);
  booksRef.current = books;
  chaptersRef.current = chapters;
  bookProgressesRef.current = bookProgresses;
  sessionsRef.current = sessions;
  dailyStatsRef.current = dailyStats;

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToastMessage(null);
    setToastAction(null);
  }, []);

  const showToast = useCallback(
    (msg: string, opts?: { durationMs?: number; action?: { label: string; onClick: () => void } }) => {
      setToastMessage(msg);
      setToastAction(opts?.action || null);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setToastMessage(null);
        setToastAction(null);
      }, opts?.durationMs ?? 2500);
    },
    []
  );

  const sortStyles = (list: WritingStyle[]) =>
    [...list].sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });

  const sortSchemes = (list: AppearanceScheme[]) =>
    [...list].sort((a, b) => {
      if (a.isBuiltin !== b.isBuiltin) return a.isBuiltin ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });

  const sortCovers = (list: CoverItem[]) =>
    [...list].sort((a, b) => {
      if (a.isPreset !== b.isPreset) return a.isPreset ? 1 : -1;
      return b.createdAt - a.createdAt;
    });

  const refreshStorageEstimate = useCallback(async () => {
    const info = await getStorageEstimate();
    setStorageEstimate(info);
  }, []);

  const requestPersistence = useCallback(async () => {
    const ok = await requestPersistentStorage();
    await refreshStorageEstimate();
    return ok;
  }, [refreshStorageEstimate]);

  const refreshServerAiStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/status');
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || !ct.includes('application/json')) {
        setServerAiAvailable(false);
        return false;
      }
      const text = await res.text();
      if (!text.trim() || text.trim().startsWith('<')) {
        setServerAiAvailable(false);
        return false;
      }
      const data = JSON.parse(text);
      const ok = Boolean(data?.configured);
      setServerAiAvailable(ok);
      return ok;
    } catch {
      setServerAiAvailable(false);
      return false;
    }
  }, []);

  const reloadAll = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setBootProgress(2);
      setBootStage('正在准备字体…');
    }
    try {
      // 1. 字体系统就绪（15%）
      let loadedFonts: ReaderFontItem[] = [];
      try {
        const fontReadyPromise =
          typeof document !== 'undefined' && document.fonts?.ready
            ? document.fonts.ready.catch(() => undefined)
            : Promise.resolve();
        const [fnt] = await Promise.all([preloadStoredReaderFonts(), fontReadyPromise]);
        loadedFonts = fnt;
      } catch {
        // 字体异常不阻断启动
      }
      if (!silent) {
        setBootProgress(15);
        setBootStage('正在打开书库…');
      }

      // 2. IndexedDB 初始化与旧库静默迁移（25% -> 40%）
      try {
        await dbApi.ensureReady();
        await runStartupMigration();
      } catch {
        // 降级继续
      }
      if (!silent) {
        setBootProgress(40);
        setBootStage('正在应用外观…');
      }

      // 3. 本地设置、外观方案与主题 CSS 变量注入（15% -> 55%）
      const loadedProfiles = loadApiProfiles();
      const loadedProxy = loadProxyPrefix();
      const loadedSettings = loadAppSettings();
      setApiProfilesState(loadedProfiles);
      setProxyPrefixState(loadedProxy);
      setSettingsState(loadedSettings);

      const [sch, persona] = await Promise.all([
        dbApi.getAppearanceSchemes().catch(() => [BUILTIN_DEFAULT_SCHEME]),
        dbApi.getAiPersona().catch(() => createDefaultAiPersonaSetting()),
      ]);
      const matchedScheme =
        sch.find((s) => s.id === loadedSettings.activeSchemeId) ||
        sch.find((s) => s.id === BUILTIN_DEFAULT_SCHEME.id) ||
        BUILTIN_DEFAULT_SCHEME;
      applyAppearanceSchemeToRoot(matchedScheme);

      if (!silent) {
        setBootProgress(55);
        setBootStage('正在读取书架…');
      }

      // 4. 核心书架、章节、统计与阅读数据读取（25% -> 80%）
      const [b, v, c, ch, wbs, st, cov, drf, s, bp, ds, n, hl, bm, sc, r, g, l, t, lg, u] =
        await Promise.all([
          dbApi.getBooks(),
          dbApi.getVolumes(),
          dbApi.getChapters(),
          dbApi.getCharacters(),
          dbApi.getWorldBooks(),
          dbApi.getStyles(),
          dbApi.getCovers(),
          dbApi.getDrafts(),
          dbApi.getSessions(),
          dbApi.getBookProgresses(),
          dbApi.getDailyStats(),
          dbApi.getNotes(),
          dbApi.getHighlights(),
          dbApi.getBookmarks(),
          dbApi.getSegComments().catch(() => []),
          dbApi.getReviews(),
          dbApi.getGroups(),
          dbApi.getLists(),
          dbApi.getTemplates(),
          dbApi.getLogs(),
          dbApi.getUsageRecords(),
        ]);

      if (!silent) {
        setBootProgress(80);
        setBootStage('正在加载封面…');
      }

      // 将存量 0-based 或断号章节规范化为从 1 开始的连续序号
      const { normalized: normChapters, changedChapters } = normalizeAllChaptersSequence(c);
      if (changedChapters.length > 0) {
        void dbApi.bulkSaveChapters(changedChapters);
      }

      // 规范化草稿：补充 targetOrder，且同一 (bookId, targetOrder) 仅保留最新 1 条
      const draftByKey = new Map<string, GenerationDraft>();
      const staleDraftIds: string[] = [];
      for (const d of [...drf].sort((a, x) => x.updatedAt - a.updatedAt)) {
        const order = Math.max(1, d.targetOrder ?? d.chapterNumber ?? 1);
        const key = `${d.bookId}::${order}`;
        if (!draftByKey.has(key)) {
          draftByKey.set(key, { ...d, targetOrder: order, chapterNumber: order });
        } else {
          staleDraftIds.push(d.id);
        }
      }
      if (staleDraftIds.length > 0) {
        void Promise.all(staleDraftIds.map((id) => dbApi.deleteDraft(id)));
      }
      const uniqueDrafts = Array.from(draftByKey.values()).sort((a, x) => x.updatedAt - a.updatedAt);
      const sortedBooks = b.sort((a, x) => (x.lastReadAt || x.updatedAt) - (a.lastReadAt || a.updatedAt));

      // 5. 预加载首批（最多 8 本）书籍封面（15% -> 95%）
      if (!silent) {
        const topBooks = sortedBooks.slice(0, 8);
        if (topBooks.length > 0) {
          const coverMap = new Map(cov.map((item) => [item.id, item]));
          let doneCount = 0;
          await Promise.all(
            topBooks.map(async (bk) => {
              try {
                const galleryItem =
                  bk.coverType === 'gallery' && bk.coverRef ? coverMap.get(bk.coverRef) : undefined;
                const imgId = bk.coverImageId || galleryItem?.imageId;
                const directSrc = bk.coverDataUrl || bk.coverUrl || galleryItem?.dataUrl || galleryItem?.url;
                if (imgId) {
                  const stored = await dbApi.getImage(imgId);
                  const blob = stored?.thumbBlob || stored?.fullBlob;
                  if (blob) {
                    const objUrl = URL.createObjectURL(blob);
                    await preloadImage(objUrl, 1800).catch(() => false);
                    URL.revokeObjectURL(objUrl);
                  }
                } else if (directSrc && !directSrc.startsWith('data:')) {
                  await preloadImage(directSrc, 1800).catch(() => false);
                }
              } catch {
                // 单张封面预加载失败静默忽略
              } finally {
                doneCount += 1;
                setBootProgress(80 + Math.round((doneCount / topBooks.length) * 15));
              }
            })
          );
        }
        setBootProgress(95);
        setBootStage('即将就绪…');
      }

      booksRef.current = sortedBooks;
      chaptersRef.current = normChapters;
      sessionsRef.current = s;
      bookProgressesRef.current = bp;
      dailyStatsRef.current = ds;
      setBooks(sortedBooks);
      setVolumes(v.sort((a, x) => a.order - x.order));
      setChapters(normChapters);
      setCharacters(ch);
      setWorldBooks(sortWorldBooks(wbs));
      setAiPersona(persona);
      setStyles(sortStyles(st));
      setAppearanceSchemes(sortSchemes(sch));
      setCovers(sortCovers(cov));
      setDrafts(uniqueDrafts);
      setSessions(s);
      setBookProgresses(bp);
      setDailyStats(ds);
      setNotes(n.sort((a, x) => x.createdAt - a.createdAt));
      setHighlights(hl.sort((a, x) => x.createdAt - a.createdAt));
      setReaderFonts(loadedFonts.sort((a, x) => x.createdAt - a.createdAt));
      setBookmarks(bm.sort((a, x) => x.createdAt - a.createdAt));
      setSegComments(sc);
      setReviews(r.sort((a, x) => x.updatedAt - a.updatedAt));
      setGroups(g.sort((a, x) => a.order - x.order));
      setLists(l.sort((a, x) => a.createdAt - x.createdAt));
      setTemplates(t.sort((a, x) => a.createdAt - x.createdAt));
      setLogs(lg.sort((a, x) => x.createdAt - a.createdAt));
      setUsageRecords(u.sort((a, x) => x.timestamp - a.timestamp));
      void refreshStorageEstimate();
    } finally {
      if (!silent) setLoading(false);
    }
  }, [refreshStorageEstimate]);

  const legacyMigratedRef = useRef(false);

  useEffect(() => {
    void reloadAll().then(() => {
      if (!legacyMigratedRef.current) {
        legacyMigratedRef.current = true;
        scheduleLegacyImageIdleMigration(() => {
          void reloadAll(true);
        });
      }
    });
    void requestPersistence();
    void refreshServerAiStatus();
  }, [reloadAll, requestPersistence, refreshServerAiStatus]);

  // 多标签页同步：BroadcastChannel + localStorage storage 事件
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('mielle-sync');
        channel.onmessage = (ev) => {
          const msg = ev.data;
          if (!msg || msg.senderTabId === CURRENT_TAB_ID) return;
          if (msg.type === 'db-updated') {
            if (msg.id) {
              crossTabUpdatedMapRef.current[msg.id] = msg.ts || Date.now();
            }
            void reloadAll(true);
          } else if (msg.type === 'settings-updated') {
            setApiProfilesState(loadApiProfiles());
            setProxyPrefixState(loadProxyPrefix());
            setSettingsState(loadAppSettings());
          }
        };
      } catch {
        // ignore
      }
    }

    const onStorage = (e: StorageEvent) => {
      if (!e.key || !e.key.startsWith('mielle:')) return;
      setApiProfilesState(loadApiProfiles());
      setProxyPrefixState(loadProxyPrefix());
      setSettingsState(loadAppSettings());
    };
    const onProfilesSynced = () => {
      setApiProfilesState(loadApiProfiles());
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('mielle:profiles-synced', onProfilesSynced);

    return () => {
      channel?.close();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('mielle:profiles-synced', onProfilesSynced);
    };
  }, [reloadAll]);

  // 崩溃/冻结恢复：启动时与页面切回前台时扫描状态为 generating 且超过 60s 未更新或心跳冻结 >30s 的草稿
  const scanInterruptedDrafts = useCallback(() => {
    const now = Date.now();
    const stuck = drafts.find((d) => {
      if (d.status !== 'generating') return false;
      if (dismissedInterruptedIdsRef.current.has(d.id)) return false;
      const isLive = liveGeneratingDraftIdsRef.current.has(d.id);
      const stale = now - d.updatedAt > 60_000;
      const frozen = isHeartbeatFrozen(d.id, 30_000);
      if (isLive) {
        return stale && frozen;
      }
      return stale || frozen || true;
    });
    if (stuck) {
      setInterruptedDraft(stuck);
    }
  }, [drafts]);

  useEffect(() => {
    if (loading) return;
    scanInterruptedDrafts();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        scanInterruptedDrafts();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [loading, scanInterruptedDrafts]);

  const activeScheme = useMemo(
    () =>
      appearanceSchemes.find((s) => s.id === settings.activeSchemeId) ||
      appearanceSchemes.find((s) => s.id === BUILTIN_DEFAULT_SCHEME.id) ||
      BUILTIN_DEFAULT_SCHEME,
    [appearanceSchemes, settings.activeSchemeId]
  );

  // 将当前启用外观方案的 CSS 变量实时注入 :root
  useEffect(() => {
    applyAppearanceSchemeToRoot(activeScheme);
  }, [activeScheme]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettingsState((prev) => {
      const next: AppSettings = {
        ...prev,
        ...patch,
        githubSync: patch.githubSync
          ? { ...prev.githubSync, ...patch.githubSync }
          : prev.githubSync,
      };
      saveAppSettings(next);
      broadcastSyncEvent({ type: 'settings-updated' });
      return next;
    });
  }, []);

  const setApiProfiles = useCallback((next: ApiProfile[]) => {
    setApiProfilesState(next);
    saveApiProfiles(next);
    broadcastSyncEvent({ type: 'settings-updated' });
  }, []);

  const setProxyPrefix = useCallback((prefix: string) => {
    setProxyPrefixState(prefix);
    saveProxyPrefix(prefix);
    broadcastSyncEvent({ type: 'settings-updated' });
  }, []);

  const saveBook = useCallback(async (book: Book) => {
    await dbApi.saveBook(book);
    const exists = booksRef.current.some((b) => b.id === book.id);
    const next = (
      exists ? booksRef.current.map((b) => (b.id === book.id ? book : b)) : [book, ...booksRef.current]
    ).sort((a, b) => (b.lastReadAt || b.updatedAt) - (a.lastReadAt || a.updatedAt));
    booksRef.current = next;
    setBooks(next);
    broadcastSyncEvent({ type: 'db-updated', store: 'books', id: book.id });
    void refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  const deleteBook = useCallback(async (bookId: string) => {
    await dbApi.deleteBookCascade(bookId);
    booksRef.current = booksRef.current.filter((b) => b.id !== bookId);
    setBooks(booksRef.current);
    setVolumes((prev) => prev.filter((v) => v.bookId !== bookId));
    chaptersRef.current = chaptersRef.current.filter((c) => c.bookId !== bookId);
    setChapters(chaptersRef.current);
    setDrafts((prev) => prev.filter((d) => d.bookId !== bookId));
    bookProgressesRef.current = bookProgressesRef.current.filter((p) => p.bookId !== bookId);
    setBookProgresses(bookProgressesRef.current);
    sessionsRef.current = sessionsRef.current.filter((s) => s.bookId !== bookId);
    setSessions(sessionsRef.current);
    dailyStatsRef.current = dailyStatsRef.current
      .map((ds) => {
        if (!ds.books.some((b) => b.bookId === bookId)) return ds;
        const nextBooks = ds.books.filter((b) => b.bookId !== bookId);
        return {
          ...ds,
          books: nextBooks,
          seconds: nextBooks.reduce((acc, b) => acc + (b.seconds || 0), 0),
          words: nextBooks.reduce((acc, b) => acc + (b.words || 0), 0),
        };
      })
      .filter((ds) => ds.books.length > 0);
    setDailyStats(dailyStatsRef.current);
    setCharacters((prev) =>
      prev.map((c) =>
        c.linkedBookIds.includes(bookId)
          ? { ...c, linkedBookIds: c.linkedBookIds.filter((id) => id !== bookId) }
          : c
      )
    );
    setNotes((prev) => prev.filter((n) => n.bookId !== bookId));
    setHighlights((prev) => prev.filter((h) => h.bookId !== bookId));
    setBookmarks((prev) => prev.filter((b) => b.bookId !== bookId));
    setSegComments((prev) => prev.filter((sc) => sc.bookId !== bookId));
    setReviews((prev) => prev.filter((r) => r.bookId !== bookId));
    broadcastSyncEvent({ type: 'db-updated', store: 'books', id: bookId });
    void refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  const saveVolume = useCallback(async (volume: Volume) => {
    await dbApi.saveVolume(volume);
    setVolumes((prev) => {
      const exists = prev.some((v) => v.id === volume.id);
      const next = exists ? prev.map((v) => (v.id === volume.id ? volume : v)) : [...prev, volume];
      return next.sort((a, b) => a.order - b.order);
    });
    broadcastSyncEvent({ type: 'db-updated', store: 'volumes', id: volume.id });
  }, []);

  const deleteVolume = useCallback(async (volumeId: string) => {
    await dbApi.deleteVolume(volumeId);
    setVolumes((prev) => prev.filter((v) => v.id !== volumeId));
    broadcastSyncEvent({ type: 'db-updated', store: 'volumes', id: volumeId });
  }, []);

  const saveChapter = useCallback(
    async (chapter: Chapter, opts?: { checkConflict?: boolean; expectedUpdatedAt?: number }) => {
      if (opts?.checkConflict && opts.expectedUpdatedAt) {
        const remoteTs = crossTabUpdatedMapRef.current[chapter.id];
        if (remoteTs && remoteTs > opts.expectedUpdatedAt) {
          const allDbBooks = await dbApi.getBooks();
          const allDbChaps = await dbApi.getChapters();
          const remoteChap = allDbChaps.find((c) => c.id === chapter.id);
          const ownerBook = allDbBooks.find((b) => b.id === chapter.bookId);
          if (remoteChap && remoteChap.content !== chapter.content && ownerBook) {
            const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false }).replace(/:/g, '');
            const conflictBookId = uid('book');
            const conflictBook: Book = {
              ...ownerBook,
              id: conflictBookId,
              title: `${ownerBook.title}-冲突副本-${stamp}`,
              updatedAt: Date.now(),
              createdAt: Date.now(),
            };
            const conflictChap: Chapter = {
              ...chapter,
              id: uid('chap'),
              bookId: conflictBookId,
              wordCount: countWords(chapter.content),
              updatedAt: Date.now(),
            };
            await dbApi.saveBook(conflictBook);
            await dbApi.saveChapter(conflictChap);
            setBooks((prev) => [conflictBook, ...prev]);
            setChapters((prev) => [...prev, conflictChap]);
            delete crossTabUpdatedMapRef.current[chapter.id];
            showToast(`检测到多标签编辑冲突，已另存为「${conflictBook.title}」`);
            broadcastSyncEvent({ type: 'db-updated', store: 'books', id: conflictBookId });
            return;
          }
        }
      }

      const syncBookProgressAfterChapterChange = async (
        targetBookId: string,
        nextAllChapters: Chapter[],
        deletedChapId?: string
      ) => {
        const bookChaps = nextAllChapters.filter((c) => c.bookId === targetBookId);
        const { totalWords } = computeBookWordIndex(bookChaps);
        const existingBp = bookProgressesRef.current.find((p) => p.bookId === targetBookId);
        const targetBook = booksRef.current.find((b) => b.id === targetBookId);
        if (!existingBp && !targetBook) return;

        if (existingBp) {
          const clampedWordsMax = totalWords > 0 ? Math.min(totalWords, existingBp.wordsReadMax) : 0;
          const clampedOffset = totalWords > 0 ? Math.min(totalWords, existingBp.currentOffset) : 0;
          const nextPercent =
            totalWords > 0 ? Number(((clampedWordsMax / totalWords) * 100).toFixed(1)) : 0;
          const nextChapterId =
            deletedChapId && existingBp.currentChapterId === deletedChapId
              ? bookChaps[0]?.id
              : existingBp.currentChapterId;
          const nextBp: BookProgress = {
            ...existingBp,
            currentChapterId: nextChapterId,
            currentOffset: clampedOffset,
            wordsReadMax: clampedWordsMax,
            totalWords,
            percent: nextPercent,
          };
          await dbApi.saveBookProgress(nextBp);
          bookProgressesRef.current = bookProgressesRef.current.map((p) =>
            p.bookId === targetBookId ? nextBp : p
          );
          setBookProgresses(bookProgressesRef.current);

          if (targetBook) {
            const nextBook: Book = {
              ...targetBook,
              currentChapterId: nextChapterId,
              currentProgressRatio: nextPercent / 100,
              status:
                totalWords === 0 && targetBook.status === 'finished'
                  ? 'unread'
                  : nextPercent < 99 && targetBook.status === 'finished'
                  ? 'reading'
                  : targetBook.status,
              finishedAt: nextPercent >= 99 ? targetBook.finishedAt : undefined,
            };
            await dbApi.saveBook(nextBook);
            booksRef.current = booksRef.current.map((b) => (b.id === targetBookId ? nextBook : b));
            setBooks(booksRef.current);
          }
        }
      };

      const normalized: Chapter = {
        ...chapter,
        order: Math.max(1, Math.round(chapter.order || 1)),
        title: stripLeadingChapterPrefix(chapter.title),
        wordCount: countWords(chapter.content),
      };
      await dbApi.saveChapter(normalized);
      const exists = chaptersRef.current.some((c) => c.id === normalized.id);
      const nextChaps = (
        exists
          ? chaptersRef.current.map((c) => (c.id === normalized.id ? normalized : c))
          : [...chaptersRef.current, normalized]
      ).sort((a, b) => a.order - b.order);
      chaptersRef.current = nextChaps;
      setChapters(nextChaps);
      await syncBookProgressAfterChapterChange(normalized.bookId, nextChaps);
      broadcastSyncEvent({ type: 'db-updated', store: 'chapters', id: normalized.id });
    },
    [showToast]
  );

  const insertChapterAfter = useCallback(async (afterChapterId: string | null, newChapter: Chapter) => {
    const bookChaps = chaptersRef.current
      .filter((c) => c.bookId === newChapter.bookId)
      .sort((a, b) => a.order - b.order);
    let insertIdx = bookChaps.length;
    if (afterChapterId) {
      const idx = bookChaps.findIndex((c) => c.id === afterChapterId);
      if (idx >= 0) insertIdx = idx + 1;
    }

    const cleanNew: Chapter = {
      ...newChapter,
      title: stripLeadingChapterPrefix(newChapter.title),
      wordCount: countWords(newChapter.content),
    };
    const mergedBookChaps = [
      ...bookChaps.slice(0, insertIdx),
      cleanNew,
      ...bookChaps.slice(insertIdx),
    ].map((ch, idx) => ({
      ...ch,
      order: idx + 1,
    }));

    await dbApi.bulkSaveChapters(mergedBookChaps);
    const otherChaps = chaptersRef.current.filter((c) => c.bookId !== newChapter.bookId);
    const nextAll = [...otherChaps, ...mergedBookChaps].sort((a, b) => a.order - b.order);
    chaptersRef.current = nextAll;
    setChapters(nextAll);

    const { totalWords } = computeBookWordIndex(mergedBookChaps);
    const existingBp = bookProgressesRef.current.find((p) => p.bookId === newChapter.bookId);
    const targetBook = booksRef.current.find((b) => b.id === newChapter.bookId);
    if (existingBp && targetBook) {
      const nextPercent =
        totalWords > 0
          ? Number(((Math.min(totalWords, existingBp.wordsReadMax) / totalWords) * 100).toFixed(1))
          : 0;
      const nextBp: BookProgress = { ...existingBp, totalWords, percent: nextPercent };
      await dbApi.saveBookProgress(nextBp);
      bookProgressesRef.current = bookProgressesRef.current.map((p) =>
        p.bookId === newChapter.bookId ? nextBp : p
      );
      setBookProgresses(bookProgressesRef.current);
    }
    broadcastSyncEvent({ type: 'db-updated', store: 'chapters', id: cleanNew.id });
  }, []);

  const reorderBookChapters = useCallback(async (bookId: string, orderedIds: string[]) => {
    const bookChaps = chaptersRef.current.filter((c) => c.bookId === bookId);
    const map = new Map(bookChaps.map((c) => [c.id, c]));
    const reordered: Chapter[] = [];
    for (const id of orderedIds) {
      const item = map.get(id);
      if (item) {
        reordered.push(item);
        map.delete(id);
      }
    }
    for (const rest of map.values()) {
      reordered.push(rest);
    }
    const normalized = reordered.map((ch, idx) => ({
      ...ch,
      order: idx + 1,
      updatedAt: ch.order !== idx + 1 ? Date.now() : ch.updatedAt,
    }));
    await dbApi.bulkSaveChapters(normalized);
    const otherChaps = chaptersRef.current.filter((c) => c.bookId !== bookId);
    const nextAll = [...otherChaps, ...normalized].sort((a, b) => a.order - b.order);
    chaptersRef.current = nextAll;
    setChapters(nextAll);
    broadcastSyncEvent({ type: 'db-updated', store: 'chapters' });
  }, []);

  const deleteChapter = useCallback(async (chapterId: string) => {
    const target = chaptersRef.current.find((c) => c.id === chapterId);
    await dbApi.deleteChapter(chapterId);
    await dbApi.deleteSegCommentsByChapter(chapterId);
    setSegComments((prev) => prev.filter((sc) => sc.chapterId !== chapterId));
    const remainingAll = chaptersRef.current.filter((c) => c.id !== chapterId);

    if (target) {
      const rawBookChaps = remainingAll
        .filter((c) => c.bookId === target.bookId)
        .sort((a, b) => a.order - b.order);
      const { normalized: bookChaps, changed } = normalizeBookChapterOrders(rawBookChaps);
      if (changed && bookChaps.length > 0) {
        await dbApi.bulkSaveChapters(bookChaps);
      }
      const nextChaps = [
        ...remainingAll.filter((c) => c.bookId !== target.bookId),
        ...bookChaps,
      ].sort((a, b) => a.order - b.order);
      chaptersRef.current = nextChaps;
      setChapters(nextChaps);

      // 若正在阅读的章节被删除，回退到前序章节或第一残存章
      const fallbackChapterId =
        bookChaps.find((c) => c.order === Math.max(1, target.order - 1))?.id || bookChaps[0]?.id;

      const { totalWords } = computeBookWordIndex(bookChaps);
      const existingBp = bookProgressesRef.current.find((p) => p.bookId === target.bookId);
      const targetBook = booksRef.current.find((b) => b.id === target.bookId);
      if (existingBp) {
        const clampedWordsMax = totalWords > 0 ? Math.min(totalWords, existingBp.wordsReadMax) : 0;
        const clampedOffset = totalWords > 0 ? Math.min(totalWords, existingBp.currentOffset) : 0;
        const nextPercent =
          totalWords > 0 ? Number(((clampedWordsMax / totalWords) * 100).toFixed(1)) : 0;
        const nextChapterId =
          existingBp.currentChapterId === chapterId ? fallbackChapterId : existingBp.currentChapterId;
        const nextBp: BookProgress = {
          ...existingBp,
          currentChapterId: nextChapterId,
          currentOffset: clampedOffset,
          wordsReadMax: clampedWordsMax,
          totalWords,
          percent: nextPercent,
        };
        await dbApi.saveBookProgress(nextBp);
        bookProgressesRef.current = bookProgressesRef.current.map((p) =>
          p.bookId === target.bookId ? nextBp : p
        );
        setBookProgresses(bookProgressesRef.current);
      }
      if (targetBook) {
        const nextRatio = totalWords > 0 ? Math.min(1, (existingBp?.wordsReadMax || 0) / totalWords) : 0;
        const nextBook: Book = {
          ...targetBook,
          currentChapterId:
            targetBook.currentChapterId === chapterId ? fallbackChapterId : targetBook.currentChapterId,
          currentProgressRatio: nextRatio,
          status:
            totalWords === 0 && targetBook.status === 'finished'
              ? 'unread'
              : nextRatio < 0.99 && targetBook.status === 'finished'
              ? 'reading'
              : targetBook.status,
          finishedAt: nextRatio >= 0.99 ? targetBook.finishedAt : undefined,
        };
        await dbApi.saveBook(nextBook);
        booksRef.current = booksRef.current.map((b) => (b.id === target.bookId ? nextBook : b));
        setBooks(booksRef.current);
      }
    } else {
      chaptersRef.current = remainingAll;
      setChapters(remainingAll);
    }
    broadcastSyncEvent({ type: 'db-updated', store: 'chapters', id: chapterId });
  }, []);

  const saveCharacter = useCallback(async (char: CharacterCard) => {
    await dbApi.saveCharacter(char);
    setCharacters((prev) => {
      const exists = prev.some((c) => c.id === char.id);
      return exists ? prev.map((c) => (c.id === char.id ? char : c)) : [char, ...prev];
    });
    broadcastSyncEvent({ type: 'db-updated', store: 'characters', id: char.id });
  }, []);

  const deleteCharacter = useCallback(async (charId: string) => {
    await dbApi.deleteCharacter(charId);
    setCharacters((prev) => prev.filter((c) => c.id !== charId));
    broadcastSyncEvent({ type: 'db-updated', store: 'characters', id: charId });
  }, []);

  const saveStyle = useCallback(async (style: WritingStyle) => {
    if (style.isDefault) {
      await dbApi.setDefaultStyle(null);
    }
    await dbApi.saveStyle(style);
    setStyles((prev) => {
      const base = style.isDefault ? prev.map((s) => ({ ...s, isDefault: false })) : prev;
      const exists = base.some((s) => s.id === style.id);
      const next = exists ? base.map((s) => (s.id === style.id ? style : s)) : [style, ...base];
      return sortStyles(next);
    });
    broadcastSyncEvent({ type: 'db-updated', store: 'styles', id: style.id });
  }, []);

  const deleteStyle = useCallback(async (styleId: string) => {
    await dbApi.deleteStyle(styleId);
    setStyles((prev) => prev.filter((s) => s.id !== styleId));
    broadcastSyncEvent({ type: 'db-updated', store: 'styles', id: styleId });
  }, []);

  const setDefaultStyle = useCallback(async (styleId: string | null) => {
    await dbApi.setDefaultStyle(styleId);
    setStyles((prev) =>
      sortStyles(
        prev.map((s) => ({
          ...s,
          isDefault: styleId !== null && s.id === styleId,
        }))
      )
    );
    broadcastSyncEvent({ type: 'db-updated', store: 'styles' });
  }, []);

  const saveCover = useCallback(async (cover: CoverItem) => {
    await dbApi.saveCover(cover);
    setCovers((prev) => {
      const exists = prev.some((c) => c.id === cover.id);
      const next = exists ? prev.map((c) => (c.id === cover.id ? cover : c)) : [cover, ...prev];
      return sortCovers(next);
    });
    broadcastSyncEvent({ type: 'db-updated', store: 'covers', id: cover.id });
    void refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  const deleteCover = useCallback(async (coverId: string) => {
    await dbApi.deleteCover(coverId);
    setCovers((prev) => prev.filter((c) => c.id !== coverId));
    // 引用该图集封面的书籍自动回退为无封面/占位封面
    setBooks((prev) =>
      prev.map((b) =>
        b.coverType === 'gallery' && b.coverRef === coverId
          ? { ...b, coverType: 'none', coverRef: undefined }
          : b
      )
    );
    const affected = books.filter((b) => b.coverType === 'gallery' && b.coverRef === coverId);
    for (const b of affected) {
      await dbApi.saveBook({
        ...b,
        coverType: 'none',
        coverRef: undefined,
        updatedAt: Date.now(),
      });
    }
    broadcastSyncEvent({ type: 'db-updated', store: 'covers', id: coverId });
    void refreshStorageEstimate();
  }, [books, refreshStorageEstimate]);

  const saveDraft = useCallback(async (draft: GenerationDraft) => {
    const order = Math.max(1, draft.targetOrder ?? draft.chapterNumber ?? 1);
    const normalized: GenerationDraft = {
      ...draft,
      targetOrder: order,
      chapterNumber: order,
    };
    const existingAll = await dbApi.getDrafts();
    const duplicates = existingAll.filter(
      (d) =>
        d.id !== normalized.id &&
        d.bookId === normalized.bookId &&
        Math.max(1, d.targetOrder ?? d.chapterNumber ?? 1) === order
    );
    if (duplicates.length > 0) {
      await Promise.all(duplicates.map((d) => dbApi.deleteDraft(d.id)));
    }
    await dbApi.saveDraft(normalized);
    setDrafts((prev) => {
      const filtered = prev.filter(
        (d) =>
          d.id !== normalized.id &&
          !(
            d.bookId === normalized.bookId &&
            Math.max(1, d.targetOrder ?? d.chapterNumber ?? 1) === order
          )
      );
      return [normalized, ...filtered].sort((a, b) => b.updatedAt - a.updatedAt);
    });
  }, []);

  const deleteDraft = useCallback(async (draftId: string) => {
    await dbApi.deleteDraft(draftId);
    setDrafts((prev) => prev.filter((d) => d.id !== draftId));
    setInterruptedDraft((prev) => (prev?.id === draftId ? null : prev));
  }, []);

  const markDraftLive = useCallback((draftId: string, live: boolean) => {
    if (live) {
      liveGeneratingDraftIdsRef.current.add(draftId);
    } else {
      liveGeneratingDraftIdsRef.current.delete(draftId);
    }
  }, []);

  const dismissInterruptedDraft = useCallback(() => {
    setInterruptedDraft((prev) => {
      if (prev) dismissedInterruptedIdsRef.current.add(prev.id);
      return null;
    });
  }, []);

  const saveWorldBook = useCallback(async (wb: WorldBook) => {
    await dbApi.saveWorldBook(wb);
    setWorldBooks((prev) => {
      const exists = prev.some((w) => w.id === wb.id);
      const next = exists ? prev.map((w) => (w.id === wb.id ? wb : w)) : [wb, ...prev];
      return sortWorldBooks(next);
    });
    broadcastSyncEvent({ type: 'db-updated', store: 'worldbooks', id: wb.id });
  }, []);

  const deleteWorldBook = useCallback(
    async (wbId: string) => {
      await dbApi.deleteWorldBook(wbId);
      setWorldBooks((prev) => prev.filter((w) => w.id !== wbId));
      const affectedBooks = booksRef.current.filter((b) =>
        (b.linkedWorldBookIds || []).includes(wbId)
      );
      if (affectedBooks.length > 0) {
        const updatedBooks = affectedBooks.map((b) => ({
          ...b,
          linkedWorldBookIds: (b.linkedWorldBookIds || []).filter((id) => id !== wbId),
        }));
        for (const ub of updatedBooks) {
          await dbApi.saveBook(ub);
        }
        booksRef.current = booksRef.current.map(
          (b) => updatedBooks.find((u) => u.id === b.id) || b
        );
        setBooks(booksRef.current);
      }
      broadcastSyncEvent({ type: 'db-updated', store: 'worldbooks', id: wbId });
    },
    []
  );

  const saveAiPersona = useCallback(async (setting: AiPersonaSetting) => {
    await dbApi.saveAiPersona(setting);
    setAiPersona(setting);
    broadcastSyncEvent({ type: 'db-updated', store: 'settings', id: 'aiPersona' });
  }, []);

  const resetAiPersonaWithUndo = useCallback(async () => {
    const snapshot = aiPersona;
    const def = createDefaultAiPersonaSetting();
    await dbApi.saveAiPersona(def);
    setAiPersona(def);
    broadcastSyncEvent({ type: 'db-updated', store: 'settings', id: 'aiPersona' });
    showToast('已恢复默认 AI 基础设定', {
      durationMs: 10000,
      action: {
        label: '撤销',
        onClick: () => {
          void saveAiPersona(snapshot);
          dismissToast();
        },
      },
    });
  }, [aiPersona, dismissToast, saveAiPersona, showToast]);

  const saveReaderFont = useCallback(async (font: ReaderFontItem) => {
    await dbApi.saveFont(font);
    setReaderFonts((prev) => {
      const exists = prev.some((f) => f.id === font.id);
      return exists ? prev.map((f) => (f.id === font.id ? font : f)) : [...prev, font];
    });
  }, []);

  const deleteReaderFont = useCallback(async (fontId: string) => {
    await dbApi.deleteFont(fontId);
    setReaderFonts((prev) => prev.filter((f) => f.id !== fontId));
  }, []);

  const saveHighlight = useCallback(async (hl: ReaderHighlight) => {
    await dbApi.saveHighlight(hl);
    setHighlights((prev) => {
      const exists = prev.some((h) => h.id === hl.id);
      return exists ? prev.map((h) => (h.id === hl.id ? hl : h)) : [hl, ...prev];
    });
  }, []);

  const deleteHighlight = useCallback(async (id: string) => {
    await dbApi.deleteHighlight(id);
    setHighlights((prev) => prev.filter((h) => h.id !== id));
  }, []);

  const saveAppearanceScheme = useCallback(async (scheme: AppearanceScheme) => {
    await dbApi.saveAppearanceScheme(scheme);
    setAppearanceSchemes((prev) => {
      const exists = prev.some((s) => s.id === scheme.id);
      const next = exists ? prev.map((s) => (s.id === scheme.id ? scheme : s)) : [scheme, ...prev];
      return sortSchemes(next);
    });
  }, []);

  const deleteAppearanceScheme = useCallback(
    async (schemeId: string) => {
      if (schemeId === BUILTIN_DEFAULT_SCHEME.id) return;
      await dbApi.deleteAppearanceScheme(schemeId);
      setAppearanceSchemes((prev) => prev.filter((s) => s.id !== schemeId));
      if (settings.activeSchemeId === schemeId) {
        updateSettings({ activeSchemeId: BUILTIN_DEFAULT_SCHEME.id });
      }
    },
    [settings.activeSchemeId, updateSettings]
  );

  // 切换方案前先预加载背景图，失败则回退到纯色底色
  const applyAppearanceScheme = useCallback(
    async (scheme: AppearanceScheme) => {
      let target = scheme;
      if (scheme.background.mode === 'image') {
        const src = scheme.background.imageData || scheme.background.imageUrl;
        if (src && !src.startsWith('data:')) {
          try {
            await preloadImage(src, 8000);
          } catch {
            showToast('背景图加载失败，已自动回退至方案纯色底色');
            target = {
              ...scheme,
              background: { ...scheme.background, mode: 'solid' },
            };
          }
        }
      }
      await saveAppearanceScheme(target);
      updateSettings({ activeSchemeId: target.id });
      applyAppearanceSchemeToRoot(target);
    },
    [saveAppearanceScheme, showToast, updateSettings]
  );

  const recordReadingProgress = useCallback(
    async ({
      bookId,
      chapterId,
      page,
      currentOffset,
      totalWords,
      progressRatio,
      sessionId,
      sessionStartAt,
      sessionEndAt,
      deltaSeconds,
      markFinished,
    }: {
      bookId: string;
      chapterId: string;
      page: number;
      currentOffset: number;
      totalWords: number;
      progressRatio?: number;
      sessionId?: string;
      sessionStartAt?: number;
      sessionEndAt?: number;
      deltaSeconds: number;
      markFinished?: boolean;
    }) => {
      const now = sessionEndAt || Date.now();
      const safeDeltaSec = Math.max(0, Math.round(deltaSeconds));
      const targetBook = booksRef.current.find((b) => b.id === bookId);
      const existingBp = bookProgressesRef.current.find((p) => p.bookId === bookId);

      const safeTotalWords = Math.max(0, Math.round(totalWords));
      const clampedOffset =
        safeTotalWords > 0 ? Math.min(safeTotalWords, Math.max(0, Math.round(currentOffset))) : 0;

      const prevWordsMax = existingBp
        ? Math.min(safeTotalWords || existingBp.wordsReadMax, existingBp.wordsReadMax)
        : Math.round((targetBook?.currentProgressRatio || 0) * safeTotalWords);

      let nextWordsMax =
        safeTotalWords > 0 ? Math.min(safeTotalWords, Math.max(prevWordsMax, clampedOffset)) : 0;
      if (markFinished && safeTotalWords > 0) {
        nextWordsMax = safeTotalWords;
      }

      const wordsDelta = Math.max(0, nextWordsMax - prevWordsMax);
      const prevPercent = existingBp
        ? existingBp.percent
        : Number((((targetBook?.currentProgressRatio || 0)) * 100).toFixed(1));

      let nextPercent =
        safeTotalWords > 0
          ? Number(((nextWordsMax / safeTotalWords) * 100).toFixed(1))
          : progressRatio !== undefined
          ? Number((Math.min(1, Math.max(0, progressRatio)) * 100).toFixed(1))
          : prevPercent;

      if (markFinished && safeTotalWords > 0) {
        nextPercent = 100;
      }

      const reachedFinish = nextPercent >= 99 || Boolean(markFinished);
      const nextFinishedAt =
        existingBp?.finishedAt || targetBook?.finishedAt || (reachedFinish ? now : undefined);

      const nextBp: BookProgress = {
        bookId,
        currentChapterId: chapterId,
        currentOffset: clampedOffset,
        currentPage: page,
        percent: nextPercent,
        wordsReadMax: nextWordsMax,
        totalWords: safeTotalWords,
        totalSeconds: (existingBp?.totalSeconds ?? targetBook?.totalReadSeconds ?? 0) + safeDeltaSec,
        lastReadAt: now,
        finishedAt: nextFinishedAt,
      };

      await dbApi.saveBookProgress(nextBp);
      bookProgressesRef.current = bookProgressesRef.current.some((p) => p.bookId === bookId)
        ? bookProgressesRef.current.map((p) => (p.bookId === bookId ? nextBp : p))
        : [...bookProgressesRef.current, nextBp];
      setBookProgresses(bookProgressesRef.current);

      if (targetBook) {
        const nextStatus = reachedFinish
          ? 'finished'
          : targetBook.status === 'unread'
          ? 'reading'
          : targetBook.status;
        const updatedBook: Book = {
          ...targetBook,
          status: nextStatus,
          currentChapterId: chapterId,
          currentPage: page,
          currentProgressRatio: Math.min(1, Math.max(0, nextPercent / 100)),
          totalReadSeconds: nextBp.totalSeconds,
          lastReadAt: now,
          finishedAt: nextFinishedAt,
          updatedAt: now,
        };
        await dbApi.saveBook(updatedBook);
        booksRef.current = booksRef.current
          .map((b) => (b.id === bookId ? updatedBook : b))
          .sort((a, b) => (b.lastReadAt || b.updatedAt) - (a.lastReadAt || a.updatedAt));
        setBooks(booksRef.current);
      }

      if (safeDeltaSec > 0 || wordsDelta > 0) {
        const startTs = sessionStartAt || now;
        const dateKey = toDateKey(new Date(startTs));
        const sessId = sessionId || `sess_${dateKey}_${bookId}`;
        const existingSession = sessionsRef.current.find((s) => s.id === sessId);
        const prevSec = existingSession ? existingSession.seconds ?? existingSession.durationSeconds ?? 0 : 0;
        const prevWords = existingSession ? existingSession.wordsDelta ?? existingSession.wordsRead ?? 0 : 0;

        const nextSession: ReadingSession = {
          id: sessId,
          bookId,
          chapterId,
          date: dateKey,
          startedAt: existingSession?.startedAt ?? startTs,
          startAt: existingSession?.startAt ?? startTs,
          endAt: now,
          durationSeconds: prevSec + safeDeltaSec,
          seconds: prevSec + safeDeltaSec,
          wordsRead: prevWords + wordsDelta,
          wordsDelta: prevWords + wordsDelta,
          startPercent: existingSession?.startPercent ?? prevPercent,
          endPercent: nextPercent,
        };

        await dbApi.saveSession(nextSession);
        sessionsRef.current = sessionsRef.current.some((s) => s.id === nextSession.id)
          ? sessionsRef.current.map((s) => (s.id === nextSession.id ? nextSession : s))
          : [...sessionsRef.current, nextSession];
        setSessions(sessionsRef.current);

        // 同步更新按天聚合快照 DailyStatRecord（STORES.STATS）
        const existingDay = dailyStatsRef.current.find((d) => d.id === dateKey || d.date === dateKey);
        const prevBooks = existingDay?.books ? [...existingDay.books] : [];
        const bIdx = prevBooks.findIndex((b) => b.bookId === bookId);
        if (bIdx >= 0) {
          prevBooks[bIdx] = {
            bookId,
            seconds: (prevBooks[bIdx].seconds || 0) + safeDeltaSec,
            words: (prevBooks[bIdx].words || 0) + wordsDelta,
          };
        } else {
          prevBooks.push({ bookId, seconds: safeDeltaSec, words: wordsDelta });
        }
        const nextDaily: DailyStatRecord = {
          id: dateKey,
          date: dateKey,
          seconds: prevBooks.reduce((acc, item) => acc + (item.seconds || 0), 0),
          words: prevBooks.reduce((acc, item) => acc + (item.words || 0), 0),
          books: prevBooks,
        };
        await dbApi.saveDailyStat(nextDaily);
        dailyStatsRef.current = dailyStatsRef.current.some((d) => d.id === dateKey)
          ? dailyStatsRef.current.map((d) => (d.id === dateKey ? nextDaily : d))
          : [...dailyStatsRef.current, nextDaily];
        setDailyStats(dailyStatsRef.current);
      }
    },
    []
  );

  const saveNote = useCallback(async (note: ReadingNote) => {
    await dbApi.saveNote(note);
    setNotes((prev) => {
      const exists = prev.some((n) => n.id === note.id);
      const next = exists ? prev.map((n) => (n.id === note.id ? note : n)) : [note, ...prev];
      return next.sort((a, b) => b.createdAt - a.createdAt);
    });
  }, []);

  const deleteNote = useCallback(async (id: string) => {
    await dbApi.deleteNote(id);
    setNotes((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const saveBookmark = useCallback(async (bm: Bookmark) => {
    await dbApi.saveBookmark(bm);
    setBookmarks((prev) => {
      const exists = prev.some((b) => b.id === bm.id);
      return exists ? prev.map((b) => (b.id === bm.id ? bm : b)) : [bm, ...prev];
    });
  }, []);

  const deleteBookmark = useCallback(async (id: string) => {
    await dbApi.deleteBookmark(id);
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
  }, []);

  const saveSegComments = useCallback(async (record: ChapterSegComments) => {
    await dbApi.saveSegComments(record);
    setSegComments((prev) => {
      const exists = prev.some((sc) => sc.id === record.id || sc.chapterId === record.chapterId);
      return exists
        ? prev.map((sc) => (sc.id === record.id || sc.chapterId === record.chapterId ? record : sc))
        : [record, ...prev];
    });
  }, []);

  const deleteChapterSegComments = useCallback(async (chapterId: string) => {
    await dbApi.deleteSegCommentsByChapter(chapterId);
    setSegComments((prev) => prev.filter((sc) => sc.chapterId !== chapterId));
  }, []);

  const saveReview = useCallback(async (review: BookReview) => {
    await dbApi.saveReview(review);
    setReviews((prev) => {
      const exists = prev.some((r) => r.id === review.id);
      return exists ? prev.map((r) => (r.id === review.id ? review : r)) : [review, ...prev];
    });
  }, []);

  const deleteReview = useCallback(async (id: string) => {
    await dbApi.deleteReview(id);
    setReviews((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const saveGroup = useCallback(async (group: BookGroup) => {
    await dbApi.saveGroup(group);
    setGroups((prev) => {
      const exists = prev.some((g) => g.id === group.id);
      const next = exists ? prev.map((g) => (g.id === group.id ? group : g)) : [...prev, group];
      return next.sort((a, b) => a.order - b.order);
    });
  }, []);

  const deleteGroup = useCallback(async (id: string) => {
    await dbApi.deleteGroup(id);
    setGroups((prev) => prev.filter((g) => g.id !== id));
  }, []);

  const saveList = useCallback(async (list: BookList) => {
    await dbApi.saveList(list);
    setLists((prev) => {
      const exists = prev.some((l) => l.id === list.id);
      return exists ? prev.map((l) => (l.id === list.id ? list : l)) : [list, ...prev];
    });
  }, []);

  const deleteList = useCallback(async (id: string) => {
    await dbApi.deleteList(id);
    setLists((prev) => prev.filter((l) => l.id !== id));
  }, []);

  const saveTemplate = useCallback(async (tpl: PromptTemplate) => {
    await dbApi.saveTemplate(tpl);
    setTemplates((prev) => {
      const exists = prev.some((t) => t.id === tpl.id);
      return exists ? prev.map((t) => (t.id === tpl.id ? tpl : t)) : [...prev, tpl];
    });
  }, []);

  const deleteTemplate = useCallback(async (id: string) => {
    await dbApi.deleteTemplate(id);
    setTemplates((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addGenerationLog = useCallback(async (log: GenerationLog) => {
    await dbApi.saveLog(log);
    setLogs((prev) => [log, ...prev]);
  }, []);

  const addUsageRecord = useCallback(async (record: UsageRecord) => {
    await dbApi.saveUsageRecord(record);
    setUsageRecords((prev) => [record, ...prev]);
  }, []);

  const clearUsageRecords = useCallback(async () => {
    await dbApi.clearUsageRecords();
    setUsageRecords([]);
  }, []);

  const clearCacheOnly = useCallback(async () => {
    await dbApi.clearCacheOnly();
    setLogs([]);
    void refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  const clearAllData = useCallback(async () => {
    await dbApi.clearAllData();
    await reloadAll();
  }, [reloadAll]);

  const readingSpeedInfo = useMemo(
    () => computeReadingSpeed(sessions, settings),
    [sessions, settings]
  );

  const activeApiProfile = getActiveDefaultProfile(apiProfiles);
  const hasAnyAi = Boolean(activeApiProfile || serverAiAvailable);

  return (
    <AppContext.Provider
      value={{
        loading,
        bootProgress,
        bootStage,
        books,
        volumes,
        chapters,
        characters,
        worldBooks,
        aiPersona,
        styles,
        appearanceSchemes,
        activeScheme,
        covers,
        drafts,
        interruptedDraft,
        bgCompletedNotice,
        sessions,
        bookProgresses,
        dailyStats,
        readingSpeedInfo,
        notes,
        highlights,
        readerFonts,
        bookmarks,
        segComments,
        reviews,
        groups,
        lists,
        templates,
        logs,
        usageRecords,
        apiProfiles,
        proxyPrefix,
        activeApiProfile,
        serverAiAvailable,
        hasAnyAi,
        settings,
        storageEstimate,
        toastMessage,
        toastAction,
        showToast,
        dismissToast,
        reloadAll,
        refreshStorageEstimate,
        requestPersistence,
        refreshServerAiStatus,
        updateSettings,
        setApiProfiles,
        setProxyPrefix,
        saveBook,
        deleteBook,
        saveVolume,
        deleteVolume,
        saveChapter,
        insertChapterAfter,
        reorderBookChapters,
        deleteChapter,
        saveCharacter,
        deleteCharacter,
        saveStyle,
        deleteStyle,
        setDefaultStyle,
        saveCover,
        deleteCover,
        saveDraft,
        deleteDraft,
        markDraftLive,
        dismissInterruptedDraft,
        setBgCompletedNotice,
        saveWorldBook,
        deleteWorldBook,
        saveAiPersona,
        resetAiPersonaWithUndo,
        saveAppearanceScheme,
        deleteAppearanceScheme,
        applyAppearanceScheme,
        saveReaderFont,
        deleteReaderFont,
        saveHighlight,
        deleteHighlight,
        recordReadingProgress,
        saveNote,
        deleteNote,
        saveBookmark,
        deleteBookmark,
        saveSegComments,
        deleteChapterSegComments,
        saveReview,
        deleteReview,
        saveGroup,
        deleteGroup,
        saveList,
        deleteList,
        saveTemplate,
        deleteTemplate,
        addGenerationLog,
        addUsageRecord,
        clearUsageRecords,
        clearCacheOnly,
        clearAllData,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp 必须在 AppProvider 内使用');
  return ctx;
}
