import React, { useMemo } from 'react';
import { BookOpen, Plus } from 'lucide-react';
import type {
  Book,
  Chapter,
  CoverItem,
  DraftRecord,
  LocalPreferences,
} from '../../types/mielle';
import { deleteFromStore } from '../../db/mielleDb';
import { countChineseWords } from '../../utils/aiClient';
import { BookCoverView } from '../ui/BookCoverView';
import { useToast } from '../ui/ToastProvider';

interface BookshelfViewProps {
  books: Book[];
  chapters: Chapter[];
  covers: CoverItem[];
  drafts: DraftRecord[];
  prefs: LocalPreferences;
  quotaOver80: boolean;
  onDismissQuotaBanner: () => void;
  onCreateBookTab: () => void;
  onOpenBookDetail: (bookId: string) => void;
  onOpenReader: (bookId: string, chapterId?: string) => void;
  onResumeDraftGen: (draft: DraftRecord) => void;
  onInspectDraft: (draft: DraftRecord) => void;
  onReload: () => Promise<void>;
}

export function BookshelfView({
  books,
  chapters,
  covers,
  drafts,
  prefs,
  quotaOver80,
  onDismissQuotaBanner,
  onCreateBookTab,
  onOpenBookDetail,
  onOpenReader,
  onResumeDraftGen,
  onInspectDraft,
  onReload,
}: BookshelfViewProps) {
  const { showToast } = useToast();

  const chapterStatsByBook = useMemo(() => {
    const map: Record<string, { count: number; words: number }> = {};
    for (const ch of chapters) {
      if (!map[ch.bookId]) map[ch.bookId] = { count: 0, words: 0 };
      map[ch.bookId].count += 1;
      map[ch.bookId].words += ch.wordCount;
    }
    return map;
  }, [chapters]);

  const recoverableDrafts = useMemo(
    () =>
      drafts.filter(
        (d) =>
          (d.status === 'generating' || d.status === 'aborted') &&
          d.content.trim().length > 0
      ),
    [drafts]
  );

  const sortedBooks = useMemo(
    () => [...books].sort((a, b) => b.updatedAt - a.updatedAt),
    [books]
  );

  return (
    <div className="animate-tab-enter mx-auto max-w-5xl px-4 pb-36 pt-4">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-4 pb-4">
        <h1 className="text-[22px] font-semibold tracking-tight text-[var(--text-l3)] whitespace-nowrap">
          墨言
        </h1>
        <button
          type="button"
          onClick={onCreateBookTab}
          className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--ink-black)] px-4 text-[13px] font-medium text-[var(--bg-canvas)] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" strokeWidth={2} />
          <span>新建书籍</span>
        </button>
      </header>

      {/* Quota > 80% One-Time Warning */}
      {quotaOver80 && (
        <div className="mb-3 flex items-center justify-between gap-3 rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3.5 py-2.5 text-[12px] text-[var(--text-l3)]">
          <span>本地存储接近上限，建议清理缓存或导出备份</span>
          <button
            type="button"
            onClick={onDismissQuotaBanner}
            className="text-pressable shrink-0 font-medium text-[var(--text-l4)]"
          >
            知道了
          </button>
        </div>
      )}

      {/* Unfinished / Crashed Generation Recovery Banners */}
      {recoverableDrafts.length > 0 && (
        <div className="mb-4 space-y-2">
          {recoverableDrafts.map((dr) => {
            const book = books.find((b) => b.id === dr.bookId);
            const words = countChineseWords(dr.content);
            return (
              <div
                key={dr.id}
                className="flex flex-col gap-2 rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="text-[12px] text-[var(--text-l3)]">
                  检测到未完成的生成（{book?.title || '未知书籍'} · 第 {dr.chapterOrder} 章，已{' '}
                  <span className="font-mono-tabular">{words.toLocaleString()}</span> 字）
                </div>
                <div className="flex items-center gap-3 text-[12px] font-medium">
                  <button
                    type="button"
                    onClick={() => onInspectDraft(dr)}
                    className="text-pressable text-[var(--text-l4)] hover:text-[var(--text-l3)]"
                  >
                    恢复查看
                  </button>
                  <button
                    type="button"
                    onClick={() => onResumeDraftGen(dr)}
                    className="text-pressable text-[var(--text-l3)] underline"
                  >
                    继续生成
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteFromStore('drafts', dr.id);
                      await onReload();
                      showToast('已丢弃草稿');
                    }}
                    className="text-pressable text-[var(--text-muted)]"
                  >
                    丢弃
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Book Grid */}
      {sortedBooks.length === 0 ? (
        <div className="mt-8 rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-6 py-16 text-center">
          <p className="text-[14px] text-[var(--text-l4)]">书架还没有作品</p>
          <button
            type="button"
            onClick={onCreateBookTab}
            className="pressable mt-4 rounded-full bg-[var(--ink-black)] px-5 py-2 text-[13px] font-medium text-[var(--bg-canvas)]"
          >
            创建第一本书
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
          {sortedBooks.map((book, idx) => {
            const stat = chapterStatsByBook[book.id] || { count: 0, words: 0 };
            const hasSavedPos = prefs.readingPosition?.bookId === book.id;
            return (
              <div
                key={book.id}
                style={idx < 8 ? { animationDelay: `${idx * 30}ms` } : undefined}
                className={`card-hover flex flex-col rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-3 ${
                  idx < 8 ? 'animate-list-item' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => onOpenBookDetail(book.id)}
                  className="pressable text-left"
                >
                  <BookCoverView
                    book={book}
                    covers={covers}
                    grayscaleCovers={prefs.grayscaleCovers}
                  />
                  <h2 className="mt-2.5 truncate text-[15px] font-semibold text-[var(--text-l3)]">
                    {book.title}
                  </h2>
                  <div className="font-mono-tabular mt-0.5 flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                    <span>{stat.count} 章</span>
                    <span aria-hidden="true">·</span>
                    <span>{stat.words.toLocaleString()} 字</span>
                  </div>
                </button>

                {stat.count > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenReader(
                        book.id,
                        hasSavedPos ? prefs.readingPosition?.chapterId : undefined
                      )
                    }
                    className="pressable mt-2.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-l2)] bg-[var(--bg-l1)] text-[12px] font-medium text-[var(--text-l3)] hover:bg-[var(--bg-l1-active)]"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>{hasSavedPos ? '继续阅读' : '开始阅读'}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
