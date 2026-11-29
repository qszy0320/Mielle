import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  List,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  Book,
  Chapter,
  Character,
  DraftRecord,
  LocalPreferences,
  UsageRecord,
  WritingStyle,
} from '../../types/mielle';
import {
  acquireGenerationLock,
  deleteFromStore,
  getChaptersByBookId,
  putToStore,
  recordWritingStat,
  releaseGenerationLock,
  renewGenerationLock,
} from '../../db/mielleDb';
import { saveReadingPosition } from '../../db/preferences';
import {
  countChineseWords,
  GenerationError,
  streamGenerateText,
} from '../../utils/aiClient';
import { assembleCodexPrompt } from '../../utils/codexBudget';
import { MusicPlayerCapsule } from '../music/MusicPlayerCapsule';
import { BottomSheet } from '../ui/BottomSheet';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/ToastProvider';

interface ReaderViewProps {
  book: Book;
  initialChapterId?: string;
  characters: Character[];
  styles: WritingStyle[];
  drafts: DraftRecord[];
  prefs: LocalPreferences;
  apiConfigured: boolean;
  onUpdatePrefs: (partial: Partial<LocalPreferences>) => void;
  onBack: () => void;
  onReload: () => Promise<void>;
}

export function ReaderView({
  book,
  initialChapterId,
  characters,
  styles,
  drafts,
  prefs,
  apiConfigured,
  onUpdatePrefs,
  onBack,
  onReload,
}: ReaderViewProps) {
  const { showToast } = useToast();
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [currentChapterId, setCurrentChapterId] = useState<string | null>(null);
  const [appendedChapters, setAppendedChapters] = useState<Chapter[]>([]);
  const [turnAnimKey, setTurnAnimKey] = useState(0);

  // Panels
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Continue Generation Sheet State
  const [genSheetOpen, setGenSheetOpen] = useState(false);
  const [genWhatToWrite, setGenWhatToWrite] = useState('');
  const [genWordCountInput, setGenWordCountInput] = useState(
    book.chapterWordCount ? String(book.chapterWordCount) : ''
  );
  const [genStyleId, setGenStyleId] = useState<string | null>(book.styleId);
  const [genStylePickerOpen, setGenStylePickerOpen] = useState(false);
  const [genConnectEnding, setGenConnectEnding] = useState(true);
  const [draftResumePrompt, setDraftResumePrompt] = useState<DraftRecord | null>(null);

  // Streaming State
  const [genPhase, setGenPhase] = useState<'form' | 'streaming' | 'error'>('form');
  const [streamingText, setStreamingText] = useState('');
  const [streamingChapterOrder, setStreamingChapterOrder] = useState(1);
  const [genErrorMsg, setGenErrorMsg] = useState('');
  const [resumeDraftPrefix, setResumeDraftPrefix] = useState('');

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const streamingTextRef = useRef('');
  const lastFlushLenRef = useRef(0);
  const lastFlushTimeRef = useRef(Date.now());
  const abortedByUserRef = useRef(false);
  const restoredScrollRef = useRef(false);

  streamingTextRef.current = streamingText;

  const loadBookChapters = useCallback(async () => {
    const list = await getChaptersByBookId(book.id);
    setChapters(list);
    setLoaded(true);
    return list;
  }, [book.id]);

  useEffect(() => {
    loadBookChapters().then((list) => {
      if (list.length === 0) return;

      const savedPos = prefs.readingPosition;
      if (initialChapterId) {
        const match = list.find((c) => c.id === initialChapterId);
        if (match) {
          setCurrentChapterId(match.id);
          return;
        }
      }
      if (savedPos && savedPos.bookId === book.id) {
        const match = list.find((c) => c.id === savedPos.chapterId);
        if (match) {
          setCurrentChapterId(match.id);
          return;
        }
        // Fallback when saved chapter was deleted
        const nearest = list[list.length - 1];
        setCurrentChapterId(nearest.id);
        showToast('原阅读章节已不存在，已回到最近章节开头');
        return;
      }
      setCurrentChapterId(list[0].id);
    });
  }, [book.id, initialChapterId, loadBookChapters]);

  // Restore scrollTop once chapters render
  useEffect(() => {
    if (!loaded || restoredScrollRef.current || !currentChapterId) return;
    const savedPos = prefs.readingPosition;
    if (
      savedPos &&
      savedPos.bookId === book.id &&
      savedPos.chapterId === currentChapterId &&
      !initialChapterId
    ) {
      requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = savedPos.scrollTop;
        }
      });
    }
    restoredScrollRef.current = true;
  }, [book.id, currentChapterId, initialChapterId, loaded, prefs.readingPosition]);

  // Persist reading position on scroll & leave
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || !currentChapterId) return;
    let timer: number | null = null;
    const persistPos = () => {
      saveReadingPosition({
        bookId: book.id,
        chapterId: currentChapterId,
        scrollTop: el.scrollTop,
      });
    };
    const onScroll = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(persistPos, 250);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (timer) window.clearTimeout(timer);
      persistPos();
      el.removeEventListener('scroll', onScroll);
    };
  }, [book.id, currentChapterId]);

  const currentIdx = useMemo(
    () => chapters.findIndex((c) => c.id === currentChapterId),
    [chapters, currentChapterId]
  );
  const currentChapter = currentIdx >= 0 ? chapters[currentIdx] : null;

  // All displayed chapters starting from currentChapter + any newly generated appended chapters
  const displayedEndChapter =
    appendedChapters.length > 0
      ? appendedChapters[appendedChapters.length - 1]
      : currentChapter;

  const isAtFinalCompletedChapter = useMemo(() => {
    if (!displayedEndChapter || chapters.length === 0) return false;
    const lastBookChapter = chapters[chapters.length - 1];
    return (
      displayedEndChapter.id === lastBookChapter.id &&
      lastBookChapter.status === 'completed'
    );
  }, [chapters, displayedEndChapter]);

  const nextOrder = (chapters[chapters.length - 1]?.order ?? 0) + 1;
  const pendingNextDraft = useMemo(
    () =>
      drafts.find(
        (d) =>
          d.bookId === book.id &&
          d.chapterOrder === nextOrder &&
          (d.status === 'aborted' || d.status === 'failed')
      ) ?? null,
    [book.id, drafts, nextOrder]
  );

  const selectChapter = (chapterId: string) => {
    setCurrentChapterId(chapterId);
    setAppendedChapters([]);
    setTurnAnimKey((k) => k + 1);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    saveReadingPosition({ bookId: book.id, chapterId, scrollTop: 0 });
  };

  const openContinueSheet = () => {
    if (!apiConfigured) {
      showToast('配置 API 后可开始生成');
      return;
    }
    if (pendingNextDraft && pendingNextDraft.content.trim()) {
      setDraftResumePrompt(pendingNextDraft);
      return;
    }
    setResumeDraftPrefix('');
    setGenPhase('form');
    setGenWordCountInput(book.chapterWordCount ? String(book.chapterWordCount) : '');
    setGenStyleId(book.styleId);
    setGenSheetOpen(true);
  };

  const flushContinuationDraft = useCallback(
    async (
      order: number,
      draftStatus: DraftRecord['status'],
      targetWords: number | null,
      errMsg?: string
    ) => {
      const record: DraftRecord = {
        id: `draft-${book.id}-ch${order}`,
        bookId: book.id,
        chapterId: `ch-${book.id}-${order}`,
        chapterOrder: order,
        title: `第${order}章`,
        content: streamingTextRef.current,
        targetWords,
        status: draftStatus,
        errorMessage: errMsg,
        updatedAt: Date.now(),
      };
      await putToStore('drafts', record).catch(() => {});
      lastFlushLenRef.current = streamingTextRef.current.length;
      lastFlushTimeRef.current = Date.now();
    },
    [book.id]
  );

  const startContinuation = async (prefixText = resumeDraftPrefix) => {
    if (!acquireGenerationLock()) {
      showToast('另一个标签页正在执行生成任务');
      return;
    }

    const order = nextOrder;
    const targetNum = Number.parseInt(genWordCountInput.trim(), 10);
    const targetWords =
      Number.isFinite(targetNum) && targetNum > 0 ? targetNum : null;

    setStreamingChapterOrder(order);
    setStreamingText(prefixText);
    streamingTextRef.current = prefixText;
    lastFlushLenRef.current = prefixText.length;
    lastFlushTimeRef.current = Date.now();
    abortedByUserRef.current = false;
    setGenErrorMsg('');
    setGenPhase('streaming');

    const ctrl = new AbortController();
    abortCtrlRef.current = ctrl;

    const prevChapter = chapters[chapters.length - 1];
    const bookChars = characters.filter((c) => book.characterIds.includes(c.id));
    const codexResult = assembleCodexPrompt(
      book.codex,
      bookChars,
      book.characterIds
    );
    const activeStyle = styles.find((s) => s.id === genStyleId);

    const sysPrompt = [
      `你是长篇小说作家。请直接续写第 ${order} 章正文，第一行可写章标题（例如：第${order}章 标题），空一行后写正文，不要输出多余解释。`,
      activeStyle
        ? `文风要求：${activeStyle.name} — ${activeStyle.description}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const prevEnding =
      genConnectEnding && prevChapter
        ? `\n【上一章（${prevChapter.title}）结尾原文】\n${prevChapter.content.slice(-1200)}`
        : '';

    const userPrompt = [
      `书名：《${book.title}》`,
      codexResult.assembledText,
      prevEnding,
      genWhatToWrite.trim()
        ? `\n【本章剧情要求】\n${genWhatToWrite.trim()}`
        : '\n【本章剧情要求】请自然承接上一章与大纲脉络继续推进。',
      targetWords
        ? `\n【字数目标】约 ${targetWords} 字`
        : '\n【字数目标】约 2000–3000 字',
      prefixText.trim()
        ? `\n【已有草稿，请紧接下文续写】\n${prefixText}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    await flushContinuationDraft(order, 'generating', targetWords);

    const lockTimer = window.setInterval(() => {
      renewGenerationLock();
    }, 5000);

    try {
      const generated = await streamGenerateText({
        prompt: userPrompt,
        systemInstruction: sysPrompt,
        model: prefs.selectedModel,
        signal: ctrl.signal,
        onChunk: (_c, acc) => {
          const full = prefixText ? `${prefixText}${acc}` : acc;
          streamingTextRef.current = full;
          setStreamingText(full);

          if (
            full.length - lastFlushLenRef.current >= 400 ||
            Date.now() - lastFlushTimeRef.current >= 3000
          ) {
            flushContinuationDraft(order, 'generating', targetWords);
          }
        },
      });

      window.clearInterval(lockTimer);
      releaseGenerationLock();
      if (abortedByUserRef.current) return;

      const finalRaw = prefixText ? `${prefixText}${generated}` : generated;
      const lines = finalRaw.split('\n');
      let chTitle = `第${order}章`;
      let bodyText = finalRaw.trim();
      if (lines[0] && /^第[一二三四五六七八九十百千0-9]+章/.test(lines[0].trim())) {
        chTitle = lines[0].trim().slice(0, 40);
        bodyText = lines.slice(1).join('\n').trim();
      }

      const words = countChineseWords(bodyText);
      const now = Date.now();
      const newChapter: Chapter = {
        id: `ch-${book.id}-${order}-${now}`,
        bookId: book.id,
        order,
        title: chTitle,
        content: bodyText,
        wordCount: words,
        status: 'completed',
        createdAt: now,
        updatedAt: now,
      };
      await putToStore('chapters', newChapter);
      await deleteFromStore('drafts', `draft-${book.id}-ch${order}`).catch(() => {});

      const usage: UsageRecord = {
        id: `usage-${now}`,
        bookId: book.id,
        bookTitle: book.title,
        operationType: '续写章节',
        wordsGenerated: words,
        model: prefs.selectedModel,
        createdAt: now,
      };
      await putToStore('usage', usage);
      await recordWritingStat({ wordsWritten: words, chaptersGenerated: 1 });

      const updatedList = await loadBookChapters();
      setAppendedChapters((prev) => [...prev, newChapter]);
      setGenSheetOpen(false);
      setGenPhase('form');
      setGenWhatToWrite('');
      setStreamingText('');
      setResumeDraftPrefix('');
      await onReload();
      if (updatedList.length > 0) {
        showToast(`${newChapter.title} 已续写完成`);
      }
    } catch (err) {
      window.clearInterval(lockTimer);
      releaseGenerationLock();
      if (abortedByUserRef.current) return;
      const msg = err instanceof Error ? err.message : '续写生成失败';
      await flushContinuationDraft(order, 'failed', targetWords, msg);
      setGenErrorMsg(msg);
      setGenPhase('error');
    }
  };

  const handleAbortContinuation = async () => {
    abortedByUserRef.current = true;
    abortCtrlRef.current?.abort();
    releaseGenerationLock();
    const targetNum = Number.parseInt(genWordCountInput.trim(), 10);
    const targetWords = Number.isFinite(targetNum) ? targetNum : null;
    await flushContinuationDraft(streamingChapterOrder, 'aborted', targetWords);
    await onReload();
    setGenSheetOpen(false);
    setGenPhase('form');
    showToast('已保存为下一章草稿');
  };

  const activeGenStyle = styles.find((s) => s.id === genStyleId) ?? null;
  const targetWordNum = Number.parseInt(genWordCountInput.trim(), 10);
  const streamingWords = countChineseWords(streamingText);

  const visibleChapters = useMemo(() => {
    if (!currentChapter) return [];
    const seen = new Set<string>([currentChapter.id]);
    const list = [currentChapter];
    for (const ch of appendedChapters) {
      if (!seen.has(ch.id)) {
        seen.add(ch.id);
        list.push(ch);
      }
    }
    return list;
  }, [appendedChapters, currentChapter]);

  return (
    <div className="flex h-screen flex-col bg-[var(--bg-canvas)]">
      {/* Top Reader Bar */}
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--border-l2)] px-4 py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回"
          className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1 px-2 text-center">
          <div className="truncate text-[14px] font-semibold text-[var(--text-l3)]">
            {book.title}
          </div>
          {currentChapter && (
            <div className="truncate text-[11px] text-[var(--text-muted)]">
              {currentChapter.title}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTocOpen(true)}
            aria-label="目录"
            className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
          >
            <List className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="阅读设置"
            className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Scrollable Reader Content */}
      <main
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-5 pb-32 pt-8 sm:px-8"
      >
        <div key={turnAnimKey} className="animate-reader-turn mx-auto max-w-2xl">
          {!loaded ? (
            <div className="space-y-4">
              <div className="animate-skeleton h-6 w-40 rounded bg-[var(--bg-l1)]" />
              <div className="animate-skeleton h-4 w-full rounded bg-[var(--bg-l1)]" />
              <div className="animate-skeleton h-4 w-5/6 rounded bg-[var(--bg-l1)]" />
            </div>
          ) : visibleChapters.length === 0 ? (
            <div className="py-16 text-center text-[14px] text-[var(--text-muted)]">
              本书暂无章节内容，可返回书籍详情创建或生成第一章。
            </div>
          ) : (
            <div>
              {visibleChapters.map((ch, idx) => (
                <article key={ch.id}>
                  {idx > 0 && (
                    <div className="my-12 flex flex-col items-center">
                      <div className="h-px w-full bg-[var(--border-l2)]" />
                      <span className="font-mono-tabular -mt-2.5 bg-[var(--bg-canvas)] px-3 text-[11px] text-[var(--text-muted)]">
                        第 {ch.order} 章
                      </span>
                    </div>
                  )}
                  <h2 className="font-serif-editorial text-[22px] font-semibold leading-snug text-[var(--text-l3)]">
                    {ch.title}
                  </h2>
                  <div
                    style={{
                      fontSize: `${prefs.readerFontSize}px`,
                      lineHeight: prefs.readerLineHeight,
                    }}
                    className="font-serif-editorial mt-6 whitespace-pre-wrap text-[var(--text-l3)]"
                  >
                    {ch.content}
                  </div>
                </article>
              ))}

              {/* Synchronous streaming preview appended at end of Reader */}
              {genPhase === 'streaming' && (
                <article className="mt-12">
                  <div className="mb-10 flex flex-col items-center">
                    <div className="h-px w-full bg-[var(--border-l2)]" />
                    <span className="font-mono-tabular -mt-2.5 bg-[var(--bg-canvas)] px-3 text-[11px] text-[var(--text-muted)]">
                      第 {streamingChapterOrder} 章 · 生成中
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: `${prefs.readerFontSize}px`,
                      lineHeight: prefs.readerLineHeight,
                    }}
                    className="font-serif-editorial whitespace-pre-wrap text-[var(--text-l3)]"
                  >
                    {streamingText}
                    <span
                      aria-hidden="true"
                      className="animate-cursor ml-0.5 inline-block h-[18px] w-[2px] align-middle bg-[var(--text-l3)]"
                    />
                  </div>
                </article>
              )}

              {/* Chapter-end Continue Generate Capsule (ONLY last chapter & completed) */}
              {isAtFinalCompletedChapter && genPhase !== 'streaming' && (
                <div className="mt-[40px] flex justify-center">
                  <button
                    type="button"
                    onClick={openContinueSheet}
                    className="pressable inline-flex h-[36px] items-center gap-1.5 rounded-full border border-[var(--border-l2)] bg-[var(--bg-l1)] px-[18px] text-[13px] font-medium text-[var(--text-l4)] active:bg-[var(--bg-l1-active)]"
                  >
                    <span>
                      {pendingNextDraft ? '继续生成（有草稿）' : '继续生成'}
                    </span>
                    <Plus className="h-3 w-3" strokeWidth={2} />
                  </button>
                </div>
              )}

              {/* Prev / Next Chapter Nav */}
              {chapters.length > 1 && (
                <div className="mt-14 flex items-center justify-between border-t border-[var(--border-l2)] pt-5">
                  <button
                    type="button"
                    disabled={currentIdx <= 0}
                    onClick={() =>
                      currentIdx > 0 && selectChapter(chapters[currentIdx - 1].id)
                    }
                    className="pressable inline-flex items-center gap-1 rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3.5 py-2 text-[13px] text-[var(--text-l3)] disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>上一章</span>
                  </button>
                  <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                    {currentIdx + 1} / {chapters.length}
                  </span>
                  <button
                    type="button"
                    disabled={currentIdx < 0 || currentIdx >= chapters.length - 1}
                    onClick={() =>
                      currentIdx < chapters.length - 1 &&
                      selectChapter(chapters[currentIdx + 1].id)
                    }
                    className="pressable inline-flex items-center gap-1 rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3.5 py-2 text-[13px] text-[var(--text-l3)] disabled:opacity-35"
                  >
                    <span>下一章</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Fixed Compact Reader Music Capsule */}
      <MusicPlayerCapsule
        compact
        grayscaleCovers={prefs.grayscaleCovers}
        hidden={!prefs.showReaderPlayer}
      />

      {/* TOC Bottom Sheet */}
      <BottomSheet open={tocOpen} onClose={() => setTocOpen(false)} title="目录">
        <div className="space-y-1 p-4 pb-8">
          {chapters.map((ch) => {
            const active = ch.id === currentChapter?.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  selectChapter(ch.id);
                  setTocOpen(false);
                }}
                className={`pressable flex w-full items-center justify-between rounded-[10px] px-3.5 py-2.5 text-left ${
                  active
                    ? 'bg-[var(--bg-l1)] font-semibold text-[var(--text-l3)]'
                    : 'text-[var(--text-l4)] hover:bg-[var(--bg-l1)]/60'
                }`}
              >
                <span className="truncate text-[14px]">{ch.title}</span>
                <span className="font-mono-tabular ml-2 shrink-0 text-[12px] text-[var(--text-muted)]">
                  {ch.wordCount} 字
                </span>
              </button>
            );
          })}
        </div>
      </BottomSheet>

      {/* Reader Settings Sheet */}
      <BottomSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="阅读设置"
      >
        <div className="space-y-4 p-4 pb-8">
          <div className="flex items-center justify-between">
            <span className="text-[14px] text-[var(--text-l3)]">字号</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdatePrefs({
                    readerFontSize: Math.max(14, prefs.readerFontSize - 1),
                  })
                }
                className="pressable h-8 w-10 rounded-[8px] border border-[var(--border-l2)] bg-[var(--bg-l1)] text-[13px]"
              >
                A-
              </button>
              <span className="font-mono-tabular w-10 text-center text-[13px]">
                {prefs.readerFontSize}
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdatePrefs({
                    readerFontSize: Math.min(24, prefs.readerFontSize + 1),
                  })
                }
                className="pressable h-8 w-10 rounded-[8px] border border-[var(--border-l2)] bg-[var(--bg-l1)] text-[13px]"
              >
                A+
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-[var(--border-l2)] pt-4">
            <div>
              <div className="text-[14px] text-[var(--text-l3)]">阅读页显示播放器</div>
              <div className="text-[11px] text-[var(--text-muted)]">
                关闭后隐藏胶囊，但音乐继续播放
              </div>
            </div>
            <Switch
              checked={prefs.showReaderPlayer}
              onChange={(v) => onUpdatePrefs({ showReaderPlayer: v })}
              ariaLabel="阅读页显示播放器"
            />
          </div>
        </div>
      </BottomSheet>

      {/* Generate Next Chapter Sheet */}
      <BottomSheet
        open={genSheetOpen}
        onClose={() => {
          if (genPhase !== 'streaming') {
            setGenSheetOpen(false);
          }
        }}
        title="生成下一章"
      >
        {genPhase === 'form' && (
          <div className="space-y-4 p-4 pb-8">
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-l4)]">
                本章写什么
              </label>
              <textarea
                rows={3}
                value={genWhatToWrite}
                onChange={(e) => setGenWhatToWrite(e.target.value)}
                placeholder="留空则由 AI 根据上一章与大纲自动接续"
                className="mt-1.5 w-full resize-none rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3 text-[14px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium text-[var(--text-l4)]">
                本章字数
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={200}
                  max={20000}
                  step={100}
                  value={genWordCountInput}
                  onChange={(e) => setGenWordCountInput(e.target.value)}
                  placeholder="留空不限制"
                  className="font-mono-tabular h-9 min-w-[120px] flex-1 rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[13px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
                />
                {[2000, 3000, 4000, 5000].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setGenWordCountInput(String(num))}
                    className={`pressable font-mono-tabular h-8 rounded-full border px-2.5 text-[12px] font-medium ${
                      genWordCountInput === String(num)
                        ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                        : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
                    }`}
                  >
                    {num}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between py-1">
              <span className="text-[13px] text-[var(--text-l4)]">沿用本书文风</span>
              <button
                type="button"
                onClick={() => setGenStylePickerOpen(true)}
                className="pressable rounded-full border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 py-1 text-[13px] font-medium text-[var(--text-l3)]"
              >
                {activeGenStyle ? activeGenStyle.name : '未指定'}
              </button>
            </div>

            <div className="flex items-center justify-between py-1">
              <span className="text-[13px] text-[var(--text-l3)]">衔接上一章结尾</span>
              <Switch
                checked={genConnectEnding}
                onChange={setGenConnectEnding}
                ariaLabel="衔接上一章结尾"
              />
            </div>

            <button
              type="button"
              onClick={() => startContinuation(resumeDraftPrefix)}
              className="pressable h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-semibold text-[var(--bg-canvas)]"
            >
              开始生成
            </button>
          </div>
        )}

        {genPhase === 'streaming' && (
          <div className="flex flex-col p-4 pb-6">
            <div className="font-serif-editorial max-h-[40vh] overflow-y-auto rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3.5 whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--text-l3)]">
              {streamingText || '正在衔接上下文构思…'}
              <span
                aria-hidden="true"
                className="animate-cursor ml-0.5 inline-block h-[15px] w-[2px] align-middle bg-[var(--text-l3)]"
              />
            </div>
            <div className="mt-4 flex items-center justify-between">
              <span className="font-mono-tabular text-[13px] text-[var(--text-l4)]">
                已生成 {streamingWords} 字
                {Number.isFinite(targetWordNum) && targetWordNum > 0
                  ? ` / 目标 ${targetWordNum} 字`
                  : ''}
              </span>
              <button
                type="button"
                onClick={handleAbortContinuation}
                className="text-pressable text-[13px] font-medium text-[var(--text-l3)]"
              >
                中止
              </button>
            </div>
          </div>
        )}

        {genPhase === 'error' && (
          <div className="space-y-4 p-4 pb-8 text-center">
            <p className="text-[14px] text-[var(--text-l3)]">
              {genErrorMsg || '生成失败'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setGenSheetOpen(false)}
                className="pressable h-10 flex-1 rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] text-[13px] font-medium text-[var(--text-l4)]"
              >
                关闭
              </button>
              <button
                type="button"
                onClick={() => startContinuation(streamingTextRef.current)}
                className="pressable h-10 flex-1 rounded-[10px] bg-[var(--ink-black)] text-[13px] font-medium text-[var(--bg-canvas)]"
              >
                重试
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* Temp Style Swap Sheet */}
      <BottomSheet
        open={genStylePickerOpen}
        onClose={() => setGenStylePickerOpen(false)}
        title="临时更换本章文风"
        zIndexClass="z-[60]"
      >
        <div className="space-y-2 p-4 pb-8">
          <button
            type="button"
            onClick={() => {
              setGenStyleId(null);
              setGenStylePickerOpen(false);
            }}
            className="pressable w-full rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4 py-3 text-left text-[14px]"
          >
            不指定
          </button>
          {styles.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setGenStyleId(s.id);
                setGenStylePickerOpen(false);
              }}
              className="pressable flex w-full items-center justify-between rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4 py-3 text-left"
            >
              <span className="text-[14px] font-medium text-[var(--text-l3)]">
                {s.name}
              </span>
              <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                {s.wordCount} 字
              </span>
            </button>
          ))}
        </div>
      </BottomSheet>

      {/* Prompt when aborted next-chapter draft exists */}
      <ConfirmDialog
        open={draftResumePrompt !== null}
        title="检测到下一章草稿"
        description={`上一轮已保存 ${countChineseWords(draftResumePrompt?.content || '')} 字草稿，是否接着上次续写？`}
        confirmLabel="接着上次续写"
        cancelLabel="取消"
        secondaryAction={{
          label: '重新开始',
          onClick: async () => {
            if (draftResumePrompt) {
              await deleteFromStore('drafts', draftResumePrompt.id);
              await onReload();
            }
            setDraftResumePrompt(null);
            setResumeDraftPrefix('');
            setGenPhase('form');
            setGenSheetOpen(true);
          },
        }}
        onCancel={() => setDraftResumePrompt(null)}
        onConfirm={() => {
          const text = draftResumePrompt?.content || '';
          setDraftResumePrompt(null);
          setResumeDraftPrefix(text);
          setGenPhase('form');
          setGenSheetOpen(true);
        }}
      />
    </div>
  );
}
