import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WorldBookOverflowModal } from '../components/modals/WorldBookOverflowModal';
import { AiErrorCard } from '../components/ui/AiErrorCard';
import { WorldBookInjectionFooter } from '../components/ui/WorldBookInjectionFooter';
import { useApp } from '../context/AppContext';
import { ApiRequestError, cleanGeneratedNovelText, streamUnifiedAi } from '../services/aiClient';
import { buildNovelContext, HighWorldBookOverflowItem } from '../services/contextBuilder';
import { AiPersonaMode, Chapter, GenerationDraft, WorldBookInjectionSummary } from '../types/models';
import {
  clearBgHeartbeat,
  formatDurationMmSs,
  startSilentAudioKeepAlive,
  stitchResumedContent,
  stopSilentAudioKeepAlive,
  writeBgHeartbeat,
} from '../utils/bgKeepAlive';
import { formatChapterDisplayTitle, parseGeneratedChapterOutput } from '../utils/chapter';
import { countWords, uid } from '../utils/format';
import { sendGenerationNotification } from '../utils/pwa';
import {
  acquireGenLock,
  DEFAULT_BG_GEN_SETTINGS,
  releaseGenLock,
  renewGenLock,
} from '../utils/storage';

interface GeneratingChapterViewProps {
  bookId: string;
  selectedCharIds?: string[];
  initialDraft?: GenerationDraft;
  onCompleteToReader: (bookId: string, chapterId: string) => void;
  onAbortToDetail: (bookId: string) => void;
  onSkipToDetail: (bookId: string) => void;
  onOpenApiConfig?: () => void;
  onJumpToWorldBookEntry?: (worldBookId: string, entryId: string) => void;
}

