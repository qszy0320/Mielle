import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { ApiRequestError, cleanGeneratedNovelText, streamUnifiedAi } from '../../services/aiClient';
import { buildNovelContext } from '../../services/contextBuilder';
import { Book, Chapter, GenerationDraft } from '../../types/models';
import {
  formatChapterDisplayTitle,
  parseGeneratedChapterOutput,
} from '../../utils/chapter';
import { countWords, uid } from '../../utils/format';
import {
  clearBgHeartbeat,
  formatDurationMmSs,
  startSilentAudioKeepAlive,
  stitchResumedContent,
  stopSilentAudioKeepAlive,
  writeBgHeartbeat,
} from '../../utils/bgKeepAlive';
import { sendGenerationNotification } from '../../utils/pwa';
import {
  acquireGenLock,
  DEFAULT_BG_GEN_SETTINGS,
  releaseGenLock,
  renewGenLock,
} from '../../utils/storage';
import { AiErrorCard } from '../ui/AiErrorCard';
import { BottomSheet } from '../ui/CommonUI';
import { WorldBookInjectionFooter } from '../ui/WorldBookInjectionFooter';
import { WorldBookOverflowModal } from './WorldBookOverflowModal';

const QUICK_WORD_COUNTS = [2000, 3000, 4000, 5000];

interface ContinueGenerateSheetProps {
  open: boolean;
  book: Book;
  lastChapter?: Chapter | null;
  rewriteChapter?: Chapter | null;
  allBookChapters: Chapter[];
  nextChapterNumber: number;
  initialDraft?: GenerationDraft | null;
  resumeFromDraft?: boolean;
  onClose: () => void;
  onStreamingChange?: (state: {
    active: boolean;
    chapterNumber: number;
    chapterTitle: string;
    content: string;
  }) => void;
  onCompleted: (newChapter: Chapter) => void;
  onOpenApiConfig?: () => void;
  onJumpToWorldBookEntry?: (worldBookId: string, entryId: string) => void;
}

