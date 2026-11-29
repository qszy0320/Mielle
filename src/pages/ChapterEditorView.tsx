import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Edit3,
  List,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { AiGenerateDrawer } from '../components/modals/AiGenerateDrawer';
import { ContinueGenerateSheet } from '../components/modals/ContinueGenerateSheet';
import { BottomSheet, ConfirmDialog } from '../components/ui/CommonUI';
import { ThreeDotsIcon } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { exportChapterTxt } from '../services/syncExport';
import { Book, Chapter, ChapterStatus } from '../types/models';
import {
  formatChapterCode,
  formatChapterDisplayTitle,
  getNextTargetChapterOrder,
  stripLeadingChapterPrefix,
} from '../utils/chapter';
import { countWords, uid } from '../utils/format';

interface ChapterEditorViewProps {
  book: Book;
  chapter: Chapter;
  onBack: () => void;
  onSwitchChapter: (chapter: Chapter) => void;
  onOpenReader: (book: Book, chapterId?: string) => void;
  onOpenApiConfig: () => void;
  onOpenStyles?: () => void;
}

const SWIPE_MODE_KEY = 'mielle:editor_swipe_mode';

const STATUS_LABEL: Record<ChapterStatus, string> = {
  draft: '草稿',
  generated: '已生成',
  final: '已定稿',
};

