import React, { useMemo, useState } from 'react';
import { ArrowRight, Plus, Search } from 'lucide-react';
import { BookCover } from '../components/ui/BookCover';
import { BottomSheet, ConfirmDialog, SkeletonCard } from '../components/ui/CommonUI';
import { MainTopBar, ThreeDotsIcon } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { exportBookMarkdown, exportBookTxt } from '../services/syncExport';
import { Book, GenerationDraft } from '../types/models';
import { countWords, uid } from '../utils/format';
import { getEffectiveBookProgress } from '../utils/readingStats';

interface BookshelfViewProps {
  onOpenReader: (book: Book) => void;
  onOpenBookDetail: (book: Book) => void;
  onOpenNewBook: () => void;
  onEditBook: (book: Book) => void;
  onResumeDraft?: (draft: GenerationDraft) => void;
  onOpenBackupRestore?: () => void;
  scrolled?: boolean;
  hiddenForKeyboard?: boolean;
  onFilterResetScroll?: () => void;
}

type GroupFilter = 'all' | 'unread' | 'reading' | 'finished' | string;

export const BookshelfView: React.FC<BookshelfViewProps> = ({
  onOpenReader,
  onOpenBookDetail,
  onOpenNewBook,
  onEditBook,
  onResumeDraft,
  onOpenBackupRestore,
  scrolled = false,
  hiddenForKeyboard = false,
  onFilterResetScroll,
}) => {
  const {
    loading,
    books,
    chapters,
    volumes,
    characters,
    groups,
    drafts,
    bookProgresses,
    storageEstimate,
    deleteDraft,
    deleteBook,
    saveGroup,
    deleteGroup,
    showToast,
  } = useApp();

  const [selectedGroup, setSelectedGroup] = useState<GroupFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [groupSheetOpen, setGroupSheetOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [actionBook, setActionBook] = useState<Book | null>(null);
  const [confirmDeleteBook, setConfirmDeleteBook] = useState<Book | null>(null);
  const [newGroupName, setNewGroupName] = useState('');

  const currentGroupLabel = useMemo(() => {
    if (selectedGroup === 'all') return '书架';
    if (selectedGroup === 'unread') return '待读';
    if (selectedGroup === 'reading') return '在读';
    if (selectedGroup === 'finished') return '已读完';
    return groups.find((g) => g.id === selectedGroup)?.name || '书架';
  }, [selectedGroup, groups]);

  const filteredBooks = useMemo(() => {
    let list = [...books];
    if (selectedGroup === 'unread' || selectedGroup === 'reading' || selectedGroup === 'finished') {
      list = list.filter((b) => b.status === selectedGroup);
    } else if (selectedGroup !== 'all') {
      list = list.filter((b) => b.groupIds?.includes(selectedGroup));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          b.description.toLowerCase().includes(q) ||
          b.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    return list;
  }, [books, selectedGroup, searchQuery]);

  const shelfCovers = useMemo(() => filteredBooks.slice(0, 4), [filteredBooks]);
  const latestBook = useMemo(() => {
    if (books.length === 0) return undefined;
    return [...books].sort(
      (a, b) => (b.lastReadAt || b.updatedAt) - (a.lastReadAt || a.updatedAt)
    )[0];
  }, [books]);

  const handleAddGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    await saveGroup({
      id: uid('grp'),
      name: newGroupName.trim(),
      order: groups.length,
    });
    setNewGroupName('');
    showToast('已创建分组');
  };

  const latestPct = latestBook
    ? getEffectiveBookProgress(latestBook, chapters, bookProgresses).percent.toFixed(1)
    : '0.0';

  return (
    <div
      className={
        latestBook
          ? 'pb-[calc(168px+env(safe-area-inset-bottom))] lg:pb-24'
          : 'pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-12'
      }
    >
      <MainTopBar
        title={currentGroupLabel}
        hasDropdown
        onTitleClick={() => setGroupSheetOpen(true)}
        rightMode="single-more"
        scrolled={scrolled}
        onMoreClick={() => setMoreSheetOpen(true)}
      />

      <div className="px-[16px] pt-2">
        <div className="relative">
          <Search className="w-[18px] h-[18px] stroke-[1.5] text-[var(--text-3)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              onFilterResetScroll?.();
            }}
            placeholder={`搜索 ${books.length} 本书`}
            className="w-full h-[48px] rounded-full bg-[var(--surface-2)] pl-11 pr-4 text-[15px] text-[var(--text-1)] placeholder:text-[var(--text-3)]"
          />
        </div>

        {/* 存储配额超过 80% 提示 */}
        {storageEstimate.supported && storageEstimate.ratio >= 0.8 && (
          <div className="mt-3 px-3.5 py-2.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface-2)] flex items-center justify-between gap-2 text-[12px]">
            <span className="text-[var(--text-2)] tabular-nums">
              本地存储空间已使用 {Math.round(storageEstimate.ratio * 100)}%，建议及时备份或清理缓存
            </span>
            {onOpenBackupRestore && (
              <button
                type="button"
                onClick={onOpenBackupRestore}
                className="text-[var(--text-1)] font-medium whitespace-nowrap shrink-0"
              >
                去管理 ›
              </button>
            )}
          </div>
        )}

        {/* 意外中断的生成草稿恢复提示 */}
        {drafts.length > 0 && (
          <div className="mt-3 space-y-2">
            {drafts.slice(0, 3).map((d) => {
              const targetBook = books.find((b) => b.id === d.bookId);
              if (!targetBook) return null;
              const draftWords = countWords(d.content);
              const draftOrder = d.targetOrder || d.chapterNumber || 1;
              return (
                <div
                  key={d.id}
                  className="px-3.5 py-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] flex flex-wrap items-center justify-between gap-2 text-[12px]"
                >
                  <span className="text-[var(--text-2)] tabular-nums">
                    检测到未完成的生成（《{targetBook.title}》· 第 {draftOrder} 章，已{' '}
                    {draftWords.toLocaleString('zh-CN')} 字）
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {onResumeDraft ? (
                      <button
                        type="button"
                        onClick={() => onResumeDraft(d)}
                        className="pressable px-2.5 h-[26px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[11px] font-medium"
                      >
                        继续生成
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenBookDetail(targetBook)}
                        className="pressable px-2.5 h-[26px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[11px] font-medium"
                      >
                        前往目录继续
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenBookDetail(targetBook)}
                      className="text-[var(--text-2)] hover:text-[var(--text-1)]"
                    >
                      查看目录
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteDraft(d.id)}
                      className="text-[var(--text-3)] hover:text-[var(--text-1)]"
                    >
                      丢弃
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {loading ? (
          <div className="mt-6 space-y-4">
            <SkeletonCard lines={3} />
            <SkeletonCard lines={3} />
          </div>
        ) : books.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center text-center">
            <div className="w-[90px] h-[120px] rounded-[6px] border border-dashed border-[var(--border-deep)] flex items-center justify-center text-[var(--text-4)] text-[13px]">
              暂无书籍
            </div>
            <p className="mt-5 text-[14px] text-[var(--text-3)]">空空如也，去创建第一本书吧</p>
            <button
              type="button"
              onClick={onOpenNewBook}
              className="mt-4 px-6 h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold hover:opacity-90"
            >
              新建书籍
            </button>
          </div>
        ) : (
          <>
            {shelfCovers.length > 0 && (
              <div className="py-[24px] flex flex-col items-center">
                <div className="flex items-end justify-center h-[132px]">
                  {shelfCovers.map((book, idx) => {
                    const angles =
                      shelfCovers.length === 1
                        ? [0]
                        : shelfCovers.length === 2
                        ? [-6, 6]
                        : shelfCovers.length === 3
                        ? [-6, 0, 6]
                        : [-6, -2, 2, 6];
                    const rot = angles[idx] ?? 0;
                    const yOffset = Math.abs(rot) === 6 ? 4 : 0;
                    return (
                      <div
                        key={book.id}
                        onClick={() => onOpenBookDetail(book)}
                        style={{
                          transform: `rotate(${rot}deg) translateY(${yOffset}px)`,
                          marginLeft: idx === 0 ? 0 : -22,
                          zIndex: idx + 1,
                        }}
                        className="cursor-pointer transition-transform hover:-translate-y-1.5"
                      >
                        <BookCover book={book} width={90} height={120} radius={6} />
                      </div>
                    );
                  })}
                </div>
                <div className="w-[86%] mx-auto mt-[-2px] relative z-10">
                  <div className="h-[6px] w-full rounded-[3px] bg-[var(--border-deep)]" />
                  <div className="h-[1px] w-[96%] mx-auto bg-[var(--divider)]" />
                </div>
              </div>
            )}

            {filteredBooks.length === 0 ? (
              <div className="py-12 text-center text-[14px] text-[var(--text-3)]">
                当前筛选下没有匹配的书籍
              </div>
            ) : (
              <div className="divide-y divide-[var(--divider)]">
                {filteredBooks.map((book) => {
                  const pct = getEffectiveBookProgress(book, chapters, bookProgresses).percent.toFixed(1);
                  return (
                    <div key={book.id} className="py-[18px] flex gap-3.5 items-stretch">
                      <div
                        onClick={() => onOpenBookDetail(book)}
                        className="cursor-pointer shrink-0"
                      >
                        <BookCover book={book} width={60} height={80} radius={4} />
                      </div>

                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <div
                          onClick={() => onOpenBookDetail(book)}
                          className="cursor-pointer"
                        >
                          <h3 className="text-[17px] font-bold text-[var(--text-1)] leading-snug line-clamp-2">
                            {book.title}
                          </h3>
                          {book.author && (
                            <p className="mt-0.5 text-[13px] text-[var(--text-3)] truncate">
                              {book.author}
                            </p>
                          )}
                          <p className="mt-1 text-[13px] text-[var(--text-3)] leading-snug line-clamp-2">
                            {book.description || '暂无简介'}
                          </p>
                        </div>

                        <div className="mt-2 flex items-center justify-between">
                          <span className="text-[12px] text-[var(--text-3)] tabular-nums">{pct}%</span>
                          <button
                            type="button"
                            onClick={() => setActionBook(book)}
                            aria-label={`${book.title} 更多操作`}
                            className="w-8 h-7 -mr-1.5 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)]"
                          >
                            <ThreeDotsIcon />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* 悬浮续读条：移动端在浮岛导航上方 12px 悬浮，输入聚焦时自动淡出避让键盘 */}
      {latestBook && (
        <div
          className={`fixed bottom-[calc(88px+env(safe-area-inset-bottom))] left-[16px] right-[16px] lg:left-[264px] lg:right-4 lg:bottom-5 lg:max-w-[688px] lg:mx-auto z-40 transition-opacity duration-150 ${
            hiddenForKeyboard ? 'opacity-0 pointer-events-none lg:opacity-100 lg:pointer-events-auto' : 'opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={() => onOpenReader(latestBook)}
            className="w-full h-[60px] rounded-[30px] bg-[var(--surface)]/95 backdrop-blur-[8px] border border-[var(--border)] shadow-[0_4px_16px_rgba(0,0,0,0.04)] px-3 flex items-center gap-3 text-left active:scale-[0.99] transition-transform"
          >
            <BookCover book={latestBook} width={36} height={48} radius={4} />
            <div className="flex-1 min-w-0">
              <div className="text-[14px] font-bold text-[var(--text-1)] truncate">
                {latestBook.title}
              </div>
              <div className="text-[12px] text-[var(--text-3)] tabular-nums truncate">
                继续阅读 · {latestPct}%
              </div>
            </div>
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-1)] shrink-0">
              <ArrowRight className="w-4 h-4 stroke-[1.75]" />
            </div>
          </button>
        </div>
      )}

      <BottomSheet
        open={groupSheetOpen}
        onClose={() => setGroupSheetOpen(false)}
        title="书架分组"
      >
        <div className="space-y-1.5">
          {[
            { id: 'all', label: '全部书籍', count: books.length },
            { id: 'unread', label: '待读', count: books.filter((b) => b.status === 'unread').length },
            { id: 'reading', label: '在读', count: books.filter((b) => b.status === 'reading').length },
            { id: 'finished', label: '已读完', count: books.filter((b) => b.status === 'finished').length },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSelectedGroup(item.id);
                setGroupSheetOpen(false);
                onFilterResetScroll?.();
              }}
              className={`w-full h-[46px] px-4 rounded-[12px] flex items-center justify-between text-[15px] ${
                selectedGroup === item.id
                  ? 'bg-[var(--surface-2)] font-semibold text-[var(--text-1)]'
                  : 'text-[var(--text-2)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              <span>{item.label}</span>
              <span className="text-[13px] text-[var(--text-3)] tabular-nums">{item.count}</span>
            </button>
          ))}

          {groups.length > 0 && (
            <div className="pt-2 mt-2 border-t border-[var(--divider)] space-y-1.5">
              <div className="px-2 text-[12px] text-[var(--text-3)]">自定义分组</div>
              {groups.map((g) => (
                <div key={g.id} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedGroup(g.id);
                      setGroupSheetOpen(false);
                      onFilterResetScroll?.();
                    }}
                    className={`flex-1 h-[44px] px-4 rounded-[12px] flex items-center justify-between text-[14px] ${
                      selectedGroup === g.id
                        ? 'bg-[var(--surface-2)] font-semibold text-[var(--text-1)]'
                        : 'text-[var(--text-2)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <span>{g.name}</span>
                    <span className="text-[12px] text-[var(--text-3)] tabular-nums">
                      {books.filter((b) => b.groupIds?.includes(g.id)).length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteGroup(g.id)}
                    className="px-2.5 h-[36px] text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                  >
                    删除
                  </button>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleAddGroup} className="pt-3 mt-3 border-t border-[var(--divider)] flex gap-2">
            <input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="新建自定义分组名称"
              className="flex-1 h-[42px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
            />
            <button
              type="submit"
              className="px-4 h-[42px] rounded-[10px] bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
            >
              添加
            </button>
          </form>
        </div>
      </BottomSheet>

      <BottomSheet open={moreSheetOpen} onClose={() => setMoreSheetOpen(false)} title="书架操作">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false);
              onOpenNewBook();
            }}
            className="w-full h-[48px] px-4 rounded-[12px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>新建书籍</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMoreSheetOpen(false);
              setGroupSheetOpen(true);
            }}
            className="w-full h-[48px] px-4 rounded-[12px] border border-[var(--border)] text-[15px] text-[var(--text-1)]"
          >
            管理分组筛选
          </button>
        </div>
      </BottomSheet>

      <BottomSheet
        open={!!actionBook}
        onClose={() => setActionBook(null)}
        title={actionBook?.title || '书籍操作'}
      >
        {actionBook && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const target = actionBook;
                setActionBook(null);
                onOpenReader(target);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
            >
              继续阅读
            </button>
            <button
              type="button"
              onClick={() => {
                const target = actionBook;
                setActionBook(null);
                onOpenBookDetail(target);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
            >
              章节目录与 AI 创作
            </button>
            <button
              type="button"
              onClick={() => {
                const target = actionBook;
                setActionBook(null);
                onEditBook(target);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
            >
              编辑信息
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  exportBookTxt(
                    actionBook,
                    chapters.filter((c) => c.bookId === actionBook.id),
                    volumes.filter((v) => v.bookId === actionBook.id),
                    characters
                  );
                  showToast('已导出整书 TXT');
                  setActionBook(null);
                }}
                className="h-[44px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-2)]"
              >
                导出 TXT
              </button>
              <button
                type="button"
                onClick={() => {
                  exportBookMarkdown(
                    actionBook,
                    chapters.filter((c) => c.bookId === actionBook.id),
                    volumes.filter((v) => v.bookId === actionBook.id),
                    characters
                  );
                  showToast('已导出整书 Markdown');
                  setActionBook(null);
                }}
                className="h-[44px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-2)]"
              >
                导出 Markdown
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                const target = actionBook;
                setActionBook(null);
                setConfirmDeleteBook(target);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-3)]"
            >
              删除书籍
            </button>
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={!!confirmDeleteBook}
        title="确认删除书籍？"
        description={`删除《${confirmDeleteBook?.title || ''}》将同时移除其全部章节、分卷、人物卡、笔记与书签，此操作不可撤销。`}
        confirmLabel="确认删除"
        onCancel={() => setConfirmDeleteBook(null)}
        onConfirm={async () => {
          if (confirmDeleteBook) {
            await deleteBook(confirmDeleteBook.id);
            showToast('已删除书籍');
            setConfirmDeleteBook(null);
          }
        }}
      />
    </div>
  );
};