export const ContinueGenerateSheet: React.FC<ContinueGenerateSheetProps> = ({
  open,
  book,
  lastChapter,
  rewriteChapter,
  allBookChapters,
  nextChapterNumber,
  initialDraft,
  resumeFromDraft = false,
  onClose,
  onStreamingChange,
  onCompleted,
  onOpenApiConfig,
  onJumpToWorldBookEntry,
}) => {
  const {
    volumes,
    characters,
    worldBooks,
    aiPersona,
    styles,
    settings,
    activeApiProfile,
    hasAnyAi,
    proxyPrefix,
    saveBook,
    saveChapter,
    saveDraft,
    deleteDraft,
    markDraftLive,
    setBgCompletedNotice,
    addGenerationLog,
    addUsageRecord,
    showToast,
  } = useApp();

  const targetOrder = rewriteChapter ? rewriteChapter.order : Math.max(1, nextChapterNumber);

  const prevChapter = useMemo(() => {
    if (rewriteChapter) {
      return allBookChapters.find((c) => c.order === targetOrder - 1) || null;
    }
    return (
      lastChapter ||
      (targetOrder > 1 ? allBookChapters.find((c) => c.order === targetOrder - 1) || null : null)
    );
  }, [rewriteChapter, lastChapter, allBookChapters, targetOrder]);

  const [plotInput, setPlotInput] = useState('');
  const [wordCountInput, setWordCountInput] = useState(
    book.chapterWordCount ? String(book.chapterWordCount) : ''
  );
  const [overrideStyleId, setOverrideStyleId] = useState<string>(
    book.styleId || book.lastStyleId || ''
  );
  const [styleSelecting, setStyleSelecting] = useState(false);
  const [bridgePrevEnding, setBridgePrevEnding] = useState(Boolean(prevChapter));

  const [phase, setPhase] = useState<'form' | 'streaming' | 'error'>('form');
  const [streamText, setStreamText] = useState('');
  const [errorObj, setErrorObj] = useState<ApiRequestError | null>(null);
  const [overflowItems, setOverflowItems] = useState<
    import('../../services/contextBuilder').HighWorldBookOverflowItem[]
  >([]);
  const [overflowModalOpen, setOverflowModalOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const streamTextRef = useRef(streamText);
  streamTextRef.current = streamText;
  const draftIdRef = useRef(initialDraft?.id || uid('draft'));
  const lastSavedCharsRef = useRef(0);
  const lastSavedAtRef = useRef(0);
  const previewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    // 防止已存在同序号章节时重复创建
    if (!rewriteChapter && allBookChapters.some((c) => c.order === targetOrder)) {
      showToast(`第 ${targetOrder} 章已存在，如需重写请在该章菜单中使用『重新生成』`);
      onClose();
      return;
    }

    setStyleSelecting(false);
    setErrorObj(null);
    setBridgePrevEnding(Boolean(prevChapter));

    if (resumeFromDraft && initialDraft) {
      setPlotInput(initialDraft.prompt || rewriteChapter?.outline || '');
      setWordCountInput(
        initialDraft.targetWords
          ? String(initialDraft.targetWords)
          : book.chapterWordCount
          ? String(book.chapterWordCount)
          : ''
      );
      setOverrideStyleId(book.styleId || book.lastStyleId || '');
      setStreamText(initialDraft.content || '');
      draftIdRef.current = initialDraft.id;
      setPhase('form');
    } else {
      setPlotInput(rewriteChapter?.outline || '');
      setWordCountInput(book.chapterWordCount ? String(book.chapterWordCount) : '');
      setOverrideStyleId(book.styleId || book.lastStyleId || '');
      setStreamText('');
      draftIdRef.current = initialDraft?.id || uid('draft');
      setPhase('form');
    }
  }, [
    open,
    resumeFromDraft,
    initialDraft,
    rewriteChapter,
    targetOrder,
    allBookChapters,
    prevChapter,
    book.chapterWordCount,
    book.styleId,
    book.lastStyleId,
    onClose,
    showToast,
  ]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      releaseGenLock();
    };
  }, []);

  const activeStyle = useMemo(
    () => styles.find((s) => s.id === overrideStyleId) || null,
    [styles, overrideStyleId]
  );

  const parsedTargetWords = parseInt(wordCountInput.trim(), 10);
  const effectiveTargetWords =
    Number.isFinite(parsedTargetWords) && parsedTargetWords > 0 ? parsedTargetWords : null;

  const parsedDisplay = useMemo(
    () => parseGeneratedChapterOutput(streamText, targetOrder),
    [streamText, targetOrder]
  );
  const liveWordCount = useMemo(
    () => countWords(parsedDisplay.content),
    [parsedDisplay.content]
  );

  const previewContext = useMemo(() => {
    const linkedChars = characters
      .filter((c) => (c.linkedBookIds || []).includes(book.id))
      .map((c) => c.id);
    const contextChapters = rewriteChapter
      ? allBookChapters.filter((c) => c.order < targetOrder)
      : allBookChapters;
    return buildNovelContext({
      book,
      chapters: contextChapters,
      currentChapter: prevChapter || undefined,
      characters,
      worldBooks,
      aiPersona,
      writingStyle: activeStyle,
      selectedCharacterIds: linkedChars,
      featuredCharacterIds:
        rewriteChapter?.featuredCharacterIds || prevChapter?.featuredCharacterIds || linkedChars,
      targetWords: effectiveTargetWords,
      instruction: plotInput.trim() || `续写第 ${targetOrder} 章`,
    });
  }, [
    activeStyle,
    aiPersona,
    allBookChapters,
    book,
    characters,
    effectiveTargetWords,
    plotInput,
    prevChapter,
    rewriteChapter,
    targetOrder,
    worldBooks,
  ]);

  const persistDraftNow = async (
    text: string,
    draftStatus: 'generating' | 'aborted' | 'error' = 'generating',
    errMsg?: string
  ) => {
    if (!text.trim()) return;
    const now = Date.now();
    const parsed = parseGeneratedChapterOutput(text, targetOrder);
    await saveDraft({
      id: draftIdRef.current,
      bookId: book.id,
      bookTitle: book.title,
      chapterId: rewriteChapter?.id,
      chapterNumber: targetOrder,
      targetOrder,
      chapterTitle: parsed.title,
      content: text,
      prompt: plotInput.trim(),
      targetWords: effectiveTargetWords,
      status: draftStatus,
      errorMessage: errMsg,
      createdAt: initialDraft?.createdAt || now,
      updatedAt: now,
    });
    lastSavedCharsRef.current = text.length;
    lastSavedAtRef.current = now;
  };

  const handleStartGenerate = async () => {
    if (!hasAnyAi) {
      showToast('请先配置 API 接口');
      return;
    }

    if (!rewriteChapter && allBookChapters.some((c) => c.order === targetOrder)) {
      showToast(`第 ${targetOrder} 章已存在，如需重写请在该章菜单中使用『重新生成』`);
      onClose();
      return;
    }

    const bgSettings = settings.backgroundGen || DEFAULT_BG_GEN_SETTINGS;
    // 在用户点击的同步调用栈内启动静音音频保活
    if (bgSettings.enabled && bgSettings.keepAliveMode === 'silent-audio') {
      const keepRes = startSilentAudioKeepAlive();
      if (keepRes.firstTimeHint) {
        showToast('已启用后台保活辅助，生成期间请勿强制关闭应用', { durationMs: 3200 });
      }
    }

    const linkedChars = characters
      .filter((c) => (c.linkedBookIds || []).includes(book.id))
      .map((c) => c.id);

    const basePrefix = resumeFromDraft && streamTextRef.current.trim() ? streamTextRef.current : '';
    const shouldBridge = Boolean(prevChapter && bridgePrevEnding);
    const prevEndingExcerpt =
      shouldBridge && prevChapter?.content
        ? `\n\n【上一章结尾片段（请自然承接此处的动作、对话与情绪）】\n${prevChapter.content.slice(-1500)}`
        : '';

    const wordRequirement = effectiveTargetWords
      ? `目标字数约 ${effectiveTargetWords} 字。`
      : '字数由你根据剧情节奏自行把握（通常 2000–3000 字）。';

    const contextChapters = rewriteChapter
      ? allBookChapters.filter((c) => c.order < targetOrder)
      : allBookChapters;

    const instruction = [
      rewriteChapter
        ? `请重新创作小说《${book.title}》的第 ${targetOrder} 章正文。`
        : targetOrder === 1
        ? `请创作小说《${book.title}》的第 1 章正文。`
        : `请续写小说《${book.title}》的第 ${targetOrder} 章正文。`,
      plotInput.trim() ? `【本章核心剧情】\n${plotInput.trim()}` : '按故事脉络与人物动机自然推进剧情。',
      wordRequirement,
      shouldBridge ? '必须紧接上一章结尾的时间线与情境，平滑过渡不要突兀跳跃。' : '',
      basePrefix
        ? `【已生成草稿（请从断点处直接无缝继续，勿重复前文）】\n${basePrefix.slice(-1400)}`
        : `请在第一行用 \`TITLE: 章节标题\` 格式输出不超过 20 字的纯章节标题（不要自带「第${targetOrder}章」序号），空一行后直接输出正文，不要额外解释。`,
      prevEndingExcerpt,
    ]
      .filter(Boolean)
      .join('\n\n');

    const ctx = buildNovelContext({
      book,
      chapters: contextChapters,
      currentChapter: prevChapter || undefined,
      characters,
      worldBooks,
      aiPersona,
      writingStyle: activeStyle,
      selectedCharacterIds: linkedChars,
      featuredCharacterIds:
        rewriteChapter?.featuredCharacterIds || prevChapter?.featuredCharacterIds || linkedChars,
      targetWords: effectiveTargetWords,
      instruction,
    });

    // 若高深度世界书 + AI 基础设定超出上下文上限，阻断生成并弹窗提示前 3 个最大条目
    if (ctx.highOverflowTop3 && ctx.highOverflowTop3.length > 0) {
      stopSilentAudioKeepAlive();
      setOverflowItems(ctx.highOverflowTop3);
      setOverflowModalOpen(true);
      return;
    }

    const lockLabel = `${book.id}:ch${targetOrder}`;
    const lockRes = acquireGenLock(lockLabel);
    if (!lockRes.ok) {
      showToast('已接管当前生成任务');
    }

    setPhase('streaming');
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

    if (basePrefix) {
      const parsedBase = parseGeneratedChapterOutput(basePrefix, targetOrder);
      onStreamingChange?.({
        active: true,
        chapterNumber: targetOrder,
        chapterTitle: formatChapterDisplayTitle(targetOrder, parsedBase.title),
        content: parsedBase.content,
      });
    }

    try {
      const deltaFull = await streamUnifiedAi({
        activeApiProfile: activeApiProfile || null,
        proxyPrefix,
        messages: ctx.messages,
        signal: controller.signal,
        usageMeta: {
          actionType: rewriteChapter ? '重写章节' : targetOrder === 1 ? '生成第一章' : '续写章节',
          injectedChars: ctx.injectedChars,
          personaMode: ctx.personaMode,
          onUsageSaved: (rec) => addUsageRecord(rec),
        },
        callbacks: {
          onToken: (_delta, fullChunkText) => {
            const combined = basePrefix
              ? stitchResumedContent(basePrefix, fullChunkText)
              : fullChunkText;
            setStreamText(combined);
            const parsedNow = parseGeneratedChapterOutput(combined, targetOrder);
            onStreamingChange?.({
              active: true,
              chapterNumber: targetOrder,
              chapterTitle: formatChapterDisplayTitle(targetOrder, parsedNow.title),
              content: parsedNow.content,
            });

            const now = Date.now();
            if (
              combined.length - lastSavedCharsRef.current >= 400 ||
              now - lastSavedAtRef.current >= 3000
            ) {
              void persistDraftNow(combined);
            }

            if (previewRef.current) {
              previewRef.current.scrollTop = previewRef.current.scrollHeight;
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

      const finalRaw = basePrefix ? stitchResumedContent(basePrefix, deltaFull) : deltaFull;
      const parsed = parseGeneratedChapterOutput(finalRaw, targetOrder);
      const displayTitleForClean = formatChapterDisplayTitle(targetOrder, parsed.title);
      const cleanedBody = cleanGeneratedNovelText(
        parsed.content || finalRaw.trim(),
        displayTitleForClean
      );
      const finalBody = cleanedBody || parsed.content || finalRaw.trim();
      const bookVols = volumes
        .filter((v) => v.bookId === book.id)
        .sort((a, b) => a.order - b.order);
      const now = Date.now();
      const durationMs = now - genStartedAt;

      const finalChapter: Chapter = rewriteChapter
        ? {
            ...rewriteChapter,
            title: parsed.title,
            content: finalBody,
            order: rewriteChapter.order,
            status: 'generated',
            wordCount: countWords(finalBody),
            outline: plotInput.trim() || rewriteChapter.outline,
            updatedAt: now,
          }
        : {
            id: uid('ch'),
            bookId: book.id,
            volumeId: prevChapter?.volumeId || bookVols[bookVols.length - 1]?.id,
            title: parsed.title,
            content: finalBody,
            order: targetOrder,
            status: 'generated',
            wordCount: countWords(finalBody),
            outline: plotInput.trim() || undefined,
            featuredCharacterIds: prevChapter?.featuredCharacterIds || linkedChars,
            createdAt: now,
            updatedAt: now,
          };

      await saveChapter(finalChapter);
      await saveBook({ ...book, updatedAt: now });
      await deleteDraft(draftIdRef.current);
      await addGenerationLog({
        id: uid('log'),
        bookId: book.id,
        bookTitle: book.title,
        chapterId: finalChapter.id,
        chapterTitle: formatChapterDisplayTitle(finalChapter.order, finalChapter.title),
        prompt:
          plotInput.trim() ||
          `${rewriteChapter ? '重写' : '生成'}第 ${targetOrder} 章`,
        model: activeApiProfile?.defaultModel || 'gemini-4-hydrogen',
        profileName: activeApiProfile?.name || '内置引擎',
        styleName: activeStyle?.name,
        outputPreview: finalChapter.content.slice(0, 120),
        wordsGenerated: finalChapter.wordCount,
        injectedCharacters: ctx.injectedCharacters,
        injectedContextText: ctx.injectedContextText,
        personaMode: ctx.personaMode,
        worldBookInjection: ctx.worldBookInjection,
        settingConflicts: ctx.settingConflicts,
        createdAt: now,
      });

      onStreamingChange?.({
        active: false,
        chapterNumber: targetOrder,
        chapterTitle: formatChapterDisplayTitle(finalChapter.order, finalChapter.title),
        content: '',
      });

      if (document.visibilityState === 'hidden' && bgSettings.enabled && bgSettings.notifyOnComplete) {
        const res = await sendGenerationNotification({
          bookId: book.id,
          chapterId: finalChapter.id,
          title: `《${book.title}》第 ${targetOrder} 章已生成`,
          body: `${finalChapter.wordCount.toLocaleString('zh-CN')} 字 · 用时 ${formatDurationMmSs(durationMs)}`,
          tag: `mielle-gen-${book.id}-${targetOrder}`,
        });
        if (res !== 'shown') {
          setBgCompletedNotice({
            bookId: book.id,
            bookTitle: book.title,
            chapterId: finalChapter.id,
            chapterNumber: targetOrder,
            wordsCount: finalChapter.wordCount,
            durationMs,
          });
        }
      } else {
        showToast(rewriteChapter ? `第 ${targetOrder} 章已重新生成` : `第 ${targetOrder} 章已生成`);
      }
      onCompleted(finalChapter);
    } catch (err) {
      if (
        controller.signal.aborted &&
        err instanceof ApiRequestError &&
        err.rawMessage === 'Aborted by user'
      ) {
        return;
      }
      const apiErr =
        err instanceof ApiRequestError
          ? err
          : new ApiRequestError(
              err instanceof Error ? err.message : '生成失败，请检查网络或配置',
              String(err)
            );
      await persistDraftNow(streamTextRef.current, 'error', apiErr.zhReason);
      setPhase('error');
      setErrorObj(apiErr);
      onStreamingChange?.({
        active: false,
        chapterNumber: targetOrder,
        chapterTitle: `第 ${targetOrder} 章`,
        content: '',
      });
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
  };

  const handleAbort = async () => {
    abortRef.current?.abort();
    clearBgHeartbeat();
    stopSilentAudioKeepAlive();
    markDraftLive(draftIdRef.current, false);
    await persistDraftNow(streamTextRef.current, 'aborted');
    onStreamingChange?.({
      active: false,
      chapterNumber: targetOrder,
      chapterTitle: `第 ${targetOrder} 章`,
      content: '',
    });
    showToast('已保存草稿，可在目录继续生成');
    onClose();
  };

  const sheetTitle =
    phase === 'streaming'
      ? rewriteChapter
        ? `正在重新生成第 ${targetOrder} 章`
        : `正在生成第 ${targetOrder} 章`
      : rewriteChapter
      ? `重写第 ${targetOrder} 章`
      : `生成第 ${targetOrder} 章`;

  return (
    <BottomSheet
      open={open}
      onClose={() => {
        if (phase === 'streaming') return;
        onClose();
      }}
      title={sheetTitle}
      maxHeightClass="max-h-[82vh]"
    >
      {phase === 'form' && (
        <div className="space-y-4">
          {styleSelecting ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between pb-1">
                <span className="text-[13px] font-semibold text-[var(--text-1)]">
                  本次临时文风
                </span>
                <button
                  type="button"
                  onClick={() => setStyleSelecting(false)}
                  className="text-[12px] text-[var(--text-3)] text-btn"
                >
                  返回
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOverrideStyleId('');
                  setStyleSelecting(false);
                }}
                className={`w-full px-3.5 py-2.5 rounded-[10px] border text-left text-[13px] pressable ${
                  !overrideStyleId
                    ? 'border-[var(--ink)] bg-[var(--surface-2)] font-semibold'
                    : 'border-[var(--border)] bg-[var(--surface)]'
                }`}
              >
                不指定
              </button>
              {styles.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setOverrideStyleId(st.id);
                    setStyleSelecting(false);
                  }}
                  className={`w-full px-3.5 py-2.5 rounded-[10px] border flex items-center justify-between text-[13px] pressable ${
                    overrideStyleId === st.id
                      ? 'border-[var(--ink)] bg-[var(--surface-2)] font-semibold'
                      : 'border-[var(--border)] bg-[var(--surface)]'
                  }`}
                >
                  <span className="truncate">{st.name}</span>
                  <span className="text-[11px] text-[var(--text-3)] tabular-nums shrink-0 ml-2">
                    {countWords(st.content || '')} 字
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <>
              <div>
                <label className="block text-[13px] font-medium text-[var(--text-2)] mb-1.5">
                  本章要写什么
                </label>
                <textarea
                  rows={3}
                  value={plotInput}
                  onChange={(e) => setPlotInput(e.target.value)}
                  placeholder="描述本章的关键冲突、转折或出场人物（可留空由 AI 自然接续）"
                  className="w-full p-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text-1)] placeholder:text-[var(--text-4)] resize-none leading-relaxed"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--text-2)] mb-1.5">
                  本章字数
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={200}
                    max={20000}
                    value={wordCountInput}
                    onChange={(e) => setWordCountInput(e.target.value)}
                    placeholder="留空不限字数"
                    className="flex-1 min-w-[130px] h-[36px] px-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text-1)] tabular-nums"
                  />
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {QUICK_WORD_COUNTS.map((wc) => {
                      const active = parsedTargetWords === wc;
                      return (
                        <button
                          key={wc}
                          type="button"
                          onClick={() => setWordCountInput(active ? '' : String(wc))}
                          className={`h-[28px] px-2.5 rounded-full text-[12px] border tabular-nums pressable ${
                            active
                              ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] font-medium'
                              : 'bg-[var(--surface)] text-[var(--text-3)] border-[var(--border-deep)]'
                          }`}
                        >
                          {wc}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setStyleSelecting(true)}
                className="w-full h-[42px] px-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] flex items-center justify-between text-[13px] hover:bg-[var(--surface-hover)] pressable"
              >
                <span className="text-[var(--text-3)]">文风设定</span>
                <span className="inline-flex items-center gap-1 text-[var(--text-1)] font-medium">
                  <span>{activeStyle ? activeStyle.name : '沿用本书设定'}</span>
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--text-3)]" />
                </span>
              </button>

              {prevChapter && (
                <div className="flex items-center justify-between py-1">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--text-1)]">
                      衔接上一章结尾
                    </div>
                    <div className="text-[11px] text-[var(--text-3)]">
                      紧接第 {prevChapter.order} 章末尾动作与情绪自然展开
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={bridgePrevEnding}
                    onClick={() => setBridgePrevEnding((v) => !v)}
                    className={`w-[44px] h-[24px] rounded-full p-0.5 transition-colors shrink-0 ${
                      bridgePrevEnding ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                    }`}
                  >
                    <div
                      className={`w-[20px] h-[20px] rounded-full bg-[var(--surface)] transition-transform duration-300 ${
                        bridgePrevEnding ? 'translate-x-[20px]' : 'translate-x-0'
                      }`}
                      style={{ transitionTimingFunction: 'var(--ease-spring)' }}
                    />
                  </button>
                </div>
              )}

              <WorldBookInjectionFooter
                personaMode={previewContext.personaMode}
                summary={previewContext.worldBookInjection}
                settingConflicts={previewContext.settingConflicts}
                compressedNotice={previewContext.compressedNotice}
                compact
              />

              <button
                type="button"
                onClick={handleStartGenerate}
                className="w-full h-[46px] rounded-full bg-[#111114] text-white text-[14px] font-semibold pressable"
              >
                {resumeFromDraft && streamText.trim()
                  ? `接着草稿继续生成第 ${targetOrder} 章`
                  : rewriteChapter
                  ? `重新生成第 ${targetOrder} 章`
                  : `生成第 ${targetOrder} 章`}
              </button>
            </>
          )}
        </div>
      )}

      {phase === 'streaming' && (
        <div className="space-y-3">
          {parsedDisplay.title && (
            <div className="text-[15px] font-semibold text-[var(--text-1)]">
              {formatChapterDisplayTitle(targetOrder, parsedDisplay.title)}
            </div>
          )}
          <div
            ref={previewRef}
            className="max-h-[40vh] overflow-y-auto rounded-[12px] bg-[var(--surface-2)] border border-[var(--border)] p-3.5 text-[14px] leading-[1.8] text-[var(--text-1)] whitespace-pre-wrap"
          >
            {parsedDisplay.content || '正在构思并生成正文…'}
            <span
              aria-hidden="true"
              className="inline-block w-[2px] h-[15px] bg-[var(--ink)] align-middle ml-1 animate-cursor"
            />
          </div>
          <WorldBookInjectionFooter
            personaMode={previewContext.personaMode}
            summary={previewContext.worldBookInjection}
            settingConflicts={previewContext.settingConflicts}
            compressedNotice={previewContext.compressedNotice}
            compact
          />
          <div className="flex items-center justify-between pt-1">
            <span className="text-[12px] text-[var(--text-3)] tabular-nums">
              已生成 {liveWordCount.toLocaleString('zh-CN')} 字
              {effectiveTargetWords ? ` / 目标 ${effectiveTargetWords.toLocaleString('zh-CN')} 字` : ''}
            </span>
            <button
              type="button"
              onClick={handleAbort}
              className="text-[13px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)] px-2 py-1 text-btn"
            >
              中止
            </button>
          </div>
        </div>
      )}

      {phase === 'error' && (
        <AiErrorCard
          error={errorObj}
          title={errorObj?.status ? `生成中断（${errorObj.status}）` : '生成中断'}
          hasPartialOutput={Boolean(streamText.trim())}
          onRetry={() => void handleStartGenerate()}
          onOpenApiConfig={
            onOpenApiConfig
              ? () => {
                  onClose();
                  onOpenApiConfig();
                }
              : undefined
          }
          onSecondaryAction={onClose}
          secondaryLabel="保存草稿并关闭"
          compact
        />
      )}

      <WorldBookOverflowModal
        open={overflowModalOpen}
        items={overflowItems}
        onClose={() => setOverflowModalOpen(false)}
        onJumpToEntry={
          onJumpToWorldBookEntry
            ? (wbId, entryId) => {
                onClose();
                onJumpToWorldBookEntry(wbId, entryId);
              }
            : undefined
        }
      />
    </BottomSheet>
  );
};
