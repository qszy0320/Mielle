import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { AddPlaylistSheet } from './components/modals/AddPlaylistSheet';
import { BookFormModal } from './components/modals/BookFormModal';
import { FullMusicPlayerSheet } from './components/modals/FullMusicPlayerSheet';
import { MusicSettingsModal } from './components/modals/MusicSettingsModal';
import { BottomSheet, ToastBanner } from './components/ui/CommonUI';
import { FloatingMusicCapsule } from './components/ui/FloatingMusicCapsule';
import { DesktopSidebar, MobileFloatingNav } from './components/ui/FloatingNav';
import { SplashScreen } from './components/ui/SplashScreen';
import { AppProvider, useApp } from './context/AppContext';
import { MusicProvider } from './context/MusicContext';
import { dbApi } from './db/indexedDb';
import { AboutHelpView } from './pages/AboutHelpView';
import { AiPersonaView } from './pages/AiPersonaView';
import { ApiConfigView } from './pages/ApiConfigView';
import { AppearanceSchemesView } from './pages/AppearanceSchemesView';
import { BackgroundBarsView } from './pages/BackgroundBarsView';
import { BackgroundGenSettingsView } from './pages/BackgroundGenSettingsView';
import { BackupRestoreView } from './pages/BackupRestoreView';
import { BookDetailView } from './pages/BookDetailView';
import { BookshelfView } from './pages/BookshelfView';
import { ChapterEditorView } from './pages/ChapterEditorView';
import { CharacterEditorView } from './pages/CharacterEditorView';
import { CharacterListView } from './pages/CharacterListView';
import { CoverGalleryManagerView } from './pages/CoverGalleryManagerView';
import { DataSyncView } from './pages/DataSyncView';
import { GeneratingChapterView } from './pages/GeneratingChapterView';
import { HomeView } from './pages/HomeView';
import { MeView } from './pages/MeView';
import { MusicView } from './pages/MusicView';
import { NewBookCreatedMeta, NewBookView } from './pages/NewBookView';
import { ReaderView } from './pages/ReaderView';
import { StatsView } from './pages/StatsView';
import { StyleEditorView } from './pages/StyleEditorView';
import { StyleListView } from './pages/StyleListView';
import { ThemeColorsView } from './pages/ThemeColorsView';
import { UsageStatsView } from './pages/UsageStatsView';
import { WorldBookEditorView } from './pages/WorldBookEditorView';
import { WorldBookListView } from './pages/WorldBookListView';
import { cleanGeneratedNovelText } from './services/aiClient';
import { downloadFromGitHub, uploadToGitHub } from './services/githubSync';
import { Book, Chapter, CharacterCard, GenerationDraft, MainTab, WritingStyle } from './types/models';
import { formatDurationMmSs } from './utils/bgKeepAlive';
import { formatChapterDisplayTitle, parseGeneratedChapterOutput } from './utils/chapter';
import { countWords, uid } from './utils/format';
import { useImageUrl } from './utils/imageUrlCache';
import { registerPwaSw } from './utils/pwa';
import { hexToRgba } from './utils/theme';

type ScreenState =
  | { type: 'main' }
  | { type: 'new-book'; returnTo: ScreenState }
  | { type: 'generating-chapter'; bookId: string; selectedCharIds?: string[]; initialDraft?: GenerationDraft }
  | { type: 'api-config'; returnTo?: ScreenState }
  | { type: 'usage-stats'; returnTo: ScreenState }
  | { type: 'book-detail'; bookId: string; autoGenerateOnMount?: boolean; showNoApiBanner?: boolean }
  | { type: 'chapter-editor'; bookId: string; chapterId: string }
  | { type: 'reader'; bookId: string; chapterId?: string; returnTo: ScreenState }
  | { type: 'character-list'; returnTo: ScreenState }
  | { type: 'character-editor'; characterId?: string; defaultBookId?: string; returnTo: ScreenState }
  | { type: 'style-list'; returnTo: ScreenState }
  | { type: 'style-editor'; styleId?: string; returnTo: ScreenState }
  | { type: 'worldbook-list'; returnTo: ScreenState }
  | { type: 'worldbook-editor'; worldBookId: string | null; focusEntryId?: string | null; returnTo: ScreenState }
  | { type: 'ai-persona'; returnTo: ScreenState }
  | { type: 'bg-gen-settings'; returnTo: ScreenState }
  | { type: 'appearance-schemes'; returnTo: ScreenState }
  | { type: 'theme-colors'; schemeId?: string; returnTo: ScreenState }
  | { type: 'background-bars'; schemeId?: string; returnTo: ScreenState }
  | { type: 'cover-gallery'; returnTo: ScreenState }
  | { type: 'music'; returnTo: ScreenState }
  | { type: 'data-sync'; returnTo: ScreenState }
  | { type: 'backup-restore'; returnTo: ScreenState }
  | { type: 'about-help'; returnTo: ScreenState };

const NON_TEXT_INPUT_TYPES = new Set(['range', 'checkbox', 'radio', 'file', 'color', 'button', 'submit']);

function isTextInputElement(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) {
    return !NON_TEXT_INPUT_TYPES.has((el.type || 'text').toLowerCase());
  }
  return el.isContentEditable;
}