export const ChapterEditorView: React.FC<ChapterEditorViewProps> = ({
  book,
  chapter,
  onBack,
  onSwitchChapter,
  onOpenReader,
  onOpenApiConfig,
  onOpenStyles,
}) => {
  const {
    chapters,
    characters,
    hasAnyAi,
    saveChapter,
    saveDraft,
    deleteChapter,
    showToast,
  } = useApp();

  const bookChapters = useMemo(
    () => chapters.filter((c) => c.bookId === book.id).sort((a, b) => a.order - b.order),
    [chapters, book.id]
  );
  const currentChapterIdx = useMemo(
    () => Math.max(0, bookChapters.findIndex((c) => c.id === chapter.id)),
    [bookChapters, chapter.id]
  );
  const prevChapter = currentChapterIdx > 0 ? bookChapters[currentChapterIdx - 1] : null;
  const nextChapter =
    currentChapterIdx >= 0 && currentChapterIdx < bookChapters.length - 1
      ? bookChapters[currentChapterIdx + 1]
      : null;

  const bookCharacters = useMemo(() => {
    const linked = characters.filter((c) => (c.linkedBookIds || []).includes(book.id));
    const others = characters.filter((c) => !(c.linkedBookIds || []).includes(book.id));
    return [...linked, ...others];
  }, [characters, book.id]);

  // 双态：默认预览态（可点正文进入编辑态）
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [swipeMode, setSwipeMode] = useState<'horizontal' | 'vertical'>(() => {
    try {
      return localStorage.getItem(SWIPE_MODE_KEY) === 'vertical' ? 'vertical' : 'horizontal';
    } catch {
      return 'horizontal';
    }
  });

  const [title, setTitle] = useState(() => stripLeadingChapterPrefix(chapter.title));
  const [content, setContent] = useState(chapter.content);
  const [outline, setOutline] = useState(chapter.outline || '');
  const [status, setStatus] = useState<ChapterStatus>(chapter.status);
  const [featuredCharacterIds, setFeaturedCharacterIds] = useState<string[]>(
    chapter.featuredCharacterIds || []
  );
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [lastSavedAt, setLastSavedAt] = useState<number>(chapter.updatedAt || Date.now());
  const [failDialogOpen, setFailDialogOpen] = useState(false);

  // 菜单与抽屉
  const [topMoreOpen, setTopMoreOpen] = useState(false);
  const [infoSheetOpen, setInfoSheetOpen] = useState(false);
  const [tocDrawerOpen, setTocDrawerOpen] = useState(false);
  const [manageSheetOpen, setManageSheetOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  // AI 抽屉、续写选择与重写抽屉
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiChip, setAiChip] = useState<string>('续写');
  const [rewriteConfirmOpen, setRewriteConfirmOpen] = useState(false);
  const [rewriteOpen, setRewriteOpen] = useState(false);
  const [continueNextSheetOpen, setContinueNextSheetOpen] = useState(false);
  const [continueChoiceOpen, setContinueChoiceOpen] = useState(false);
  const [renameOrDeleteOpen, setRenameOrDeleteOpen] = useState(false);

  // 预览态滑动切章交互
  const [slideOffsetX, setSlideOffsetX] = useState(0);
  const [pullHint, setPullHint] = useState<string | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const mainScrollRef = useRef<HTMLElement | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const firstRenderRef = useRef(true);
  const dirtyRef = useRef(false);
  const savingInFlightRef = useRef(false);
  const failCountRef = useRef(0);
  const lastKnownUpdatedAtRef = useRef<number>(chapter.updatedAt);

  const latestPayloadRef = useRef<Chapter>({
    ...chapter,
    title,
    content,
    outline,
    status,
    featuredCharacterIds,
    wordCount: countWords(content),
  });

  useEffect(() => {
    latestPayloadRef.current = {
      ...chapter,
      title: stripLeadingChapterPrefix(title),
      content,
      outline,
      status,
      featuredCharacterIds,
      wordCount: countWords(content),
    };
  }, [chapter, title, content, outline, status, featuredCharacterIds]);

  useEffect(() => {
    setTitle(stripLeadingChapterPrefix(chapter.title));
    setContent(chapter.content);
    setOutline(chapter.outline || '');
    setStatus(chapter.status);
    setFeaturedCharacterIds(chapter.featuredCharacterIds || []);
    lastKnownUpdatedAtRef.current = chapter.updatedAt;
    setLastSavedAt(chapter.updatedAt || Date.now());
    dirtyRef.current = false;
    failCountRef.current = 0;
    firstRenderRef.current = true;
    setSaveState('saved');
    setMode('preview');
    setSlideOffsetX(0);
    setPullHint(null);
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [chapter.id]);

  // 外部更新（如重写完成后）同步内容
  useEffect(() => {
    if (!dirtyRef.current && chapter.updatedAt > lastKnownUpdatedAtRef.current) {
      setTitle(stripLeadingChapterPrefix(chapter.title));
      setContent(chapter.content);
      setOutline(chapter.outline || '');
      setStatus(chapter.status);
      lastKnownUpdatedAtRef.current = chapter.updatedAt;
      setLastSavedAt(chapter.updatedAt);
    }
  }, [chapter.updatedAt, chapter.title, chapter.content, chapter.outline, chapter.status]);

  const flushSave = useCallback(async () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (savingInFlightRef.current) return;
    savingInFlightRef.current = true;
    setSaveState('saving');
    try {
      const now = Date.now();
      const payload: Chapter = {
        ...latestPayloadRef.current,
        updatedAt: now,
      };
      await saveChapter(payload, {
        checkConflict: true,
        expectedUpdatedAt: lastKnownUpdatedAtRef.current,
      });
      lastKnownUpdatedAtRef.current = now;
      setLastSavedAt(now);
      dirtyRef.current = false;
      failCountRef.current = 0;
      setSaveState('saved');
    } catch {
      failCountRef.current += 1;
      setSaveState('error');
      if (failCountRef.current >= 3) {
        setFailDialogOpen(true);
      }
    } finally {
      savingInFlightRef.current = false;
    }
  }, [saveChapter]);

  // 800ms 防抖自动保存
  useEffect(() => {
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }
    dirtyRef.current = true;
    setSaveState('saving');
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void flushSave();
    }, 800);

    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [title, content, outline, status, featuredCharacterIds, flushSave]);

  // 5 秒定期兜底落盘
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (dirtyRef.current && !savingInFlightRef.current) {
        void flushSave();
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [flushSave]);

  // 切后台/关闭前立即落盘
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && dirtyRef.current) {
        void flushSave();
      }
    };
    const handlePageHide = () => {
      if (dirtyRef.current) void flushSave();
    };
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        void flushSave();
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [flushSave]);

  const enterEditMode = (cursorAtStart = false) => {
    setMode('edit');
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        if (cursorAtStart) {
          el.setSelectionRange(0, 0);
          el.scrollTop = 0;
        }
      }
    });
  };

  const exitEditMode = async () => {
    if (dirtyRef.current || saveState !== 'saved') {
      await flushSave();
    }
    setMode('preview');
  };

  const handleBackToDirectory = async () => {
    if (dirtyRef.current || saveState !== 'saved') {
      await flushSave();
    }
    onBack();
  };

  const handleSwitchTargetChapter = async (target: Chapter) => {
    if (target.id === chapter.id) {
      setTocDrawerOpen(false);
      return;
    }
    if (dirtyRef.current || saveState !== 'saved') {
      await flushSave();
    }
    setTocDrawerOpen(false);
    onSwitchChapter(target);
  };

  const requestRewrite = () => {
    if (!hasAnyAi) {
      showToast('请先配置 API 接口后重写本章');
      onOpenApiConfig();
      return;
    }
    setRewriteConfirmOpen(true);
  };

  const executeRewriteWithBackup = async () => {
    setRewriteConfirmOpen(false);
    if (dirtyRef.current || saveState !== 'saved') {
      await flushSave();
    }
    // 重写前先把原正文备份进草稿（防止误操作丢失）
    if (content.trim()) {
      const now = Date.now();
      await saveDraft({
        id: uid('draft'),
        bookId: book.id,
        bookTitle: book.title,
        chapterId: chapter.id,
        chapterNumber: chapter.order,
        targetOrder: chapter.order,
        chapterTitle: stripLeadingChapterPrefix(title),
        content,
        prompt: outline.trim() || `重写第 ${chapter.order} 章前的备份`,
        targetWords: book.chapterWordCount ?? null,
        status: 'aborted',
        createdAt: now,
        updatedAt: now,
      });
    }
    setRewriteOpen(true);
  };

  const handleApplyAiText = (text: string, applyMode: 'append' | 'replace') => {
    if (applyMode === 'replace') {
      setContent(text.trim());
    } else {
      setContent((prev) => (prev.trim() ? `${prev.trim()}\n\n${text.trim()}` : text.trim()));
    }
    setStatus('generated');
    showToast(applyMode === 'replace' ? '已替换章节正文' : '已追加到章节正文');
  };

  const insertCharacterPlaceholder = (charId: string, roleName: string) => {
    const token = `{{角色:${roleName}}}`;
    const el = textareaRef.current;
    if (el) {
      const start = el.selectionStart ?? content.length;
      const end = el.selectionEnd ?? content.length;
      const next = content.slice(0, start) + token + content.slice(end);
      setContent(next);
      window.requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + token.length, start + token.length);
      });
    } else {
      setContent((prev) => prev + token);
    }
    if (!featuredCharacterIds.includes(charId)) {
      setFeaturedCharacterIds((prev) => [...prev, charId]);
    }
    showToast(`已插入 ${token}`);
  };

  // 预览态触摸滑动切章
  const handlePreviewTouchStart = (e: React.TouchEvent) => {
    if (mode !== 'preview') return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handlePreviewTouchMove = (e: React.TouchEvent) => {
    if (mode !== 'preview' || !touchStartRef.current) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;

    if (swipeMode === 'horizontal') {
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 12) {
        setSlideOffsetX(Math.max(-96, Math.min(96, dx * 0.45)));
      }
    } else {
      const scroller = mainScrollRef.current;
      if (!scroller) return;
      const atTop = scroller.scrollTop <= 2;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      if (atTop && dy > 28) {
        setPullHint(
          prevChapter ? `继续下拉进入第 ${prevChapter.order} 章` : '已经是第一章'
        );
      } else if (atBottom && dy < -28) {
        setPullHint(
          nextChapter ? `继续上拉进入第 ${nextChapter.order} 章` : '已经是最后一章，可生成新章节'
        );
      } else {
        setPullHint(null);
      }
    }
  };

  const handlePreviewTouchEnd = (e: React.TouchEvent) => {
    if (mode !== 'preview' || !touchStartRef.current) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    touchStartRef.current = null;
    setSlideOffsetX(0);
    setPullHint(null);

    if (swipeMode === 'horizontal') {
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        if (dx > 0) {
          if (prevChapter) {
            void handleSwitchTargetChapter(prevChapter);
          } else {
            showToast('已经是第一章');
          }
        } else {
          if (nextChapter) {
            void handleSwitchTargetChapter(nextChapter);
          } else {
            showToast('已经是最后一章，可生成新章节');
          }
        }
      }
    } else {
      const scroller = mainScrollRef.current;
      if (!scroller) return;
      const atTop = scroller.scrollTop <= 2;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      if (atTop && dy > 80 && Math.abs(dy) > Math.abs(dx)) {
        if (prevChapter) {
          void handleSwitchTargetChapter(prevChapter);
        } else {
          showToast('已经是第一章');
        }
      } else if (atBottom && dy < -80 && Math.abs(dy) > Math.abs(dx)) {
        if (nextChapter) {
          void handleSwitchTargetChapter(nextChapter);
        } else {
          showToast('已经是最后一章，可生成新章节');
        }
      }
    }
  };

  const liveChapter: Chapter = {
    ...chapter,
    title: stripLeadingChapterPrefix(title),
    content,
    outline,
    status,
    featuredCharacterIds,
    wordCount: countWords(content),
  };

  const paragraphs = useMemo(
    () =>
      content
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean),
    [content]
  );

  const saveLabel =
    saveState === 'error'
      ? '保存失败，点击重试'
      : saveState === 'saving'
      ? '正在自动保存...'
      : Date.now() - lastSavedAt < 45_000
      ? '已自动保存 · 刚刚'
      : '已自动保存';

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-white text-[#111114]">
      {/* 固定顶部白底 + 1px #ECECEF 底线 */}
      <header className="flex-none h-[54px] bg-white border-b border-[#ECECEF] px-3 flex items-center justify-between gap-2 z-20">
        <button
          type="button"
          onClick={() => void handleBackToDirectory()}
          aria-label="返回目录"
          className="w-9 h-9 rounded-full flex items-center justify-center text-[#111114] hover:bg-[#F5F5F6] shrink-0"
        >
          <ChevronLeft className="w-5 h-5 stroke-[1.75]" />
        </button>

        <button
          type="button"
          onClick={() => void handleBackToDirectory()}
          className="flex-1 min-w-0 text-center text-[13px] font-medium text-[#55555E] truncate hover:text-[#111114]"
        >
          {book.title}
        </button>

        <button
          type="button"
          onClick={() => setTopMoreOpen(true)}
          aria-label="章节更多"
          className="w-9 h-9 rounded-full flex items-center justify-center text-[#111114] hover:bg-[#F5F5F6] shrink-0"
        >
          <ThreeDotsIcon />
        </button>
      </header>

      {/* 编辑中状态细条 */}
      {mode === 'edit' && (
        <div className="flex-none h-[36px] bg-[#F5F5F6] border-b border-[#ECECEF] px-4 flex items-center justify-between text-[12px]">
          <span className="font-medium text-[#111114]">编辑中（已禁用滑动切章）</span>
          <button
            type="button"
            onClick={() => void exitEditMode()}
            className="px-3 h-[24px] rounded-full bg-[#111114] text-white text-[11px] font-semibold"
          >
            完成
          </button>
        </div>
      )}

      {/* 上下划切章拉动提示 */}
      {pullHint && mode === 'preview' && (
        <div className="flex-none py-1.5 text-center text-[11px] text-[#55555E] bg-[#F5F5F6] border-b border-[#ECECEF]">
          {pullHint}
        </div>
      )}

      {/* 主区域：预览态 vs 编辑态 */}
      <main
        ref={mainScrollRef}
        onTouchStart={handlePreviewTouchStart}
        onTouchMove={handlePreviewTouchMove}
        onTouchEnd={handlePreviewTouchEnd}
        onClick={(e) => {
          if (mode === 'edit' && e.target === e.currentTarget) {
            void exitEditMode();
          }
        }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
      >
        <div
          style={{
            transform: slideOffsetX !== 0 ? `translateX(${slideOffsetX}px)` : undefined,
            transition: slideOffsetX === 0 ? 'transform 200ms ease-out' : 'none',
          }}
          className="max-w-[700px] w-full mx-auto px-5 pt-6 pb-10"
        >
          {/* 章节标题与元信息 */}
          <div className="pb-5 border-b border-[#ECECEF]">
            {mode === 'edit' ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-[#8E8E96] shrink-0">
                    第 {chapter.order} 章 ·
                  </span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={20}
                    placeholder="章节标题（最多 20 字）"
                    className="flex-1 h-[40px] text-[20px] font-semibold text-[#2E2E34] bg-transparent border-b border-[#ECECEF] focus:border-[#111114]"
                  />
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ChapterStatus)}
                    className="h-[32px] px-2.5 rounded-full border border-[#ECECEF] text-[12px] text-[#55555E] bg-white"
                  >
                    <option value="draft">草稿</option>
                    <option value="generated">已生成</option>
                    <option value="final">已定稿</option>
                  </select>
                </div>
                <input
                  value={outline}
                  onChange={(e) => setOutline(e.target.value)}
                  placeholder="本章细纲/剧情备忘（可选，AI 生成时将自动作为参考）"
                  className="w-full h-[36px] px-3 rounded-[8px] bg-[#F5F5F6] text-[13px] text-[#55555E] placeholder:text-[#8E8E96]"
                />
              </div>
            ) : (
              <div>
                <h1 className="text-[22px] font-semibold text-[#2E2E34] leading-snug">
                  {formatChapterDisplayTitle(chapter.order, title)}
                </h1>
                <div className="mt-2 flex items-center justify-between text-[12px] text-[#8E8E96] tabular-nums">
                  <span>
                    {countWords(content).toLocaleString('zh-CN')} 字 · {STATUS_LABEL[status]}
                  </span>
                  <span>
                    第 {currentChapterIdx + 1} / {Math.max(1, bookChapters.length)} 章
                  </span>
                </div>
              </div>
            )}
          </div>

          {mode === 'edit' ? (
            <div className="pt-4 space-y-3">
              {bookCharacters.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                  <span className="text-[11px] text-[#8E8E96] inline-flex items-center gap-1 shrink-0">
                    <UserPlus className="w-3 h-3" />
                    <span>插入角色：</span>
                  </span>
                  {bookCharacters.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => insertCharacterPlaceholder(c.id, c.roleName)}
                      className="pressable px-2.5 h-[26px] rounded-full bg-[#F5F5F6] text-[11px] text-[#55555E] hover:bg-[#ECECEF] whitespace-nowrap shrink-0"
                    >
                      {c.roleName}
                    </button>
                  ))}
                </div>
              )}

              <textarea
                ref={textareaRef}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="在此书写正文（支持 {{角色:角色名}} 占位符）..."
                className="w-full min-h-[55vh] p-3.5 rounded-[12px] bg-[#FAFAFB] border border-[#ECECEF] focus:border-[#111114] text-[16px] leading-[1.9] text-[#2E2E34] resize-y"
              />
            </div>
          ) : (
            <div
              onClick={() => enterEditMode(false)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') enterEditMode(false);
              }}
              title="点击正文进入编辑模式"
              className="pt-5 cursor-text min-h-[55vh]"
            >
              {paragraphs.length === 0 ? (
                <div className="py-16 text-center text-[14px] text-[#8E8E96]">
                  本章暂无正文，点击此处开始编辑或点击下方「重写本章」生成
                </div>
              ) : (
                <div className="space-y-[0.6em] text-[16px] leading-[1.9] text-[#2E2E34]">
                  {paragraphs.map((para, idx) => (
                    <p key={idx} style={{ textIndent: '2em' }} className="break-words text-justify">
                      {para}
                    </p>
                  ))}
                </div>
              )}
              <div className="mt-8 pt-4 border-t border-[#ECECEF]/60 text-center text-[11px] text-[#8E8E96]">
                点击正文任意位置进入编辑 · {swipeMode === 'horizontal' ? '左右滑动切换章节' : '首尾拉动切换章节'}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* 底部固定操作栏（非悬浮，白底 1px 描边） */}
      <footer className="flex-none bg-white border-t border-[#ECECEF] px-4 pt-1.5 pb-[calc(10px+env(safe-area-inset-bottom))] z-20">
        <div className="max-w-[700px] mx-auto space-y-1.5">
          {/* 自动保存状态微行（右对齐 11px #B4B4BA） */}
          <div className="flex items-center justify-between text-[11px] text-[#B4B4BA]">
            <span>{mode === 'edit' ? '点击空白处或「完成」退出编辑' : ''}</span>
            {saveState === 'error' ? (
              <button
                type="button"
                onClick={() => void flushSave()}
                className="text-[#111114] font-medium underline"
              >
                {saveLabel}
              </button>
            ) : (
              <span>{saveLabel}</span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            {/* 左侧 3 个垂直排布工具按钮（22px 图标 + 11px 文字） */}
            <div className="flex-1 grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => setTocDrawerOpen(true)}
                className="flex flex-col items-center justify-center gap-0.5 py-1 text-[#8E8E96] hover:text-[#111114] pressable"
              >
                <List className="w-[22px] h-[22px] stroke-[1.6]" />
                <span className="text-[11px] leading-tight">章节</span>
              </button>
              <button
                type="button"
                onClick={requestRewrite}
                className="flex flex-col items-center justify-center gap-0.5 py-1 text-[#8E8E96] hover:text-[#111114] pressable"
              >
                <RefreshCw className="w-[22px] h-[22px] stroke-[1.6]" />
                <span className="text-[11px] leading-tight">重写本章</span>
              </button>
              <button
                type="button"
                onClick={() => setManageSheetOpen(true)}
                className="flex flex-col items-center justify-center gap-0.5 py-1 text-[#8E8E96] hover:text-[#111114] pressable"
              >
                <SlidersHorizontal className="w-[22px] h-[22px] stroke-[1.6]" />
                <span className="text-[11px] leading-tight">章节管理</span>
              </button>
            </div>

            {/* 右侧实心黑胶囊：开始阅读 */}
            <button
              type="button"
              onClick={async () => {
                if (dirtyRef.current || saveState !== 'saved') {
                  await flushSave();
                }
                onOpenReader(book, liveChapter.id);
              }}
              className="h-[40px] px-4 rounded-[20px] bg-[#111114] text-white text-[14px] font-semibold inline-flex items-center gap-1.5 shrink-0 pressable"
            >
              <BookOpen className="w-4 h-4 stroke-[1.75]" />
              <span>开始阅读</span>
            </button>
          </div>
        </div>
      </footer>

      {/* 顶部 ⋯ 菜单 */}
      <BottomSheet open={topMoreOpen} onClose={() => setTopMoreOpen(false)} title="编辑器设置与导出">
        <div className="space-y-3">
          <div className="p-3 rounded-[12px] bg-[#F5F5F6] space-y-2">
            <div className="text-[12px] text-[#55555E] font-medium">预览态滑动切章方式</div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'horizontal', label: '左右滑切换' },
                  { id: 'vertical', label: '上下拉切换' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setSwipeMode(opt.id);
                    try {
                      localStorage.setItem(SWIPE_MODE_KEY, opt.id);
                    } catch {
                      // ignore
                    }
                    setTopMoreOpen(false);
                    showToast(`已设为${opt.label}`);
                  }}
                  className={`h-[38px] rounded-[10px] border text-[13px] ${
                    swipeMode === opt.id
                      ? 'bg-[#111114] text-white border-[#111114] font-semibold'
                      : 'bg-white border-[#ECECEF] text-[#55555E]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setTopMoreOpen(false);
              setInfoSheetOpen(true);
            }}
            className="w-full h-[44px] rounded-[12px] border border-[#ECECEF] text-[14px] text-[#111114]"
          >
            查看本章信息
          </button>

          <button
            type="button"
            onClick={() => {
              exportChapterTxt(book, liveChapter, characters);
              setTopMoreOpen(false);
              showToast('已导出本章 TXT');
            }}
            className="w-full h-[44px] rounded-[12px] border border-[#ECECEF] text-[14px] text-[#111114]"
          >
            导出本章 TXT
          </button>
        </div>
      </BottomSheet>

      {/* 查看本章信息 */}
      <BottomSheet open={infoSheetOpen} onClose={() => setInfoSheetOpen(false)} title="本章信息">
        <div className="space-y-2.5 text-[13px]">
          <div className="flex justify-between py-2 border-b border-[#ECECEF]">
            <span className="text-[#8E8E96]">章节标题</span>
            <span className="text-[#111114] font-medium">
              {formatChapterDisplayTitle(chapter.order, title)}
            </span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#ECECEF]">
            <span className="text-[#8E8E96]">正文字数</span>
            <span className="text-[#111114] tabular-nums">
              {countWords(content).toLocaleString('zh-CN')} 字
            </span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#ECECEF]">
            <span className="text-[#8E8E96]">章节状态</span>
            <span className="text-[#111114]">{STATUS_LABEL[status]}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-[#ECECEF]">
            <span className="text-[#8E8E96]">最近保存</span>
            <span className="text-[#111114] tabular-nums">
              {new Date(lastSavedAt).toLocaleString('zh-CN')}
            </span>
          </div>
          {outline.trim() && (
            <div className="pt-1">
              <div className="text-[#8E8E96] mb-1">本章细纲</div>
              <div className="p-2.5 rounded-[8px] bg-[#F5F5F6] text-[#2E2E34] leading-relaxed">
                {outline}
              </div>
            </div>
          )}
        </div>
      </BottomSheet>

      {/* 70% 高度章节切换抽屉 */}
      <BottomSheet
        open={tocDrawerOpen}
        onClose={() => setTocDrawerOpen(false)}
        title={`目录（共 ${bookChapters.length} 章）`}
        maxHeightClass="h-[70vh] max-h-[70vh]"
      >
        <div className="divide-y divide-[#ECECEF]">
          {bookChapters.map((ch) => {
            const active = ch.id === chapter.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => void handleSwitchTargetChapter(ch)}
                className={`w-full py-3 px-2.5 flex items-center justify-between gap-2 text-left rounded-[6px] ${
                  active
                    ? 'bg-[#F5F5F6] border-l-[3px] border-l-[#111114] font-bold text-[#111114]'
                    : 'text-[#2E2E34]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[12px] text-[#8E8E96] font-mono tabular-nums shrink-0">
                    {formatChapterCode(ch.order)}
                  </span>
                  <span className="text-[14px] truncate">
                    {formatChapterDisplayTitle(ch.order, ch.title)}
                  </span>
                </div>
                <span className="text-[12px] text-[#8E8E96] tabular-nums shrink-0">
                  {ch.wordCount.toLocaleString('zh-CN')} 字
                </span>
              </button>
            );
          })}
        </div>
      </BottomSheet>

      {/* 章节管理 Sheet：56px 列表项（图标 + 文字 + 右箭头） */}
      <BottomSheet
        open={manageSheetOpen}
        onClose={() => setManageSheetOpen(false)}
        title="章节管理"
      >
        <div className="divide-y divide-[#ECECEF]">
          <button
            type="button"
            onClick={() => {
              setManageSheetOpen(false);
              enterEditMode(true);
            }}
            className="w-full h-[56px] px-1 flex items-center justify-between text-left hover:bg-[#FAFAFB]"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium text-[#111114]">
              <Edit3 className="w-[18px] h-[18px] stroke-[1.75] text-[#55555E]" />
              <span>编辑章节</span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#B4B4BA]" />
          </button>

          <button
            type="button"
            onClick={() => {
              setManageSheetOpen(false);
              requestRewrite();
            }}
            className="w-full h-[56px] px-1 flex items-center justify-between text-left hover:bg-[#FAFAFB]"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium text-[#111114]">
              <RefreshCw className="w-[18px] h-[18px] stroke-[1.75] text-[#55555E]" />
              <span>AI 重写本章</span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#B4B4BA]" />
          </button>

          <button
            type="button"
            onClick={() => {
              setManageSheetOpen(false);
              setContinueChoiceOpen(true);
            }}
            className="w-full h-[56px] px-1 flex items-center justify-between text-left hover:bg-[#FAFAFB]"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium text-[#111114]">
              <Sparkles className="w-[18px] h-[18px] stroke-[1.75] text-[#55555E]" />
              <span>AI 续写</span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#B4B4BA]" />
          </button>

          <button
            type="button"
            onClick={() => {
              setManageSheetOpen(false);
              setRenameOrDeleteOpen(true);
            }}
            className="w-full h-[56px] px-1 flex items-center justify-between text-left hover:bg-[#FAFAFB]"
          >
            <span className="flex items-center gap-3 text-[15px] font-medium text-[#111114]">
              <Trash2 className="w-[18px] h-[18px] stroke-[1.75] text-[#55555E]" />
              <span>重命名 / 删除本章</span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#B4B4BA]" />
          </button>
        </div>
      </BottomSheet>

      {/* AI 续写方式选择：追加到本章 or 作为新章节 */}
      <BottomSheet
        open={continueChoiceOpen}
        onClose={() => setContinueChoiceOpen(false)}
        title="AI 续写"
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => {
              setContinueChoiceOpen(false);
              setAiChip('续写');
              setAiDrawerOpen(true);
            }}
            className="w-full h-[48px] px-4 rounded-[12px] bg-[#111114] text-white text-[14px] font-semibold flex items-center justify-between"
          >
            <span>续写并追加到本章</span>
            <ChevronRight className="w-4 h-4 text-white/70" />
          </button>
          <button
            type="button"
            onClick={() => {
              setContinueChoiceOpen(false);
              if (!hasAnyAi) {
                showToast('请先配置 API 接口后生成新章节');
                onOpenApiConfig();
                return;
              }
              setContinueNextSheetOpen(true);
            }}
            className="w-full h-[48px] px-4 rounded-[12px] border border-[#ECECEF] text-[14px] font-medium text-[#111114] flex items-center justify-between"
          >
            <span>作为新章节生成（第 {getNextTargetChapterOrder(bookChapters)} 章）</span>
            <ChevronRight className="w-4 h-4 text-[#8E8E96]" />
          </button>
        </div>
      </BottomSheet>

      {/* 重命名 / 删除本章 二级操作 */}
      <BottomSheet
        open={renameOrDeleteOpen}
        onClose={() => setRenameOrDeleteOpen(false)}
        title={`管理第 ${chapter.order} 章`}
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => {
              setRenameOrDeleteOpen(false);
              setRenameDraft(title);
              setRenameOpen(true);
            }}
            className="w-full h-[46px] rounded-[12px] border border-[#ECECEF] text-[14px] font-medium text-[#111114]"
          >
            重命名章节
          </button>
          <button
            type="button"
            onClick={() => {
              setRenameOrDeleteOpen(false);
              setConfirmDeleteOpen(true);
            }}
            className="w-full h-[46px] rounded-[12px] border border-[#ECECEF] text-[14px] text-[#8E8E96]"
          >
            删除本章
          </button>
        </div>
      </BottomSheet>

      {/* 重命名弹窗 */}
      <BottomSheet
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title={`重命名第 ${chapter.order} 章`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const clean = stripLeadingChapterPrefix(renameDraft);
            setTitle(clean);
            setRenameOpen(false);
            await saveChapter({
              ...liveChapter,
              title: clean,
              updatedAt: Date.now(),
            });
            showToast('章节标题已更新');
          }}
          className="space-y-3"
        >
          <input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            maxLength={20}
            placeholder="章节标题（最多 20 字，留空则显示纯序号）"
            autoFocus
            className="w-full h-[44px] px-3.5 rounded-[10px] border border-[#ECECEF] bg-white text-[14px] text-[#111114]"
          />
          <button
            type="submit"
            className="w-full h-[44px] rounded-[22px] bg-[#111114] text-white text-[14px] font-semibold"
          >
            确定
          </button>
        </form>
      </BottomSheet>

      <AiGenerateDrawer
        open={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
        book={book}
        currentChapter={liveChapter}
        initialChip={aiChip}
        onApplyToChapter={handleApplyAiText}
        onOpenApiConfig={onOpenApiConfig}
        onOpenStyles={onOpenStyles}
      />

      <ContinueGenerateSheet
        open={rewriteOpen}
        book={book}
        lastChapter={prevChapter}
        rewriteChapter={liveChapter}
        allBookChapters={bookChapters}
        nextChapterNumber={chapter.order}
        onClose={() => setRewriteOpen(false)}
        onOpenApiConfig={onOpenApiConfig}
        onCompleted={(updated) => {
          setRewriteOpen(false);
          setTitle(stripLeadingChapterPrefix(updated.title));
          setContent(updated.content);
          setStatus(updated.status);
          lastKnownUpdatedAtRef.current = updated.updatedAt;
          setLastSavedAt(updated.updatedAt);
          dirtyRef.current = false;
          setSaveState('saved');
        }}
      />

      <ContinueGenerateSheet
        open={continueNextSheetOpen}
        book={book}
        lastChapter={bookChapters[bookChapters.length - 1] || liveChapter}
        allBookChapters={bookChapters}
        nextChapterNumber={getNextTargetChapterOrder(bookChapters)}
        onClose={() => setContinueNextSheetOpen(false)}
        onOpenApiConfig={onOpenApiConfig}
        onCompleted={(createdChapter) => {
          setContinueNextSheetOpen(false);
          onSwitchChapter(createdChapter);
          showToast(`已生成 ${formatChapterDisplayTitle(createdChapter.order, createdChapter.title)}`);
        }}
      />

      <ConfirmDialog
        open={rewriteConfirmOpen}
        title="AI 重写本章？"
        description="将用 AI 重写本章，当前内容会先另存为草稿。"
        confirmLabel="继续重写"
        cancelLabel="取消"
        onCancel={() => setRewriteConfirmOpen(false)}
        onConfirm={() => void executeRewriteWithBackup()}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="删除本章？"
        description={`删除「${formatChapterDisplayTitle(
          chapter.order,
          title
        )}」后，正文不可恢复，其后章节将自动重新编号。`}
        confirmLabel="确认删除"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={async () => {
          setConfirmDeleteOpen(false);
          await deleteChapter(chapter.id);
          showToast('已删除章节并重新编号');
          if (prevChapter) {
            onSwitchChapter(prevChapter);
          } else if (nextChapter) {
            onSwitchChapter(nextChapter);
          } else {
            onBack();
          }
        }}
      />

      <ConfirmDialog
        open={failDialogOpen}
        title="自动保存连续失败"
        description="本地浏览器写入连续 3 次未成功，可能是隐私模式限制或存储空间已满。建议立即复制正文或前往「备份与恢复」导出 JSON 备份。"
        confirmLabel="重新尝试保存"
        cancelLabel="知道了"
        onCancel={() => setFailDialogOpen(false)}
        onConfirm={() => {
          setFailDialogOpen(false);
          void flushSave();
        }}
      />
    </div>
  );
};
