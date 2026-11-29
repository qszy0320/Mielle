import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Book,
  Chapter,
  Character,
  DraftRecord,
  UsageRecord,
  WritingStyle,
} from '../../types/mielle';
import {
  acquireGenerationLock,
  deleteFromStore,
  putToStore,
  recordWritingStat,
  releaseGenerationLock,
  renewGenerationLock,
} from '../../db/mielleDb';
import {
  countChineseWords,
  GenerationError,
  streamGenerateText,
} from '../../utils/aiClient';
import { assembleCodexPrompt } from '../../utils/codexBudget';
import { useToast } from '../ui/ToastProvider';

interface AutoGenerateChapter1ViewProps {
  book: Book;
  characters: Character[];
  styles: WritingStyle[];
  model: string;
  initialDraft?: DraftRecord | null;
  onComplete: (bookId: string, chapterId: string) => void;
  onAbortToDetail: (bookId: string) => void;
  onSkipToDetail: (bookId: string) => void;
}

export function AutoGenerateChapter1View({
  book,
  characters,
  styles,
  model,
  initialDraft,
  onComplete,
  onAbortToDetail,
  onSkipToDetail,
}: AutoGenerateChapter1ViewProps) {
  const { showToast } = useToast();
  const [content, setContent] = useState(initialDraft?.content || '');
  const [status, setStatus] = useState<'generating' | 'error'>('generating');
  const [errorInfo, setErrorInfo] = useState<{ code: number; message: string } | null>(
    null
  );

  const abortCtrlRef = useRef<AbortController | null>(null);
  const contentRef = useRef(content);
  const lastFlushLenRef = useRef(content.length);
  const lastFlushTimeRef = useRef(Date.now());
  const abortedByUserRef = useRef(false);
  const startedRef = useRef(false);
  const draftIdRef = useRef(
    initialDraft?.id || `draft-${book.id}-ch1`
  );
  const chapterIdRef = useRef(
    initialDraft?.chapterId || `ch-${book.id}-1-${Date.now()}`
  );

  contentRef.current = content;

  const flushDraft = useCallback(
    async (draftStatus: DraftRecord['status'], errMsg?: string) => {
      const record: DraftRecord = {
        id: draftIdRef.current,
        bookId: book.id,
        chapterId: chapterIdRef.current,
        chapterOrder: 1,
        title: '第一章',
        content: contentRef.current,
        targetWords: book.chapterWordCount,
        status: draftStatus,
        errorMessage: errMsg,
        updatedAt: Date.now(),
      };
      await putToStore('drafts', record).catch(() => {});
      lastFlushLenRef.current = contentRef.current.length;
      lastFlushTimeRef.current = Date.now();
    },
    [book.chapterWordCount, book.id]
  );

  const runGeneration = useCallback(async () => {
    if (!acquireGenerationLock()) {
      setStatus('error');
      setErrorInfo({
        code: 409,
        message: '另一个标签页正在执行生成任务，请等待其完成后再试。',
      });
      return;
    }

    abortedByUserRef.current = false;
    setStatus('generating');
    setErrorInfo(null);

    const ctrl = new AbortController();
    abortCtrlRef.current = ctrl;

    const bookChars = characters.filter((c) => book.characterIds.includes(c.id));
    const codexResult = assembleCodexPrompt(
      book.codex,
      bookChars,
      book.characterIds
    );
    const activeStyle = styles.find((s) => s.id === book.styleId);
    const targetWordsLabel = book.chapterWordCount
      ? `本章目标字数约 ${book.chapterWordCount} 字`
      : '本章字数约 2000–3000 字';

    const sysPrompt = [
      '你是专业的长篇小说作家。请直接输出小说第一章正文，第一行可写章标题（例如：第一章 标题），空一行后写正文，不要输出任何额外说明或注释。',
      activeStyle
        ? `文风要求：${activeStyle.name} — ${activeStyle.description}${activeStyle.sample ? `（参考句式：${activeStyle.sample}）` : ''}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const continueSnippet = contentRef.current.trim()
      ? `\n\n【已生成开头，请紧接下文继续完成本章】\n${contentRef.current}`
      : '';

    const userPrompt = [
      `书名：《${book.title}》`,
      `故事梗概：${book.storyContent}`,
      codexResult.assembledText ? `\n${codexResult.assembledText}` : '',
      `\n写作要求：${targetWordsLabel}，开篇自然入戏，注重场景与人物动作描写。`,
      continueSnippet,
    ]
      .filter(Boolean)
      .join('\n');

    await flushDraft('generating');

    const lockInterval = window.setInterval(() => {
      renewGenerationLock();
    }, 5000);

    try {
      const generated = await streamGenerateText({
        prompt: userPrompt,
        systemInstruction: sysPrompt,
        model,
        signal: ctrl.signal,
        onChunk: (_chunk, accumulated) => {
          const full = initialDraft?.content
            ? `${initialDraft.content}${accumulated}`
            : accumulated;
          contentRef.current = full;
          setContent(full);

          const charsDelta = full.length - lastFlushLenRef.current;
          const timeDelta = Date.now() - lastFlushTimeRef.current;
          if (charsDelta >= 400 || timeDelta >= 3000) {
            flushDraft('generating');
          }
        },
      });

      window.clearInterval(lockInterval);
      releaseGenerationLock();

      if (abortedByUserRef.current) return;

      const finalRaw = initialDraft?.content
        ? `${initialDraft.content}${generated}`
        : generated;
      const lines = finalRaw.split('\n');
      let chTitle = '第一章';
      let bodyText = finalRaw.trim();
      if (lines[0] && /^第[一二三四五六七八九十百千0-9]+章/.test(lines[0].trim())) {
        chTitle = lines[0].trim().slice(0, 40);
        bodyText = lines.slice(1).join('\n').trim();
      }

      const words = countChineseWords(bodyText);
      const now = Date.now();
      const chapter: Chapter = {
        id: chapterIdRef.current,
        bookId: book.id,
        order: 1,
        title: chTitle,
        content: bodyText,
        wordCount: words,
        status: 'completed',
        createdAt: now,
        updatedAt: now,
      };
      await putToStore('chapters', chapter);
      await deleteFromStore('drafts', draftIdRef.current).catch(() => {});

      const usage: UsageRecord = {
        id: `usage-${now}`,
        bookId: book.id,
        bookTitle: book.title,
        operationType: '首章生成',
        wordsGenerated: words,
        model,
        createdAt: now,
      };
      await putToStore('usage', usage);
      await recordWritingStat({ wordsWritten: words, chaptersGenerated: 1 });

      showToast('第一章已生成');
      onComplete(book.id, chapter.id);
    } catch (err) {
      window.clearInterval(lockInterval);
      releaseGenerationLock();

      if (abortedByUserRef.current) return;

      const code = err instanceof GenerationError ? err.status : 500;
      const msg = err instanceof Error ? err.message : '生成第一章时发生错误';
      await flushDraft('failed', msg);
      setStatus('error');
      setErrorInfo({ code, message: msg });
    }
  }, [
    book,
    characters,
    flushDraft,
    initialDraft?.content,
    model,
    onComplete,
    showToast,
    styles,
  ]);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    runGeneration();
    return () => {
      abortCtrlRef.current?.abort();
      releaseGenerationLock();
    };
  }, [runGeneration]);

  // Flush draft if tab closes/hides mid-generation
  useEffect(() => {
    const onHide = () => {
      if (status === 'generating' && contentRef.current.length > 0) {
        flushDraft('generating');
      }
    };
    window.addEventListener('beforeunload', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [flushDraft, status]);

  const handleAbort = async () => {
    abortedByUserRef.current = true;
    abortCtrlRef.current?.abort();
    releaseGenerationLock();
    await flushDraft('aborted');
    showToast('已保存为草稿，可继续生成');
    onAbortToDetail(book.id);
  };

  const wordCount = countChineseWords(content);

  if (status === 'error' && errorInfo) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-6 text-center">
        <div className="w-full max-w-md rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-6">
          <div className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
            状态码 {errorInfo.code}
          </div>
          <h2 className="mt-2 text-[18px] font-semibold text-[var(--text-l3)]">
            第一章生成失败
          </h2>
          <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-l4)]">
            {errorInfo.message}
          </p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => runGeneration()}
              className="pressable h-11 flex-1 rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)]"
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => onSkipToDetail(book.id)}
              className="pressable h-11 flex-1 rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] text-[14px] font-medium text-[var(--text-l3)]"
            >
              跳过，先进入书籍
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)]">
      <header className="shrink-0 border-b border-[var(--border-l2)] px-4 py-3.5 text-center">
        <h1 className="truncate text-[16px] font-semibold text-[var(--text-l3)]">
          《{book.title}》· 第一章
        </h1>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-5 py-8">
        <div className="font-serif-editorial whitespace-pre-wrap text-[16px] leading-[1.85] text-[var(--text-l3)]">
          {content || '正在构思第一章开篇…'}
          <span
            aria-hidden="true"
            className="animate-cursor ml-0.5 inline-block h-[18px] w-[2px] align-middle bg-[var(--text-l3)]"
          />
        </div>
      </main>

      <footer className="shrink-0 border-t border-[var(--border-l2)] bg-[var(--bg-canvas)] px-5 py-3.5">
        <div className="mx-auto flex max-w-2xl items-center justify-between">
          <span className="font-mono-tabular text-[13px] text-[var(--text-l4)]">
            正在生成 · 已 {wordCount.toLocaleString()} 字
          </span>
          <button
            type="button"
            onClick={handleAbort}
            className="text-pressable text-[13px] font-medium text-[var(--text-l3)]"
          >
            中止
          </button>
        </div>
      </footer>
    </div>
  );
}