// 全局固定背景渲染层（受当前外观方案控制，阅读器页面自带独立遮罩层覆盖其上）
const AppBackgroundLayer: React.FC = () => {
  const { activeScheme } = useApp();
  const bg = activeScheme.background;
  const bgBlobUrl = useImageUrl(bg.mode === 'image' ? bg.imageId : undefined, 'full');
  const imgSrc = bgBlobUrl || bg.imageData || bg.imageUrl;

  if (bg.mode === 'image' && imgSrc) {
    const blurPx = Math.min(20, Math.max(0, bg.blur ?? 0));
    const overlayAlpha = Math.min(0.85, Math.max(0, (bg.overlayOpacity ?? 0) / 100));
    const bgSize = bg.fit === 'contain' ? 'contain' : bg.fit === 'repeat' ? 'auto' : 'cover';
    const bgRepeat = bg.fit === 'repeat' ? 'repeat' : 'no-repeat';
    const overlayHex = bg.overlayColor === 'black' ? '#000000' : '#FFFFFF';

    return (
      <div
        className="fixed inset-0 z-0 pointer-events-none overflow-hidden"
        style={{ backgroundColor: 'var(--bg)' }}
        aria-hidden="true"
      >
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: `url(${imgSrc})`,
            backgroundSize: bgSize,
            backgroundRepeat: bgRepeat,
            backgroundPosition: 'center',
            filter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
            transform: blurPx > 0 ? 'scale(1.06)' : undefined,
          }}
        />
        {overlayAlpha > 0 && (
          <div
            className="absolute inset-0"
            style={{
              backgroundColor: hexToRgba(overlayHex, overlayAlpha),
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-0 pointer-events-none"
      style={{
        backgroundColor:
          bg.mode === 'solid' && bg.solidColor ? bg.solidColor : 'var(--bg)',
      }}
      aria-hidden="true"
    />
  );
};

const AppShell: React.FC = () => {
  const {
    loading,
    bootProgress,
    bootStage,
    books,
    volumes,
    chapters,
    characters,
    styles,
    hasAnyAi,
    settings,
    updateSettings,
    saveBook,
    saveChapter,
    deleteDraft,
    interruptedDraft,
    dismissInterruptedDraft,
    bgCompletedNotice,
    setBgCompletedNotice,
    reloadAll,
    toastMessage,
    toastAction,
    showToast,
  } = useApp();

  const [activeTab, setActiveTab] = useState<MainTab>('home');
  const [screen, setScreen] = useState<ScreenState>({ type: 'main' });

  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState<Book | null>(null);

  // 冷启动 SplashScreen 编排：绑定真实加载权重 + 最短展示 900ms + 8s 兜底退出
  const splashMountTimeRef = useRef<number>(Date.now());
  const [firstFrameReady, setFirstFrameReady] = useState(false);
  const [splashPhase, setSplashPhase] = useState<'loading' | 'blooming' | 'fading' | 'done'>('loading');
  const [splashSlowNotice, setSplashSlowNotice] = useState(false);
  const splashExitStartedRef = useRef(false);

  useEffect(() => {
    if (loading || firstFrameReady) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setFirstFrameReady(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [loading, firstFrameReady]);

  useEffect(() => {
    if (splashPhase !== 'loading') return;
    const slowTimer = window.setTimeout(() => {
      setSplashSlowNotice(true);
    }, 4000);
    const safetyTimer = window.setTimeout(() => {
      if (!splashExitStartedRef.current) {
        splashExitStartedRef.current = true;
        setFirstFrameReady(true);
        setSplashPhase('blooming');
        window.setTimeout(() => setSplashPhase('fading'), 200);
        window.setTimeout(() => setSplashPhase('done'), 700);
      }
    }, 8000);
    return () => {
      window.clearTimeout(slowTimer);
      window.clearTimeout(safetyTimer);
    };
  }, [splashPhase]);

  useEffect(() => {
    if (!firstFrameReady || splashExitStartedRef.current) return;
    splashExitStartedRef.current = true;
    const elapsed = Date.now() - splashMountTimeRef.current;
    const minRemain = Math.max(0, 900 - elapsed);
    const tHold = window.setTimeout(() => {
      setSplashPhase('blooming');
      window.setTimeout(() => setSplashPhase('fading'), 200);
      window.setTimeout(() => setSplashPhase('done'), 700);
    }, minRemain + 220);
    return () => window.clearTimeout(tHold);
  }, [firstFrameReady]);

  // 注册 PWA Service Worker 并处理通知点击直达章节
  useEffect(() => {
    registerPwaSw();
  }, []);

  const initialQueryHandledRef = useRef(false);
  useEffect(() => {
    if (loading || initialQueryHandledRef.current) return;
    initialQueryHandledRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const openBookId = params.get('openBook');
    const openChapterId = params.get('openChapter');
    if (openBookId) {
      const targetBook = books.find((b) => b.id === openBookId);
      if (targetBook) {
        if (openChapterId) {
          setScreen({
            type: 'reader',
            bookId: targetBook.id,
            chapterId: openChapterId,
            returnTo: { type: 'book-detail', bookId: targetBook.id },
          });
        } else {
          setScreen({ type: 'book-detail', bookId: targetBook.id });
        }
      }
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [loading, books]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || data.type !== 'MIELLE_NOTIFICATION_CLICK') return;
      const openBookId = String(data.bookId || '');
      const openChapterId = String(data.chapterId || '');
      if (!openBookId) return;
      setBgCompletedNotice(null);
      if (openChapterId) {
        setScreen({
          type: 'reader',
          bookId: openBookId,
          chapterId: openChapterId,
          returnTo: { type: 'book-detail', bookId: openBookId },
        });
      } else {
        setScreen({ type: 'book-detail', bookId: openBookId });
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [setBgCompletedNotice]);

  // 主壳层单滚动容器、按 Tab 记忆滚动位置、软键盘聚焦避让
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const scrollPositionsRef = useRef<Record<MainTab, number>>({
    home: 0,
    bookshelf: 0,
    stats: 0,
    me: 0,
  });
  const [mainScrolled, setMainScrolled] = useState(false);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const blurTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      if (isTextInputElement(e.target)) {
        if (blurTimerRef.current) window.clearTimeout(blurTimerRef.current);
        setKeyboardFocused(true);
      }
    };
    const onFocusOut = () => {
      if (blurTimerRef.current) window.clearTimeout(blurTimerRef.current);
      blurTimerRef.current = window.setTimeout(() => {
        if (!isTextInputElement(document.activeElement)) {
          setKeyboardFocused(false);
        }
      }, 120);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      if (blurTimerRef.current) window.clearTimeout(blurTimerRef.current);
    };
  }, []);

  // 切换 Tab 或从子页返回时恢复对应 Tab 滚动位置
  useEffect(() => {
    if (screen.type !== 'main') return;
    const raf = requestAnimationFrame(() => {
      const el = mainScrollRef.current;
      if (!el) return;
      const saved = scrollPositionsRef.current[activeTab] || 0;
      el.scrollTop = saved;
      setMainScrolled(saved > 4);
    });
    return () => cancelAnimationFrame(raf);
  }, [activeTab, screen.type]);

  const handleMainScroll = useCallback(
    (e: React.UIEvent<HTMLElement>) => {
      const top = e.currentTarget.scrollTop;
      scrollPositionsRef.current[activeTab] = top;
      const nextScrolled = top > 4;
      setMainScrolled((prev) => (prev === nextScrolled ? prev : nextScrolled));
    },
    [activeTab]
  );

  const resetMainScroll = useCallback(() => {
    scrollPositionsRef.current[activeTab] = 0;
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
    setMainScrolled(false);
  }, [activeTab]);

  const switchMainTab = useCallback(
    (tab: MainTab) => {
      if (screen.type === 'main' && mainScrollRef.current) {
        scrollPositionsRef.current[activeTab] = mainScrollRef.current.scrollTop;
      }
      setActiveTab(tab);
      setScreen({ type: 'main' });
    },
    [activeTab, screen.type]
  );

  // 自动同步调度（打开检查 / 间隔定时器 / 内容变更3分钟防抖 / 关闭页面前提示）
  const startupCheckedRef = useRef(false);
  const editDebounceRef = useRef<number | null>(null);
  const dataChangeVersionRef = useRef(0);

  useEffect(() => {
    const gh = settings.githubSync;
    if (!gh.repo || !gh.token || !gh.autoSync) return;
    if (startupCheckedRef.current) return;
    startupCheckedRef.current = true;

    const runStartupSync = async () => {
      try {
        if (gh.autoPullOnStart) {
          const { remotePayload, conflicts } = await downloadFromGitHub({
            config: gh,
            onProgress: () => {},
          });
          if (conflicts.length === 0) {
            await dbApi.importBackup(remotePayload, gh.conflictPolicy === 'local' ? 'merge' : 'overwrite');
            await reloadAll();
            showToast('启动自动拉取完成');
            return;
          }
        }
        // 到点未传补齐上传
        const intervalMs = (gh.intervalMinutes || 30) * 60 * 1000;
        const overdue = !gh.lastSyncedAt || Date.now() - gh.lastSyncedAt >= intervalMs;
        if (gh.triggerOnOpen && overdue) {
          const res = await uploadToGitHub({ config: gh, onProgress: () => {} });
          updateSettings({
            lastSyncAt: res.syncedAt,
            githubSync: {
              ...gh,
              lastStatus: 'ok',
              lastSyncedAt: res.syncedAt,
              lastSyncedHashes: res.nextHashes,
              lastFileCount: res.fileCount,
            },
          });
        }
      } catch {
        // 静默处理启动自动检查失败，避免打扰阅读
      }
    };
    runStartupSync();
  }, [settings.githubSync.repo, settings.githubSync.token]);

  // 定时上传间隔
  useEffect(() => {
    const gh = settings.githubSync;
    if (!gh.repo || !gh.token || !gh.autoSync) return;
    const ms = Math.max(15, gh.intervalMinutes || 30) * 60 * 1000;
    const timer = window.setInterval(async () => {
      try {
        const res = await uploadToGitHub({ config: gh, onProgress: () => {} });
        updateSettings({
          lastSyncAt: res.syncedAt,
          githubSync: {
            ...gh,
            lastStatus: 'ok',
            lastSyncedAt: res.syncedAt,
            lastSyncedHashes: res.nextHashes,
            lastFileCount: res.fileCount,
          },
        });
      } catch {
        // 忽略后台定时瞬时错误
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [settings.githubSync.autoSync, settings.githubSync.intervalMinutes, settings.githubSync.repo, settings.githubSync.token]);

  // 内容变更后 3 分钟防抖上传
  useEffect(() => {
    dataChangeVersionRef.current += 1;
    if (dataChangeVersionRef.current <= 2) return;
    const gh = settings.githubSync;
    if (!gh.repo || !gh.token || !gh.autoSync || !gh.triggerOnEdit) return;
    if (editDebounceRef.current) window.clearTimeout(editDebounceRef.current);
    editDebounceRef.current = window.setTimeout(async () => {
      try {
        const res = await uploadToGitHub({ config: gh, onProgress: () => {} });
        updateSettings({
          lastSyncAt: res.syncedAt,
          githubSync: {
            ...gh,
            lastStatus: 'ok',
            lastSyncedAt: res.syncedAt,
            lastSyncedHashes: res.nextHashes,
            lastFileCount: res.fileCount,
          },
        });
      } catch {
        // ignore
      }
    }, 3 * 60 * 1000);
    return () => {
      if (editDebounceRef.current) window.clearTimeout(editDebounceRef.current);
    };
  }, [books, chapters, characters, styles]);

  // 关闭页面前提示
  useEffect(() => {
    const gh = settings.githubSync;
    if (!gh.promptOnClose || !gh.repo || !gh.token) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [settings.githubSync.promptOnClose, settings.githubSync.repo, settings.githubSync.token]);

  const activeBook = useMemo(() => {
    if (screen.type === 'book-detail' || screen.type === 'chapter-editor' || screen.type === 'reader') {
      return books.find((b) => b.id === screen.bookId);
    }
    return undefined;
  }, [screen, books]);

  const activeChapter = useMemo(() => {
    if (screen.type === 'chapter-editor') {
      return chapters.find((c) => c.id === screen.chapterId);
    }
    return undefined;
  }, [screen, chapters]);

  const activeCharacter = useMemo(() => {
    if (screen.type === 'character-editor' && screen.characterId) {
      return characters.find((c) => c.id === screen.characterId);
    }
    return undefined;
  }, [screen, characters]);

  const activeStyle = useMemo(() => {
    if (screen.type === 'style-editor' && screen.styleId) {
      return styles.find((s) => s.id === screen.styleId);
    }
    return undefined;
  }, [screen, styles]);

  const openReader = (book: Book, chapterId?: string) => {
    setScreen((prev) => ({
      type: 'reader',
      bookId: book.id,
      chapterId,
      returnTo: prev.type === 'reader' ? prev.returnTo : prev,
    }));
  };

  const openBookDetail = (book: Book) => {
    setScreen({ type: 'book-detail', bookId: book.id });
  };

  const openChapterEditor = (book: Book, chapter: Chapter) => {
    setScreen({ type: 'chapter-editor', bookId: book.id, chapterId: chapter.id });
  };

  const openCharacterList = () => {
    setScreen((prev) => ({
      type: 'character-list',
      returnTo: prev,
    }));
  };

  const openCharacterEditor = (char?: CharacterCard, defaultBookId?: string) => {
    setScreen((prev) => ({
      type: 'character-editor',
      characterId: char?.id,
      defaultBookId: char?.linkedBookIds?.[0] || defaultBookId,
      returnTo: prev,
    }));
  };

  const openStyleList = () => {
    setScreen((prev) => ({
      type: 'style-list',
      returnTo: prev,
    }));
  };

  const openStyleEditor = (style?: WritingStyle) => {
    setScreen((prev) => ({
      type: 'style-editor',
      styleId: style?.id,
      returnTo: prev,
    }));
  };

  const openNewBook = () => {
    setScreen((prev) => ({
      type: 'new-book',
      returnTo: prev,
    }));
  };

  const openEditBook = (book: Book) => {
    setEditingBook(book);
    setBookModalOpen(true);
  };

  const openWorldBookList = () => {
    setScreen((prev) => ({
      type: 'worldbook-list',
      returnTo: prev,
    }));
  };

  const jumpToWorldBookEntry = (worldBookId: string, entryId: string) => {
    setScreen((prev) => ({
      type: 'worldbook-editor',
      worldBookId,
      focusEntryId: entryId,
      returnTo: prev,
    }));
  };

  // 同步浏览器标签页标题：「Mielle · 当前页面名」
  useEffect(() => {
    const tabNames: Record<MainTab, string> = {
      home: '首页',
      bookshelf: '书架',
      stats: '统计',
      me: '我的',
    };
    let pageTitle = tabNames[activeTab];
    if (screen.type === 'new-book') pageTitle = '新建书籍';
    else if (screen.type === 'generating-chapter') pageTitle = '正在生成';
    else if (screen.type === 'api-config') pageTitle = 'API 配置';
    else if (screen.type === 'usage-stats') pageTitle = '用量统计';
    else if (screen.type === 'book-detail') pageTitle = activeBook?.title || '书籍详情';
    else if (screen.type === 'chapter-editor') pageTitle = activeChapter?.title || '章节编辑';
    else if (screen.type === 'reader') pageTitle = activeBook?.title || '阅读';
    else if (screen.type === 'character-list') pageTitle = '角色管理';
    else if (screen.type === 'character-editor') pageTitle = activeCharacter?.roleName || '新建角色';
    else if (screen.type === 'style-list') pageTitle = '文风设定';
    else if (screen.type === 'style-editor') pageTitle = activeStyle?.name || '新建文风';
    else if (screen.type === 'worldbook-list') pageTitle = '世界书';
    else if (screen.type === 'worldbook-editor')
      pageTitle = screen.worldBookId ? '编辑世界书' : '新建世界书';
    else if (screen.type === 'ai-persona') pageTitle = 'AI 基础设定';
    else if (screen.type === 'bg-gen-settings') pageTitle = '后台生成';
    else if (screen.type === 'appearance-schemes') pageTitle = '应用外观';
    else if (screen.type === 'theme-colors') pageTitle = '主题配色';
    else if (screen.type === 'background-bars') pageTitle = '背景与栏位';
    else if (screen.type === 'cover-gallery') pageTitle = '封面图集';
    else if (screen.type === 'music') pageTitle = '音乐';
    else if (screen.type === 'data-sync') pageTitle = '数据同步';
    else if (screen.type === 'backup-restore') pageTitle = '备份与恢复';
    else if (screen.type === 'about-help') pageTitle = '帮助与关于';

    document.title = `Mielle · ${pageTitle}`;
  }, [screen, activeTab, activeBook, activeChapter, activeCharacter, activeStyle]);

  const renderScreen = () => {
    if (screen.type === 'reader' && activeBook) {
      return (
        <ReaderView
          book={activeBook}
          initialChapterId={screen.chapterId}
          onExit={() => setScreen(screen.returnTo)}
          onOpenBookDetail={(bk) => openBookDetail(bk)}
          onOpenChapterEditor={(bk, ch) => openChapterEditor(bk, ch)}
          onOpenApiConfig={() => setScreen({ type: 'api-config', returnTo: screen })}
        />
      );
    }

    if (screen.type === 'new-book') {
      return (
        <NewBookView
          onBack={() => setScreen(screen.returnTo)}
          onOpenApiConfig={() => setScreen({ type: 'api-config', returnTo: screen })}
          onOpenCoverGallery={() => setScreen({ type: 'cover-gallery', returnTo: screen })}
          onOpenWorldBooks={openWorldBookList}
          onCreated={(createdBook, meta: NewBookCreatedMeta) => {
            setActiveTab('bookshelf');
            if (meta.autoGenerateFirstChapter) {
              if (hasAnyAi) {
                setScreen({
                  type: 'generating-chapter',
                  bookId: createdBook.id,
                  selectedCharIds: meta.selectedCharIds,
                });
              } else {
                setScreen({
                  type: 'book-detail',
                  bookId: createdBook.id,
                  showNoApiBanner: true,
                });
              }
            } else {
              setScreen({
                type: 'book-detail',
                bookId: createdBook.id,
              });
            }
          }}
        />
      );
    }

    if (screen.type === 'generating-chapter') {
      return (
        <GeneratingChapterView
          bookId={screen.bookId}
          selectedCharIds={screen.selectedCharIds}
          initialDraft={screen.initialDraft}
          onCompleteToReader={(bookId, chapterId) =>
            setScreen({
              type: 'reader',
              bookId,
              chapterId,
              returnTo: { type: 'book-detail', bookId },
            })
          }
          onAbortToDetail={(bookId) => setScreen({ type: 'book-detail', bookId })}
          onSkipToDetail={(bookId) => setScreen({ type: 'book-detail', bookId })}
          onOpenApiConfig={() => setScreen({ type: 'api-config', returnTo: screen })}
          onJumpToWorldBookEntry={jumpToWorldBookEntry}
        />
      );
    }

    if (screen.type === 'cover-gallery') {
      return <CoverGalleryManagerView onBack={() => setScreen(screen.returnTo)} />;
    }

    if (screen.type === 'music') {
      return <MusicView onBack={() => setScreen(screen.returnTo)} />;
    }

    if (screen.type === 'api-config') {
      return <ApiConfigView onBack={() => setScreen(screen.returnTo || { type: 'main' })} />;
    }

    if (screen.type === 'usage-stats') {
      return <UsageStatsView onBack={() => setScreen(screen.returnTo)} />;
    }

    if (screen.type === 'data-sync') {
      return <DataSyncView onBack={() => setScreen(screen.returnTo)} />;
    }

    if (screen.type === 'backup-restore') {
      return <BackupRestoreView onBack={() => setScreen(screen.returnTo)} />;
    }

    if (screen.type === 'about-help') {
      return <AboutHelpView onBack={() => setScreen(screen.returnTo)} />;
    }

    if (screen.type === 'character-list') {
      return (
        <CharacterListView
          onBack={() => setScreen(screen.returnTo)}
          onNewCharacter={() => openCharacterEditor(undefined)}
          onEditCharacter={(ch) => openCharacterEditor(ch)}
        />
      );
    }

    if (screen.type === 'character-editor') {
      return (
        <CharacterEditorView
          initialCharacter={activeCharacter}
          defaultBookId={screen.defaultBookId}
          onBack={() => setScreen(screen.returnTo)}
          onOpenApiConfig={() => setScreen({ type: 'api-config', returnTo: screen })}
        />
      );
    }

    if (screen.type === 'style-list') {
      return (
        <StyleListView
          onBack={() => setScreen(screen.returnTo)}
          onNewStyle={() => openStyleEditor(undefined)}
          onEditStyle={(st) => openStyleEditor(st)}
        />
      );
    }

    if (screen.type === 'style-editor') {
      return (
        <StyleEditorView
          initialStyle={activeStyle}
          onBack={() => setScreen(screen.returnTo)}
        />
      );
    }

    if (screen.type === 'worldbook-list') {
      return (
        <WorldBookListView
          onBack={() => setScreen(screen.returnTo)}
          onCreate={() =>
            setScreen({ type: 'worldbook-editor', worldBookId: null, returnTo: screen })
          }
          onEdit={(worldBookId) =>
            setScreen({ type: 'worldbook-editor', worldBookId, returnTo: screen })
          }
        />
      );
    }

    if (screen.type === 'worldbook-editor') {
      return (
        <WorldBookEditorView
          worldBookId={screen.worldBookId}
          focusEntryId={screen.focusEntryId}
          onBack={() => setScreen(screen.returnTo)}
        />
      );
    }

    if (screen.type === 'ai-persona') {
      return <AiPersonaView onBack={() => setScreen(screen.returnTo)} />;
    }

    if (screen.type === 'bg-gen-settings') {
      return <BackgroundGenSettingsView onBack={() => setScreen(screen.returnTo)} />;
    }

    if (screen.type === 'appearance-schemes') {
      return (
        <AppearanceSchemesView
          onBack={() => setScreen(screen.returnTo)}
          onOpenThemeColors={(schemeId) =>
            setScreen({ type: 'theme-colors', schemeId, returnTo: screen })
          }
          onOpenBackgroundBars={(schemeId) =>
            setScreen({ type: 'background-bars', schemeId, returnTo: screen })
          }
        />
      );
    }

    if (screen.type === 'theme-colors') {
      return (
        <ThemeColorsView
          schemeId={screen.schemeId}
          onBack={() => setScreen(screen.returnTo)}
          onOpenBackgroundBars={(targetSchemeId) =>
            setScreen({ type: 'background-bars', schemeId: targetSchemeId, returnTo: screen })
          }
        />
      );
    }

    if (screen.type === 'background-bars') {
      return (
        <BackgroundBarsView
          schemeId={screen.schemeId}
          onBack={() => setScreen(screen.returnTo)}
        />
      );
    }

    if (screen.type === 'chapter-editor' && activeBook && activeChapter) {
      return (
        <ChapterEditorView
          book={activeBook}
          chapter={activeChapter}
          onBack={() => setScreen({ type: 'book-detail', bookId: activeBook.id })}
          onSwitchChapter={(nextChapter) => openChapterEditor(activeBook, nextChapter)}
          onOpenReader={openReader}
          onOpenApiConfig={() =>
            setScreen({
              type: 'api-config',
              returnTo: { type: 'chapter-editor', bookId: activeBook.id, chapterId: activeChapter.id },
            })
          }
          onOpenStyles={openStyleList}
        />
      );
    }

    if (screen.type === 'book-detail' && activeBook) {
      return (
        <BookDetailView
          book={activeBook}
          onBack={() => setScreen({ type: 'main' })}
          onOpenReader={openReader}
          onOpenChapterEditor={openChapterEditor}
          onEditBook={openEditBook}
          onOpenApiConfig={() =>
            setScreen({
              type: 'api-config',
              returnTo: { type: 'book-detail', bookId: activeBook.id },
            })
          }
          onOpenCharacters={openCharacterList}
          onOpenStyles={openStyleList}
          onOpenWorldBooks={openWorldBookList}
          onJumpToWorldBookEntry={jumpToWorldBookEntry}
          onEditCharacter={(ch) => openCharacterEditor(ch)}
          onNewCharacter={(bookId) => openCharacterEditor(undefined, bookId)}
          autoGenerateOnMount={screen.autoGenerateOnMount}
          showNoApiBanner={screen.showNoApiBanner}
          onAutoGenerateConsumed={() =>
            setScreen((prev) =>
              prev.type === 'book-detail'
                ? {
                    type: 'book-detail',
                    bookId: prev.bookId,
                    autoGenerateOnMount: false,
                    showNoApiBanner: prev.showNoApiBanner,
                  }
                : prev
            )
          }
        />
      );
    }

    return (
      <div className="h-full flex overflow-hidden">
        <DesktopSidebar
          activeTab={activeTab}
          onSelectTab={switchMainTab}
          onNewBook={openNewBook}
          onOpenApiConfig={() => setScreen({ type: 'api-config', returnTo: { type: 'main' } })}
          hasApiConfigured={hasAnyAi}
        />

        <main
          ref={mainScrollRef}
          onScroll={handleMainScroll}
          className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-12"
        >
          <div className="max-w-[720px] mx-auto w-full">
            {activeTab === 'home' && (
              <HomeView
                onOpenReader={(bk) => openReader(bk)}
                onOpenBookDetail={openBookDetail}
                onNavigateTab={switchMainTab}
                onOpenApiConfig={() => setScreen({ type: 'api-config', returnTo: { type: 'main' } })}
                onOpenNewBook={openNewBook}
                scrolled={mainScrolled}
              />
            )}
            {activeTab === 'bookshelf' && (
              <BookshelfView
                onOpenReader={(bk) => openReader(bk)}
                onOpenBookDetail={openBookDetail}
                onOpenNewBook={openNewBook}
                onEditBook={openEditBook}
                onResumeDraft={(draft) =>
                  setScreen({
                    type: 'generating-chapter',
                    bookId: draft.bookId,
                    initialDraft: draft,
                  })
                }
                onOpenBackupRestore={() =>
                  setScreen({ type: 'backup-restore', returnTo: { type: 'main' } })
                }
                scrolled={mainScrolled}
                hiddenForKeyboard={keyboardFocused}
                onFilterResetScroll={resetMainScroll}
              />
            )}
            {activeTab === 'stats' && <StatsView scrolled={mainScrolled} />}
            {activeTab === 'me' && (
              <MeView
                onOpenApiConfig={() => setScreen({ type: 'api-config', returnTo: { type: 'main' } })}
                onOpenUsageStats={() => setScreen({ type: 'usage-stats', returnTo: { type: 'main' } })}
                onOpenCharacters={openCharacterList}
                onOpenStyles={openStyleList}
                onOpenWorldBooks={() =>
                  setScreen({ type: 'worldbook-list', returnTo: { type: 'main' } })
                }
                onOpenAiPersona={() =>
                  setScreen({ type: 'ai-persona', returnTo: { type: 'main' } })
                }
                onOpenBgGenSettings={() =>
                  setScreen({ type: 'bg-gen-settings', returnTo: { type: 'main' } })
                }
                onOpenAppearanceSchemes={() =>
                  setScreen({ type: 'appearance-schemes', returnTo: { type: 'main' } })
                }
                onOpenThemeColors={() =>
                  setScreen({ type: 'theme-colors', returnTo: { type: 'main' } })
                }
                onOpenCoverGallery={() =>
                  setScreen({ type: 'cover-gallery', returnTo: { type: 'main' } })
                }
                onOpenDataSync={() => setScreen({ type: 'data-sync', returnTo: { type: 'main' } })}
                onOpenBackupRestore={() =>
                  setScreen({ type: 'backup-restore', returnTo: { type: 'main' } })
                }
                onOpenAboutHelp={() => setScreen({ type: 'about-help', returnTo: { type: 'main' } })}
                onOpenMusic={() => setScreen({ type: 'music', returnTo: { type: 'main' } })}
                onOpenBookDetail={(bookId) => {
                  const bk = books.find((b) => b.id === bookId);
                  if (bk) openBookDetail(bk);
                }}
                onOpenReader={(bookId) => {
                  const bk = books.find((b) => b.id === bookId);
                  if (bk) openReader(bk);
                }}
                scrolled={mainScrolled}
              />
            )}
          </div>
        </main>

        <MobileFloatingNav
          activeTab={activeTab}
          onSelectTab={switchMainTab}
          hiddenForKeyboard={keyboardFocused}
        />
      </div>
    );
  };

  const handleSaveInterruptedAsChapter = async () => {
    if (!interruptedDraft) return;
    const targetBook = books.find((b) => b.id === interruptedDraft.bookId);
    if (!targetBook) {
      await deleteDraft(interruptedDraft.id);
      dismissInterruptedDraft();
      return;
    }
    const targetOrder = Math.max(
      1,
      interruptedDraft.targetOrder || interruptedDraft.chapterNumber || 1
    );
    const parsed = parseGeneratedChapterOutput(interruptedDraft.content, targetOrder);
    const cleaned = cleanGeneratedNovelText(
      parsed.content || interruptedDraft.content.trim(),
      formatChapterDisplayTitle(targetOrder, parsed.title)
    );
    const finalBody = cleaned || parsed.content || interruptedDraft.content.trim();
    const bookVols = volumes
      .filter((v) => v.bookId === targetBook.id)
      .sort((a, b) => a.order - b.order);
    const existing = interruptedDraft.chapterId
      ? chapters.find((c) => c.id === interruptedDraft.chapterId)
      : undefined;
    const now = Date.now();
    const newChapter: Chapter = existing
      ? {
          ...existing,
          title: parsed.title,
          content: finalBody,
          status: 'generated',
          wordCount: countWords(finalBody),
          updatedAt: now,
        }
      : {
          id: uid('ch'),
          bookId: targetBook.id,
          volumeId: bookVols[bookVols.length - 1]?.id,
          title: parsed.title,
          content: finalBody,
          order: targetOrder,
          status: 'generated',
          wordCount: countWords(finalBody),
          createdAt: now,
          updatedAt: now,
        };
    await saveChapter(newChapter);
    await saveBook({ ...targetBook, updatedAt: now });
    await deleteDraft(interruptedDraft.id);
    dismissInterruptedDraft();
    showToast(`已保存为第 ${targetOrder} 章`);
    setScreen({
      type: 'reader',
      bookId: targetBook.id,
      chapterId: newChapter.id,
      returnTo: { type: 'book-detail', bookId: targetBook.id },
    });
  };

  const interruptedInfo = useMemo(() => {
    if (!interruptedDraft) return null;
    const order = Math.max(
      1,
      interruptedDraft.targetOrder || interruptedDraft.chapterNumber || 1
    );
    const parsed = parseGeneratedChapterOutput(interruptedDraft.content, order);
    const wordsCount = countWords(parsed.content);
    const targetWords = interruptedDraft.targetWords || 2500;
    const reachedThreshold = wordsCount >= targetWords * 0.85;
    const percent = Math.min(100, Math.round((wordsCount / Math.max(1, targetWords)) * 100));
    return { order, wordsCount, targetWords, reachedThreshold, percent };
  }, [interruptedDraft]);

  return (
    <>
      <AppBackgroundLayer />

      <div
        className={`relative z-10 h-[100dvh] w-full overflow-hidden transition-all duration-500 ease-out ${
          splashPhase === 'loading' || splashPhase === 'blooming'
            ? 'opacity-90 scale-[0.995]'
            : 'opacity-100 scale-100'
        }`}
      >
        {renderScreen()}
      </div>

      {splashPhase !== 'done' && (
        <SplashScreen
          progress={firstFrameReady ? 100 : bootProgress}
          stageText={firstFrameReady ? '即将就绪…' : bootStage}
          phase={splashPhase}
          slowNotice={splashSlowNotice}
        />
      )}

      <BookFormModal
        open={bookModalOpen}
        onClose={() => setBookModalOpen(false)}
        editingBook={editingBook}
        onOpenCoverGallery={() => {
          setBookModalOpen(false);
          setScreen((prev) => ({ type: 'cover-gallery', returnTo: prev }));
        }}
        onOpenWorldBooks={() => {
          setBookModalOpen(false);
          openWorldBookList();
        }}
        onSaved={(saved) => {
          if (!editingBook) {
            setActiveTab('bookshelf');
            setScreen({ type: 'book-detail', bookId: saved.id });
          }
        }}
      />

      {/* 崩溃/后台中断草稿恢复弹窗 */}
      <BottomSheet
        open={Boolean(interruptedDraft && interruptedInfo)}
        onClose={dismissInterruptedDraft}
        title="检测到未完成的后台生成"
      >
        {interruptedDraft && interruptedInfo && (
          <div className="space-y-4 pb-2">
            <div className="rounded-[12px] bg-[#F5F5F6] border border-[#ECECEF] p-3.5 space-y-1.5">
              <div className="text-[14px] font-semibold text-[#111114]">
                《{interruptedDraft.bookTitle}》第 {interruptedInfo.order} 章
              </div>
              <div className="text-[12px] text-[#55555E] tabular-nums">
                已保存 {interruptedInfo.wordsCount.toLocaleString('zh-CN')} 字
                {interruptedDraft.targetWords
                  ? `（目标 ${interruptedInfo.targetWords.toLocaleString('zh-CN')} 字 · 约 ${interruptedInfo.percent}%）`
                  : ''}
              </div>
              <p className="text-[12px] text-[#8C8C94] leading-relaxed">
                {interruptedInfo.reachedThreshold
                  ? '已生成的正文接近目标字数，建议直接保存为正式章节，或从断点继续补全结尾。'
                  : '页面上次切后台或刷新时生成意外中断，草稿已安全保留，可从断点接着往下写。'}
              </p>
            </div>

            {interruptedInfo.reachedThreshold ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => void handleSaveInterruptedAsChapter()}
                  className="w-full h-[46px] rounded-full bg-[#111114] text-white text-[14px] font-semibold pressable"
                >
                  保存为第 {interruptedInfo.order} 章（推荐）
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const draft = interruptedDraft;
                    dismissInterruptedDraft();
                    setScreen({
                      type: 'generating-chapter',
                      bookId: draft.bookId,
                      initialDraft: draft,
                    });
                  }}
                  className="w-full h-[44px] rounded-full border border-[var(--border-deep)] text-[14px] text-[var(--text-1)] pressable"
                >
                  从断点继续生成
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteDraft(interruptedDraft.id);
                    dismissInterruptedDraft();
                    showToast('已丢弃草稿');
                  }}
                  className="w-full h-[40px] text-[13px] text-[#8C8C94] hover:text-[#111114]"
                >
                  丢弃草稿
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    const draft = interruptedDraft;
                    dismissInterruptedDraft();
                    setScreen({
                      type: 'generating-chapter',
                      bookId: draft.bookId,
                      initialDraft: draft,
                    });
                  }}
                  className="w-full h-[46px] rounded-full bg-[#111114] text-white text-[14px] font-semibold pressable"
                >
                  从断点继续生成（推荐）
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const draft = interruptedDraft;
                    await deleteDraft(draft.id);
                    dismissInterruptedDraft();
                    setScreen({
                      type: 'generating-chapter',
                      bookId: draft.bookId,
                      initialDraft: {
                        ...draft,
                        id: uid('draft'),
                        content: '',
                        status: 'generating',
                        updatedAt: Date.now(),
                      },
                    });
                  }}
                  className="w-full h-[44px] rounded-full border border-[var(--border-deep)] text-[14px] text-[var(--text-1)] pressable"
                >
                  重新生成本章
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteDraft(interruptedDraft.id);
                    dismissInterruptedDraft();
                    showToast('已丢弃草稿');
                  }}
                  className="w-full h-[40px] text-[13px] text-[#8C8C94] hover:text-[#111114]"
                >
                  丢弃草稿
                </button>
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      {/* 前台底部后台完成横幅 */}
      {bgCompletedNotice && screen.type !== 'reader' && (
        <div className="fixed left-4 right-4 bottom-[calc(86px+env(safe-area-inset-bottom))] lg:bottom-6 z-[95] flex justify-center pointer-events-none">
          <div className="pointer-events-auto max-w-[460px] w-full rounded-[14px] bg-[#111114] text-white border border-[#2C2C32] px-3.5 py-2.5 flex items-center gap-2 shadow-[0_8px_24px_rgba(0,0,0,0.16)]">
            <button
              type="button"
              onClick={() => {
                const notice = bgCompletedNotice;
                setBgCompletedNotice(null);
                if (notice.chapterId) {
                  setScreen({
                    type: 'reader',
                    bookId: notice.bookId,
                    chapterId: notice.chapterId,
                    returnTo: { type: 'book-detail', bookId: notice.bookId },
                  });
                } else {
                  setScreen({ type: 'book-detail', bookId: notice.bookId });
                }
              }}
              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
            >
              <span className="text-[13px] truncate">
                《{bgCompletedNotice.bookTitle}》第 {bgCompletedNotice.chapterNumber} 章已在后台生成完成（
                {bgCompletedNotice.wordsCount.toLocaleString('zh-CN')} 字 ·{' '}
                {formatDurationMmSs(bgCompletedNotice.durationMs)}）
              </span>
              <ChevronRight className="w-4 h-4 text-[#B4B4BA] shrink-0" />
            </button>
            <button
              type="button"
              aria-label="关闭通知横幅"
              onClick={() => setBgCompletedNotice(null)}
              className="w-6 h-6 rounded-full flex items-center justify-center text-[#B4B4BA] hover:text-white shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <FloatingMusicCapsule hidden={screen.type === 'reader' || keyboardFocused} />
      <FullMusicPlayerSheet />
      <MusicSettingsModal />
      <AddPlaylistSheet />

      <ToastBanner message={toastMessage} action={toastAction} />
    </>
  );
};

export default function App() {
  return (
    <AppProvider>
      <MusicProvider>
        <AppShell />
      </MusicProvider>
    </AppProvider>
  );
}
