import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  Edit3,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Book,
  Chapter,
  Character,
  CoverItem,
  LocalPreferences,
  SaveStatusState,
  WritingStyle,
} from '../../types/mielle';
import {
  clearCacheOnly,
  deleteBookCascade,
  deleteFromStore,
  exportFullBackupJson,
  getChaptersByBookId,
  putToStore,
  saveBookSafe,
} from '../../db/mielleDb';
import { countChineseWords } from '../../utils/aiClient';
import { assembleCodexPrompt } from '../../utils/codexBudget';
import { BookCoverView } from '../ui/BookCoverView';
import { BottomSheet } from '../ui/BottomSheet';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { SegmentedControl } from '../ui/SegmentedControl';
import { useToast } from '../ui/ToastProvider';

interface BookDetailViewProps {
  book: Book;
  covers: CoverItem[];
  characters: Character[];
  styles: WritingStyle[];
  prefs: LocalPreferences;
  apiConfigured: boolean;
  onBack: () => void;
  onOpenReader: (chapterId?: string) => void;
  onReload: () => Promise<void>;
}

type DetailTab = 'chapters' | 'codex' | 'info';

export function BookDetailView({
  book,
  covers,
  characters,
  styles,
  prefs,
  apiConfigured,
  onBack,
  onOpenReader,
  onReload,
}: BookDetailViewProps) {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<DetailTab>('chapters');
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [editingChapter, setEditingChapter] = useState<Chapter | null>(null);
  const [editorTitle, setEditorTitle] = useState('');
  const [editorContent, setEditorContent] = useState('');
  const [editorStatus, setEditorStatus] = useState<Chapter['status']>('completed');

  // Save status indicator
  const [saveState, setSaveState] = useState<SaveStatusState>('idle');
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [storageFailureDialog, setStorageFailureDialog] = useState(false);

  // Codex budget & editing state
  const [localBook, setLocalBook] = useState<Book>(book);
  const [budgetSheetOpen, setBudgetSheetOpen] = useState(false);
  const [budgetUnlimited, setBudgetUnlimited] = useState(
    book.codex.contextBudget === null
  );
  const [budgetNumInput, setBudgetNumInput] = useState(
    book.codex.contextBudget ? String(book.codex.contextBudget) : '8000'
  );

  const [deleteBookConfirm, setDeleteBookConfirm] = useState(false);

  const dirtyRef = useRef(false);
  const editorLatestRef = useRef<{
    chapter: Chapter | null;
    title: string;
    content: string;
    status: Chapter['status'];
  }>({
    chapter: null,
    title: '',
    content: '',
    status: 'completed',
  });
  editorLatestRef.current = {
    chapter: editingChapter,
    title: editorTitle,
    content: editorContent,
    status: editorStatus,
  };

  useEffect(() => {
    setLocalBook(book);
    setBudgetUnlimited(book.codex.contextBudget === null);
    setBudgetNumInput(
      book.codex.contextBudget ? String(book.codex.contextBudget) : '8000'
    );
  }, [book]);

  const refreshChapters = useCallback(async () => {
    const list = await getChaptersByBookId(book.id);
    setChapters(list);
  }, [book.id]);

  useEffect(() => {
    refreshChapters();
  }, [refreshChapters]);

  // Explicit await-tx-complete save function
  const flushChapterNow = useCallback(async () => {
    const cur = editorLatestRef.current;
    if (!cur.chapter || !dirtyRef.current) return;

    setSaveState('saving');
    try {
      const updated: Chapter = {
        ...cur.chapter,
        title: cur.title.trim() || `第${cur.chapter.order}章`,
        content: cur.content,
        wordCount: countChineseWords(cur.content),
        status: cur.status,
        updatedAt: Date.now(),
      };
      await putToStore('chapters', updated);
      dirtyRef.current = false;
      setSaveState('saved');
      setConsecutiveFailures(0);
      setEditingChapter(updated);
      await refreshChapters();
    } catch (err) {
      setSaveState('error');
      setConsecutiveFailures((prev) => {
        const next = prev + 1;
        if (next >= 3) {
          setStorageFailureDialog(true);
        }
        return next;
      });
      showToast(err instanceof Error ? err.message : '保存失败，请重试');
    }
  }, [refreshChapters, showToast]);

  // 800ms debounce + 5s forced periodic flush while editing chapter
  useEffect(() => {
    if (!editingChapter) return;
    const debounceTimer = window.setTimeout(() => {
      if (dirtyRef.current) flushChapterNow();
    }, 800);
    return () => window.clearTimeout(debounceTimer);
  }, [editingChapter, editorTitle, editorContent, editorStatus, flushChapterNow]);

  useEffect(() => {
    if (!editingChapter) return;
    const periodicTimer = window.setInterval(() => {
      if (dirtyRef.current) flushChapterNow();
    }, 5000);

    const onBeforeUnload = () => {
      if (dirtyRef.current) flushChapterNow();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && dirtyRef.current) {
        flushChapterNow();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(periodicTimer);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibility);
      if (dirtyRef.current) flushChapterNow();
    };
  }, [editingChapter, flushChapterNow]);

  const handleSaveBookChanges = async (nextBook: Book) => {
    setSaveState('saving');
    try {
      const { saved, conflictCopy } = await saveBookSafe(
        nextBook,
        localBook.updatedAt
      );
      setLocalBook(saved);
      setSaveState('saved');
      setConsecutiveFailures(0);
      if (conflictCopy) {
        showToast(`检测到并发编辑，已保留冲突副本「${conflictCopy.title}」`);
      }
      await onReload();
    } catch (err) {
      setSaveState('error');
      setConsecutiveFailures((prev) => {
        const next = prev + 1;
        if (next >= 3) setStorageFailureDialog(true);
        return next;
      });
      showToast(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handleCreateManualChapter = async () => {
    const order = (chapters[chapters.length - 1]?.order ?? 0) + 1;
    const now = Date.now();
    const ch: Chapter = {
      id: `ch-${book.id}-${order}-${now}`,
      bookId: book.id,
      order,
      title: `第${order}章`,
      content: '',
      wordCount: 0,
      status: 'completed',
      createdAt: now,
      updatedAt: now,
    };
    await putToStore('chapters', ch);
    await refreshChapters();
    setEditingChapter(ch);
    setEditorTitle(ch.title);
    setEditorContent(ch.content);
    setEditorStatus(ch.status);
    dirtyRef.current = false;
    setSaveState('saved');
  };

  const codexAssembly = assembleCodexPrompt(
    localBook.codex,
    characters.filter((c) => localBook.characterIds.includes(c.id)),
    localBook.characterIds
  );

  const activeStyle = styles.find((s) => s.id === localBook.styleId);

  // Chapter Editor Full Sub-view
  if (editingChapter) {
    return (
      <div className="animate-subpage-enter flex min-h-screen flex-col bg-[var(--bg-canvas)]">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4 py-3">
          <button
            type="button"
            onClick={async () => {
              await flushChapterNow();
              setEditingChapter(null);
            }}
            className="pressable inline-flex items-center gap-1 rounded-full px-2 py-1 text-[14px] text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
          >
            <ChevronLeft className="h-5 w-5" />
            <span>返回</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = editorStatus === 'completed' ? 'draft' : 'completed';
                setEditorStatus(next);
                dirtyRef.current = true;
              }}
              className="pressable rounded-full border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 py-1 text-[12px] font-medium text-[var(--text-l3)]"
            >
              {editorStatus === 'completed' ? '已完成' : '草稿'}
            </button>
          </div>
        </header>

        <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-5 py-6">
          <input
            type="text"
            value={editorTitle}
            onChange={(e) => {
              setEditorTitle(e.target.value);
              dirtyRef.current = true;
            }}
            placeholder="章节标题"
            className="border-b border-[var(--border-l2)] bg-transparent pb-3 text-[20px] font-semibold text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
          />
          <textarea
            value={editorContent}
            onChange={(e) => {
              setEditorContent(e.target.value);
              dirtyRef.current = true;
            }}
            placeholder="在此输入或修改章节正文（每 800ms 自动落盘）…"
            className="font-serif-editorial mt-4 flex-1 resize-none bg-transparent text-[16px] leading-[1.85] text-[var(--text-l3)] outline-none"
          />
        </div>

        {/* Fixed Bottom Save Feedback */}
        <footer className="sticky bottom-0 flex items-center justify-between border-t border-[var(--border-l2)] bg-[var(--bg-canvas)] px-5 py-2.5 text-[12px] text-[var(--text-muted)]">
          <span className="font-mono-tabular">
            {countChineseWords(editorContent).toLocaleString()} 字
          </span>
          {saveState === 'saving' && <span>正在保存…</span>}
          {saveState === 'saved' && <span>已保存 · 刚刚</span>}
          {saveState === 'idle' && <span>已就绪</span>}
          {saveState === 'error' && (
            <button
              type="button"
              onClick={flushChapterNow}
              className="text-pressable font-medium text-[var(--text-l3)] underline"
            >
              保存失败，点击重试
            </button>
          )}
        </footer>

        <ConfirmDialog
          open={storageFailureDialog}
          title="连续写入失败"
          description="本地存储可能已接近配额上限，建议立即导出全量备份或清理音频缓存。"
          confirmLabel="导出备份"
          secondaryAction={{
            label: '清理缓存',
            onClick: async () => {
              await clearCacheOnly();
              setStorageFailureDialog(false);
              showToast('缓存已清理');
            },
          }}
          onCancel={() => setStorageFailureDialog(false)}
          onConfirm={async () => {
            const json = await exportFullBackupJson();
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `mielle-backup-${Date.now()}.json`;
            a.click();
            URL.revokeObjectURL(url);
            setStorageFailureDialog(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="animate-subpage-enter mx-auto max-w-4xl px-4 pb-32 pt-2">
      {/* Thin Top API Warning when API is not configured */}
      {!apiConfigured && (
        <div className="mb-2 rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3.5 py-2 text-center text-[12px] text-[var(--text-l4)]">
          配置 API 后可开始生成
        </div>
      )}

      {/* Header */}
      <header className="sticky top-0 z-20 -mx-4 flex items-center justify-between border-b border-[var(--border-l2)] bg-[var(--bg-canvas)]/90 px-4 py-3 backdrop-blur-md">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回"
          className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <h1 className="truncate px-2 text-[17px] font-semibold text-[var(--text-l3)]">
          {localBook.title}
        </h1>
        <button
          type="button"
          onClick={() => onOpenReader()}
          className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink-black)] px-3.5 text-[12px] font-medium text-[var(--bg-canvas)]"
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span>阅读</span>
        </button>
      </header>

      {/* Book Hero Summary */}
      <div className="mt-4 flex gap-4 rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4">
        <div className="w-24 shrink-0">
          <BookCoverView
            book={localBook}
            covers={covers}
            grayscaleCovers={prefs.grayscaleCovers}
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div>
            <h2 className="truncate text-[18px] font-semibold text-[var(--text-l3)]">
              {localBook.title}
            </h2>
            <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-[var(--text-l4)]">
              {localBook.storyContent || '暂无故事梗概'}
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--text-muted)]">
            <span className="font-mono-tabular">{chapters.length} 章</span>
            <span aria-hidden="true">·</span>
            <span>文风：{activeStyle ? activeStyle.name : '未指定'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">
              目标：{localBook.chapterWordCount ? `${localBook.chapterWordCount} 字` : '不限'}
            </span>
          </div>
        </div>
      </div>

      {/* Sub Tabs */}
      <div className="mt-4">
        <SegmentedControl<DetailTab>
          value={activeTab}
          onChange={setActiveTab}
          className="w-full"
          options={[
            { value: 'chapters', label: '章节目录' },
            { value: 'codex', label: '设定集' },
            { value: 'info', label: '作品设置' },
          ]}
        />
      </div>

      {/* Chapters Tab */}
      {activeTab === 'chapters' && (
        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-[var(--text-muted)]">
              共 {chapters.length} 章
            </span>
            <button
              type="button"
              onClick={handleCreateManualChapter}
              className="pressable inline-flex items-center gap-1 rounded-full border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-l3)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新建章节</span>
            </button>
          </div>

          {chapters.length === 0 ? (
            <div className="rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-l1)] py-10 text-center text-[13px] text-[var(--text-muted)]">
              暂无章节，点击右上角「新建章节」开始写作。
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-l2)] rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)]">
              {chapters.map((ch) => (
                <div
                  key={ch.id}
                  className="flex items-center justify-between px-4 py-3"
                >
                  <button
                    type="button"
                    onClick={() => onOpenReader(ch.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-[14px] font-medium text-[var(--text-l3)]">
                      {ch.title}
                    </div>
                    <div className="font-mono-tabular mt-0.5 text-[12px] text-[var(--text-muted)]">
                      {ch.wordCount.toLocaleString()} 字 ·{' '}
                      {ch.status === 'completed' ? '已完成' : '草稿'}
                    </div>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingChapter(ch);
                        setEditorTitle(ch.title);
                        setEditorContent(ch.content);
                        setEditorStatus(ch.status);
                        dirtyRef.current = false;
                        setSaveState('idle');
                      }}
                      aria-label="编辑章节"
                      className="pressable flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-l4)] hover:bg-[var(--bg-l1)]"
                    >
                      <Edit3 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteFromStore('chapters', ch.id);
                        await refreshChapters();
                        showToast('章节已删除');
                      }}
                      aria-label="删除章节"
                      className="pressable flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-subtle)] hover:bg-[var(--bg-l1)] hover:text-[var(--text-l3)]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Codex Tab (设定集 + 上下文预算默认不限) */}
      {activeTab === 'codex' && (
        <div className="mt-4 space-y-4">
          {/* Top Context Budget Status Bar */}
          <div className="rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="font-mono-tabular text-[13px] font-medium text-[var(--text-l3)]">
                上下文预算：
                {localBook.codex.contextBudget === null
                  ? '不限'
                  : `${localBook.codex.contextBudget} 字`}
              </span>
              <button
                type="button"
                onClick={() => setBudgetSheetOpen(true)}
                className="text-pressable text-[13px] font-medium text-[var(--text-l4)] hover:text-[var(--text-l3)]"
              >
                调整 ›
              </button>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-muted)]">
              不限并不意味着可以塞入无限内容，超出模型窗口时仍会按优先级自动精简（当前已注入约{' '}
              <span className="font-mono-tabular">{codexAssembly.totalChars}</span> 字
              {codexAssembly.wasTruncated ? '，已触发优先级精简' : ''}）。
            </p>
          </div>

          {/* 世界观核心 (永不截断) */}
          <div className="rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4">
            <div className="flex items-center justify-between">
              <label className="text-[14px] font-semibold text-[var(--text-l3)]">
                世界观核心
              </label>
              <span className="text-[11px] text-[var(--text-muted)]">永不截断</span>
            </div>
            <textarea
              rows={3}
              value={localBook.codex.worldviewCore}
              onChange={(e) =>
                setLocalBook((prev) => ({
                  ...prev,
                  codex: { ...prev.codex, worldviewCore: e.target.value },
                }))
              }
              onBlur={() => handleSaveBookChanges(localBook)}
              placeholder="输入世界核心法则、时代背景…"
              className="mt-2 w-full resize-none rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3 text-[13px] leading-relaxed text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
            />
          </div>

          {/* 分卷大纲 */}
          <div className="rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4">
            <div className="flex items-center justify-between">
              <label className="text-[14px] font-semibold text-[var(--text-l3)]">
                分卷大纲
              </label>
              <span className="text-[11px] text-[var(--text-muted)]">
                超窗时最后截断远期部分
              </span>
            </div>
            <textarea
              rows={4}
              value={localBook.codex.volumeOutline}
              onChange={(e) =>
                setLocalBook((prev) => ({
                  ...prev,
                  codex: { ...prev.codex, volumeOutline: e.target.value },
                }))
              }
              onBlur={() => handleSaveBookChanges(localBook)}
              placeholder="分卷主线剧情与节点规划…"
              className="mt-2 w-full resize-none rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3 text-[13px] leading-relaxed text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
            />
          </div>

          {/* 自定义设定 */}
          <div className="rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[14px] font-semibold text-[var(--text-l3)]">
                  自定义设定
                </span>
                <span className="ml-2 text-[11px] text-[var(--text-muted)]">
                  超窗时优先舍弃低优先级条目
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const nextEntry = {
                    id: `ce-${Date.now()}`,
                    title: '',
                    content: '',
                    priority: 1,
                  };
                  const next = {
                    ...localBook,
                    codex: {
                      ...localBook.codex,
                      customEntries: [...localBook.codex.customEntries, nextEntry],
                    },
                  };
                  setLocalBook(next);
                  handleSaveBookChanges(next);
                }}
                className="text-pressable inline-flex items-center gap-1 text-[13px] font-medium text-[var(--text-l3)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加一条</span>
              </button>
            </div>

            <div className="mt-3 space-y-2.5">
              {localBook.codex.customEntries.length === 0 ? (
                <p className="py-4 text-center text-[12px] text-[var(--text-muted)]">
                  暂无自定义设定条目
                </p>
              ) : (
                localBook.codex.customEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="relative rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const next = {
                          ...localBook,
                          codex: {
                            ...localBook.codex,
                            customEntries: localBook.codex.customEntries.filter(
                              (e) => e.id !== entry.id
                            ),
                          },
                        };
                        setLocalBook(next);
                        handleSaveBookChanges(next);
                      }}
                      className="pressable absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-subtle)] hover:text-[var(--text-l3)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="text"
                      value={entry.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setLocalBook((prev) => ({
                          ...prev,
                          codex: {
                            ...prev.codex,
                            customEntries: prev.codex.customEntries.map((item) =>
                              item.id === entry.id ? { ...item, title: val } : item
                            ),
                          },
                        }));
                      }}
                      onBlur={() => handleSaveBookChanges(localBook)}
                      placeholder="设定标题"
                      className="w-full bg-transparent pr-7 text-[13px] font-medium text-[var(--text-l3)] outline-none"
                    />
                    <textarea
                      rows={2}
                      value={entry.content}
                      onChange={(e) => {
                        const val = e.target.value;
                        setLocalBook((prev) => ({
                          ...prev,
                          codex: {
                            ...prev.codex,
                            customEntries: prev.codex.customEntries.map((item) =>
                              item.id === entry.id ? { ...item, content: val } : item
                            ),
                          },
                        }));
                      }}
                      onBlur={() => handleSaveBookChanges(localBook)}
                      placeholder="设定内容"
                      className="mt-1.5 w-full resize-none bg-transparent text-[13px] text-[var(--text-l4)] outline-none"
                    />
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Book Info / Delete Tab */}
      {activeTab === 'info' && (
        <div className="mt-4 space-y-4">
          <div className="rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4 space-y-3">
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-l4)]">
                书名
              </label>
              <input
                type="text"
                value={localBook.title}
                onChange={(e) =>
                  setLocalBook((prev) => ({ ...prev, title: e.target.value }))
                }
                onBlur={() => handleSaveBookChanges(localBook)}
                className="mt-1 h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-[var(--text-l4)]">
                故事内容
              </label>
              <textarea
                rows={4}
                value={localBook.storyContent}
                onChange={(e) =>
                  setLocalBook((prev) => ({
                    ...prev,
                    storyContent: e.target.value,
                  }))
                }
                onBlur={() => handleSaveBookChanges(localBook)}
                className="mt-1 w-full resize-none rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3 text-[13px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
              />
            </div>
            <button
              type="button"
              onClick={() => handleSaveBookChanges(localBook)}
              className="pressable h-10 w-full rounded-[10px] bg-[var(--ink-black)] text-[13px] font-medium text-[var(--bg-canvas)]"
            >
              保存修改
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDeleteBookConfirm(true)}
            className="pressable h-11 w-full rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] text-[14px] font-medium text-[var(--text-l3)]"
          >
            删除此书
          </button>
        </div>
      )}

      {/* Context Budget Adjust Sheet */}
      <BottomSheet
        open={budgetSheetOpen}
        onClose={() => setBudgetSheetOpen(false)}
        title="调整上下文预算"
      >
        <div className="space-y-4 p-4 pb-8">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setBudgetUnlimited(true)}
              className={`pressable h-10 rounded-[10px] border text-[13px] font-medium ${
                budgetUnlimited
                  ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                  : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
              }`}
            >
              不限（默认）
            </button>
            <button
              type="button"
              onClick={() => setBudgetUnlimited(false)}
              className={`pressable h-10 rounded-[10px] border text-[13px] font-medium ${
                !budgetUnlimited
                  ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                  : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
              }`}
            >
              手动限制字数
            </button>
          </div>

          {!budgetUnlimited && (
            <div>
              <label className="block text-[13px] text-[var(--text-l4)]">
                最大注入字数（单位：字）
              </label>
              <input
                type="number"
                min={500}
                max={48000}
                step={500}
                value={budgetNumInput}
                onChange={(e) => setBudgetNumInput(e.target.value)}
                className="font-mono-tabular mt-1.5 h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
              />
            </div>
          )}

          <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
            截断优先级（超窗时）：先舍弃「自定义设定」中优先级最低的条目 → 再压缩「人物卡」描述 → 再截断「分卷大纲」的远期部分；「世界观核心」与「本章出场角色」永不截断。
          </p>

          <button
            type="button"
            onClick={async () => {
              const parsed = Number.parseInt(budgetNumInput, 10);
              const nextBudget = budgetUnlimited
                ? null
                : Number.isFinite(parsed) && parsed > 0
                  ? parsed
                  : 8000;
              const nextBook: Book = {
                ...localBook,
                codex: { ...localBook.codex, contextBudget: nextBudget },
              };
              await handleSaveBookChanges(nextBook);
              setBudgetSheetOpen(false);
              showToast(
                nextBudget === null
                  ? '已设为上下文预算：不限'
                  : `已设为上下文预算：${nextBudget} 字`
              );
            }}
            className="pressable h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)]"
          >
            确定
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={deleteBookConfirm}
        title="确认删除书籍"
        description={`确定要永久删除《${localBook.title}》吗？将同时清理全部章节与相关草稿。`}
        confirmLabel="确认删除"
        onCancel={() => setDeleteBookConfirm(false)}
        onConfirm={async () => {
          setDeleteBookConfirm(false);
          await deleteBookCascade(localBook.id);
          await onReload();
          showToast('书籍已删除');
          onBack();
        }}
      />
    </div>
  );
}