export const GeneratingChapterView: React.FC<GeneratingChapterViewProps> = ({
  bookId,
  selectedCharIds,
  initialDraft,
  onCompleteToReader,
  onAbortToDetail,
  onSkipToDetail,
  onOpenApiConfig,
  onJumpToWorldBookEntry,
}) => {
  const {
    books,
    volumes,
    chapters,
    characters,
    worldBooks,
    aiPersona,
    styles,
    settings,
    activeApiProfile,
    proxyPrefix,
    saveBook,
    saveChapter,
    saveVolume,
    saveDraft,
    deleteDraft,
    markDraftLive,
    setBgCompletedNotice,
    addGenerationLog,
    addUsageRecord,
    showToast,
  } = useApp();

  const book = useMemo(() => books.find((b) => b.id === bookId), [books, bookId]);
  const bookVolumes = useMemo(
    () => volumes.filter((v) => v.bookId === bookId).sort((a, b) => a.order - b.order),
    [volumes, bookId]
  );
  const targetOrder = Math.max(1, initialDraft?.targetOrder || initialDraft?.chapterNumber || 1);
  const existingCh1 = useMemo(
    () =>
      chapters
        .filter((c) => c.bookId === bookId)
        .find((c) => c.order === targetOrder),
    [chapters, bookId, targetOrder]
  );

  const [streamText, setStreamText] = useState(initialDraft?.content || '');
  const [status, setStatus] = useState<'generating' | 'error' | 'aborted' | 'blocked'>('generating');
  const [errorObj, setErrorObj] = useState<ApiRequestError | null>(null);
  const [overflowItems, setOverflowItems] = useState<HighWorldBookOverflowItem[]>([]);
  const [overflowModalOpen, setOverflowModalOpen] = useState(false);
  const [injectionMeta, setInjectionMeta] = useState<{
    personaMode: AiPersonaMode;
    worldBookInjection: WorldBookInjectionSummary;
    settingConflicts: string[];
    compressedNotice?: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const streamTextRef = useRef(streamText);
  streamTextRef.current = streamText;
  const startedRef = useRef(false);
  const draftIdRef = useRef(initialDraft?.id || uid('draft'));
  const lastSavedCharsRef = useRef(0);
  const lastSavedAtRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const parsedDisplay = useMemo(
    () => parseGeneratedChapterOutput(streamText, targetOrder),
    [streamText, targetOrder]
  );
  const liveWordCount = useMemo(
    () => countWords(parsedDisplay.content),
    [parsedDisplay.content]
  );

  const ensureVolumeId = useCallback(async () => {
    if (bookVolumes[0]) return bookVolumes[0].id;
    const volId = uid('vol');
    await saveVolume({
      id: volId,
      bookId,
      title: '第一卷',
      order: 1,
      createdAt: Date.now(),
    });
    return volId;
  }, [bookId, bookVolumes, saveVolume]);

  const persistDraftNow = useCallback(
    async (
      text: string,
      draftStatus: 'generating' | 'aborted' | 'error' = 'generating',
      errCode?: number,
      errMsg?: string
    ) => {
      if (!text.trim() || !book) return;
      const now = Date.now();
      const parsed = parseGeneratedChapterOutput(text, targetOrder);
      await saveDraft({
        id: draftIdRef.current,
        bookId,
        bookTitle: book.title,
        chapterNumber: targetOrder,
        targetOrder,
        chapterTitle: parsed.title,
        content: text,
        prompt: initialDraft?.prompt || `自动生成第 ${targetOrder} 章`,
        targetWords: book.chapterWordCount ?? null,
        status: draftStatus,
        errorStatus: errCode,
        errorMessage: errMsg,
        createdAt: initialDraft?.createdAt || now,
        updatedAt: now,
      });
      lastSavedCharsRef.current = text.length;
      lastSavedAtRef.current = now;
    },
    [book, bookId, initialDraft?.createdAt, initialDraft?.prompt, saveDraft, targetOrder]
  );

  const runGeneration = useCallback(async () => {
    if (!book) return;

    const bgSettings = settings.backgroundGen || DEFAULT_BG_GEN_SETTINGS;
    if (bgSettings.enabled && bgSettings.keepAliveMode === 'silent-audio') {
      const keepRes = startSilentAudioKeepAlive();
      if (keepRes.firstTimeHint) {
        showToast('已启用后台保活辅助，生成期间请勿强制关闭应用', { durationMs: 3200 });
      }
    }

    const chosenCharIds =
      selectedCharIds && selectedCharIds.length > 0
        ? selectedCharIds
        : characters.filter((c) => c.linkedBookIds.includes(book.id)).map((c) => c.id);

    const activeStyle = book.styleId
      ? styles.find((s) => s.id === book.styleId) || null
      : null;

    const targetWords = book.chapterWordCount ?? null;
    const wordRule =
      targetWords && targetWords > 0
        ? `目标字数约 ${targetWords} 字左右。`
        : '字数由你根据节奏自行决定，通常为 2000–3000 字。';

    const resumePrefix = streamTextRef.current.trim()
      ? `\n\n【已生成部分（请无缝接着往下写，不要重复已写内容）】\n${streamTextRef.current.slice(-1500)}`
      : '';

    const instruction = [
      `请创作小说《${book.title}》的第 ${targetOrder} 章正文。`,
      wordRule,
      streamTextRef.current.trim()
        ? `请直接续写未完成的第 ${targetOrder} 章正文，保持叙事流畅自然。`
        : `请在第一行用 \`TITLE: 章节标题\` 格式给出不超过 20 字的纯章节标题（不要自带「第${targetOrder}章」序号），空一行后直接输出小说正文，不要任何解释、前言或后记。`,
      resumePrefix,
    ]
      .filter(Boolean)
      .join('\n');

    const prevChapters = chapters
      .filter((c) => c.bookId === book.id && c.order < targetOrder)
      .sort((a, b) => a.order - b.order);

    const ctx = buildNovelContext({
      book,
      chapters: prevChapters,
      currentChapter: prevChapters[prevChapters.length - 1],
      characters,
      worldBooks,
      aiPersona,
      writingStyle: activeStyle,
      selectedCharacterIds: chosenCharIds,
      featuredCharacterIds: chosenCharIds,
      targetWords,
      instruction,
    });

    setInjectionMeta({
      personaMode: ctx.personaMode,
      worldBookInjection: ctx.worldBookInjection,
      settingConflicts: ctx.settingConflicts,
      compressedNotice: ctx.compressedNotice,
    });

    if (ctx.highOverflowTop3 && ctx.highOverflowTop3.length > 0) {
      stopSilentAudioKeepAlive();
      setOverflowItems(ctx.highOverflowTop3);
      setOverflowModalOpen(true);
      setStatus('blocked');
      return;
    }

    const lockLabel = `${book.id}:ch${targetOrder}`;
    const lockResult = acquireGenLock(lockLabel);
    if (!lockResult.ok) {
      showToast('另一标签页正在生成，已接管当前生成任务');
    }

    setStatus('generating');
    setErrorObj(null);

    const genStartedAt = Date.now();
    const controller = new AbortController();
    abortRef.current = controller;

    markDraftLive(draftIdRef.current, true);
    writeBgHeartbeat(draftIdRef.current);

    const renewTimer = window.setInterval(() => {
      renewGenLock(lockLabel);
    }, 8000);
    const hbTimer = window.setInterval(() => {
      writeBgHeartbeat(draftIdRef.current);
    }, 1000);

    const basePrefix = streamTextRef.current;

    try {
      const generatedDelta = await streamUnifiedAi({
        activeApiProfile: activeApiProfile || null,
        proxyPrefix,
        messages: ctx.messages,
        signal: controller.signal,
        usageMeta: {
          actionType: `自动生成第 ${targetOrder} 章`,
          injectedChars: ctx.injectedChars,
          personaMode: ctx.personaMode,
          onUsageSaved: (rec) => addUsageRecord(rec),
        },
        callbacks: {
          onToken: (_chunk, fullChunkText) => {
            const combined = basePrefix
              ? stitchResumedContent(basePrefix, fullChunkText)
              : fullChunkText;
            setStreamText(combined);

            const now = Date.now();
            if (
              combined.length - lastSavedCharsRef.current >= 400 ||
              now - lastSavedAtRef.current >= 3000
            ) {
              void persistDraftNow(combined);
            }

            if (scrollRef.current) {
              scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
            }
          },
          onParamDowngraded: (paramName) => {
            showToast(`该模型不支持 ${paramName}，已自动忽略`);
          },
          onContextCompressed: () => {
            showToast('上下文超出模型窗口，已自动精简后重试');
          },
        },
      });

      const finalRaw = basePrefix ? stitchResumedContent(basePrefix, generatedDelta) : generatedDelta;
      const parsed = parseGeneratedChapterOutput(finalRaw, targetOrder);
      const cleanedBody = cleanGeneratedNovelText(
        parsed.content || finalRaw.trim(),
        formatChapterDisplayTitle(targetOrder, parsed.title)
      );
      const finalBody = cleanedBody || parsed.content || finalRaw.trim();
      const volumeId = await ensureVolumeId();
      const now = Date.now();
      const durationMs = now - genStartedAt;

      const chapter: Chapter = {
        id: existingCh1?.id || uid('ch'),
        bookId: book.id,
        volumeId,
        title: parsed.title,
        content: finalBody,
        order: targetOrder,
        status: 'generated',
        wordCount: countWords(finalBody),
        featuredCharacterIds: chosenCharIds,
        createdAt: existingCh1?.createdAt || now,
        updatedAt: now,
      };

      await saveChapter(chapter);
      await saveBook({ ...book, updatedAt: now });
      await deleteDraft(draftIdRef.current);
      await addGenerationLog({
        id: uid('log'),
        bookId: book.id,
        bookTitle: book.title,
        chapterId: chapter.id,
        chapterTitle: formatChapterDisplayTitle(chapter.order, chapter.title),
        prompt: `自动生成第 ${targetOrder} 章`,
        model: activeApiProfile?.defaultModel || 'gemini-4-hydrogen',
        profileName: activeApiProfile?.name || '内置引擎',
        styleName: activeStyle?.name,
        outputPreview: chapter.content.slice(0, 120),
        wordsGenerated: chapter.wordCount,
        injectedCharacters: ctx.injectedCharacters,
        injectedContextText: ctx.injectedContextText,
        personaMode: ctx.personaMode,
        worldBookInjection: ctx.worldBookInjection,
        settingConflicts: ctx.settingConflicts,
        createdAt: now,
      });

      if (document.visibilityState === 'hidden' && bgSettings.enabled && bgSettings.notifyOnComplete) {
        const res = await sendGenerationNotification({
          bookId: book.id,
          chapterId: chapter.id,
          title: `《${book.title}》第 ${targetOrder} 章已生成`,
          body: `${chapter.wordCount.toLocaleString('zh-CN')} 字 · 用时 ${formatDurationMmSs(durationMs)}`,
          tag: `mielle-gen-${book.id}-${targetOrder}`,
        });
        if (res !== 'shown') {
          setBgCompletedNotice({
            bookId: book.id,
            bookTitle: book.title,
            chapterId: chapter.id,
            chapterNumber: targetOrder,
            wordsCount: chapter.wordCount,
            durationMs,
          });
        }
      } else {
        showToast(`第 ${targetOrder} 章已生成`);
      }
      onCompleteToReader(book.id, chapter.id);
    } catch (err) {
      if (controller.signal.aborted && !err) {
        return;
      }
      if (status === 'aborted') {
        return;
      }
      const apiErr =
        err instanceof ApiRequestError
          ? err
          : new ApiRequestError(err instanceof Error ? err.message : '生成失败，请重试', String(err));
      await persistDraftNow(streamTextRef.current, 'error', apiErr.status, apiErr.zhReason);
      setStatus('error');
      setErrorObj(apiErr);
      if (document.visibilityState === 'hidden' && bgSettings.enabled && bgSettings.notifyOnComplete) {
        void sendGenerationNotification({
          bookId: book.id,
          title: `《${book.title}》第 ${targetOrder} 章生成中断`,
          body: `${apiErr.zhReason}（已保留草稿，点此恢复）`,
          tag: `mielle-gen-err-${book.id}-${targetOrder}`,
        });
      }
    } finally {
      window.clearInterval(renewTimer);
      window.clearInterval(hbTimer);
      clearBgHeartbeat();
      stopSilentAudioKeepAlive();
      markDraftLive(draftIdRef.current, false);
      releaseGenLock();
    }
  }, [
    activeApiProfile,
    addGenerationLog,
    addUsageRecord,
    aiPersona,
    book,
    chapters,
    characters,
    deleteDraft,
    ensureVolumeId,
    existingCh1,
    markDraftLive,
    onCompleteToReader,
    persistDraftNow,
    proxyPrefix,
    saveBook,
    saveChapter,
    selectedCharIds,
    setBgCompletedNotice,
    settings.backgroundGen,
    showToast,
    status,
    styles,
    targetOrder,
    worldBooks,
  ]);

  useEffect(() => {
    if (startedRef.current || !book) return;
    startedRef.current = true;
    void runGeneration();
    return () => {
      abortRef.current?.abort();
      clearBgHeartbeat();
      stopSilentAudioKeepAlive();
      markDraftLive(draftIdRef.current, false);
      releaseGenLock();
    };
  }, [book, markDraftLive, runGeneration]);

  // 绝不创建「有章无文」的空壳章节；仅保留在 drafts 中作为草稿占位行
  const handleAbort = async () => {
    setStatus('aborted');
    abortRef.current?.abort();
    clearBgHeartbeat();
    stopSilentAudioKeepAlive();
    markDraftLive(draftIdRef.current, false);
    const raw = streamTextRef.current;
    if (raw.trim()) {
      await persistDraftNow(raw, 'aborted');
      showToast('已保存草稿，可在目录继续生成');
    } else {
      await deleteDraft(draftIdRef.current);
      showToast('已取消生成');
    }
    onAbortToDetail(bookId);
  };

  const handleSkip = async () => {
    clearBgHeartbeat();
    stopSilentAudioKeepAlive();
    markDraftLive(draftIdRef.current, false);
    const raw = streamTextRef.current;
    if (raw.trim()) {
      await persistDraftNow(raw, 'aborted');
    } else {
      await deleteDraft(draftIdRef.current);
    }
    onSkipToDetail(bookId);
  };

  if (!book) {
    return (
      <div className="h-[100dvh] flex items-center justify-center bg-[var(--bg)]">
        <div className="text-[14px] text-[var(--text-3)]">未找到书籍信息</div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] flex flex-col bg-[var(--bg)]">
      {/* 顶部书名 + 状态 */}
      <header className="flex-none h-[54px] px-4 border-b border-[var(--border)] flex items-center justify-between bg-[var(--bg)]">
        <span className="text-[13px] text-[var(--text-3)] truncate max-w-[42vw]">
          {book.title}
        </span>
        <h1 className="text-[15px] font-bold text-[var(--text-1)] shrink-0">
          {status === 'error' ? `第 ${targetOrder} 章生成中断` : `正在生成第 ${targetOrder} 章`}
        </h1>
      </header>

      {/* 中部流式显示区域 */}
      <main
        ref={scrollRef}
        className="flex-1 min-h-0 overflow-y-auto px-5 py-8"
      >
        <div className="max-w-[680px] mx-auto w-full">
          {status === 'blocked' ? (
            <div className="py-12 text-center space-y-4">
              <p className="text-[14px] text-[var(--text-2)]">
                高深度世界书条目与 AI 基础设定合计已超出模型上下文窗口上限，无法直接生成。
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setOverflowModalOpen(true)}
                  className="px-4 h-[40px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
                >
                  查看超限条目
                </button>
                <button
                  type="button"
                  onClick={handleSkip}
                  className="px-4 h-[40px] rounded-full border border-[var(--border-deep)] text-[13px] text-[var(--text-2)]"
                >
                  返回书籍详情
                </button>
              </div>
            </div>
          ) : status === 'error' ? (
            <div className="py-10 space-y-5">
              <AiErrorCard
                error={errorObj}
                title={
                  errorObj?.status
                    ? `第 ${targetOrder} 章生成失败（${errorObj.status}）`
                    : `第 ${targetOrder} 章生成失败`
                }
                hasPartialOutput={Boolean(parsedDisplay.content)}
                onRetry={() => void runGeneration()}
                onOpenApiConfig={onOpenApiConfig}
                onSecondaryAction={handleSkip}
                secondaryLabel="先进入书籍目录"
              />

              {parsedDisplay.content && (
                <div className="bg-[var(--surface-2)] border border-[var(--border)] rounded-[12px] p-4 space-y-2">
                  <div className="text-[12px] text-[var(--text-3)]">
                    已保留草稿（{liveWordCount} 字，未占用章节编号）
                  </div>
                  <div className="text-[14px] text-[var(--text-2)] leading-relaxed whitespace-pre-wrap max-h-[30vh] overflow-y-auto">
                    {parsedDisplay.content}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="text-[18px] font-bold text-[var(--text-1)] tracking-tight">
                {formatChapterDisplayTitle(targetOrder, parsedDisplay.title)}
              </div>
              <div className="text-[17px] leading-[1.85] text-[var(--text-1)] font-reader-song whitespace-pre-wrap">
                {parsedDisplay.content}
                <span
                  aria-hidden="true"
                  className="inline-block w-[2px] h-[18px] bg-[var(--ink)] align-middle ml-1 animate-cursor"
                />
              </div>
            </div>
          )}
        </div>
      </main>

      {/* 底部注入详情 + 状态与中止按钮 */}
      {status === 'generating' && (
        <footer className="flex-none border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-[8px] px-5 py-2 pb-[calc(8px+env(safe-area-inset-bottom))] space-y-1.5">
          {injectionMeta && (
            <div className="max-w-[680px] mx-auto w-full">
              <WorldBookInjectionFooter
                personaMode={injectionMeta.personaMode}
                summary={injectionMeta.worldBookInjection}
                settingConflicts={injectionMeta.settingConflicts}
                compressedNotice={injectionMeta.compressedNotice}
                compact
              />
            </div>
          )}
          <div className="max-w-[680px] mx-auto w-full flex items-center justify-between h-[34px]">
            <span className="text-[13px] text-[var(--text-3)] tabular-nums">
              正在生成第 {targetOrder} 章 · 已 {liveWordCount.toLocaleString('zh-CN')} 字
            </span>
            <button
              type="button"
              onClick={handleAbort}
              className="text-[13px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)] px-2 py-1 text-btn"
            >
              中止
            </button>
          </div>
        </footer>
      )}

      <WorldBookOverflowModal
        open={overflowModalOpen}
        items={overflowItems}
        onClose={() => setOverflowModalOpen(false)}
        onJumpToEntry={onJumpToWorldBookEntry}
      />
    </div>
  );
};
