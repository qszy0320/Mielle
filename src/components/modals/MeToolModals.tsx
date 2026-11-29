import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Plus, Trash2, Upload } from 'lucide-react';
import { BottomSheet } from '../ui/CommonUI';
import { BookCover, COVER_PRESETS } from '../ui/BookCover';
import { useApp } from '../../context/AppContext';
import { dbApi } from '../../db/indexedDb';
import { PromptTemplate } from '../../types/models';
import { countWords, uid } from '../../utils/format';
import { processAndSaveImage } from '../../utils/image';
import { getEffectiveBookProgress } from '../../utils/readingStats';

export type MeToolModalId =
  | null
  | 'profile'
  | 'search'
  | 'import-books'
  | 'tags'
  | 'groups'
  | 'lists'
  | 'my-reading'
  | 'my-reviews'
  | 'notes'
  | 'templates'
  | 'gen-history'
  | 'reader-theme'
  | 'cover-gallery';

interface MeToolModalsProps {
  activeModal: MeToolModalId;
  onClose: () => void;
  onOpenBookDetail: (bookId: string) => void;
  onOpenReader: (bookId: string) => void;
  onOpenApiConfig: () => void;
}

export const MeToolModals: React.FC<MeToolModalsProps> = ({
  activeModal,
  onClose,
  onOpenBookDetail,
  onOpenReader,
}) => {
  const {
    books,
    chapters,
    bookProgresses,
    readingSpeedInfo,
    notes,
    reviews,
    groups,
    lists,
    templates,
    logs,
    settings,
    updateSettings,
    saveBook,
    saveChapter,
    saveGroup,
    deleteGroup,
    saveList,
    deleteList,
    saveReview,
    deleteReview,
    deleteNote,
    saveTemplate,
    deleteTemplate,
    showToast,
  } = useApp();

  const [nickInput, setNickInput] = useState(settings.nickname);
  const [speedInput, setSpeedInput] = useState(String(settings.readingSpeedWpm));
  const [speedSourceInput, setSpeedSourceInput] = useState<'auto' | 'manual'>(
    settings.readingSpeedSource === 'manual' ? 'manual' : 'auto'
  );

  useEffect(() => {
    if (activeModal === 'profile') {
      setNickInput(settings.nickname);
      setSpeedInput(String(settings.readingSpeedWpm));
      setSpeedSourceInput(settings.readingSpeedSource === 'manual' ? 'manual' : 'auto');
    }
  }, [activeModal, settings.nickname, settings.readingSpeedWpm, settings.readingSpeedSource]);
  const [searchTerm, setSearchTerm] = useState('');
  const [tagReplaceFrom, setTagReplaceFrom] = useState('');
  const [tagReplaceTo, setTagReplaceTo] = useState('');
  const [groupName, setGroupName] = useState('');
  const [listName, setListName] = useState('');
  const [listDesc, setListDesc] = useState('');
  const [listSelectedBooks, setListSelectedBooks] = useState<string[]>([]);
  const [reviewBookId, setReviewBookId] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewContent, setReviewContent] = useState('');
  const [editingTpl, setEditingTpl] = useState<Partial<PromptTemplate> | null>(null);
  const [importTitle, setImportTitle] = useState('');
  const [importAuthor, setImportAuthor] = useState('');
  const [importText, setImportText] = useState('');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    books.forEach((b) => b.tags.forEach((t) => map.set(t, (map.get(t) || 0) + 1)));
    return Array.from(map.entries());
  }, [books]);

  const handleImportTxtFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportText(reader.result);
        if (!importTitle) setImportTitle(file.name.replace(/\.(txt|md)$/i, ''));
      }
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleConfirmBookImport = async () => {
    if (!importTitle.trim() || !importText.trim()) {
      showToast('请提供书名与文本内容');
      return;
    }
    const now = Date.now();
    const bookId = uid('book');
    await saveBook({
      id: bookId,
      title: importTitle.trim(),
      author: importAuthor.trim(),
      description: importText.slice(0, 120).replace(/\s+/g, ' '),
      status: 'unread',
      groupIds: [],
      tags: ['导入'],
      coverPresetIndex: 0,
      settings: {
        worldview: '',
        style: '',
        forbiddenWords: '',
        perspective: '第三人称',
        recentContextChars: 2000,
        tokenBudget: null,
      },
      rollingSummary: '',
      totalReadSeconds: 0,
      createdAt: now,
      updatedAt: now,
    });

    const lines = importText.split(/\r?\n/);
    const chapterRegex = /^(第[一二三四五六七八九十百千万0-9]+[章节回卷集篇].*|Chapter\s+\d+.*|#+ .+)$/i;
    const parsedChapters: { title: string; content: string }[] = [];
    let currentTitle = '第一章 正文';
    let buffer: string[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (chapterRegex.test(trimmed) && trimmed.length <= 45) {
        if (buffer.join('\n').trim()) {
          parsedChapters.push({ title: currentTitle, content: buffer.join('\n').trim() });
        }
        currentTitle = trimmed.replace(/^#+\s*/, '');
        buffer = [];
      } else {
        buffer.push(line);
      }
    }
    if (buffer.join('\n').trim()) {
      parsedChapters.push({ title: currentTitle, content: buffer.join('\n').trim() });
    }
    if (parsedChapters.length === 0) {
      parsedChapters.push({ title: '第一章', content: importText.trim() });
    }

    for (let i = 0; i < parsedChapters.length; i++) {
      const ch = parsedChapters[i];
      await saveChapter({
        id: uid('chap'),
        bookId,
        title: ch.title,
        content: ch.content,
        order: i + 1,
        status: 'final',
        wordCount: countWords(ch.content),
        createdAt: now + i,
        updatedAt: now + i,
      });
    }

    showToast(`已导入《${importTitle.trim()}》（共 ${parsedChapters.length} 章）`);
    setImportTitle('');
    setImportAuthor('');
    setImportText('');
    onClose();
  };

  const titleMap: Record<Exclude<MeToolModalId, null>, string> = {
    profile: '个人资料',
    search: '全局搜索',
    'import-books': '书库导入（TXT / Markdown）',
    tags: '标签管理',
    groups: '分类与分组管理',
    lists: '书单管理',
    'my-reading': '我的阅读记录',
    'my-reviews': '我的书评',
    notes: '笔记管理',
    templates: '提示词模板库',
    'gen-history': 'AI 生成历史',
    'reader-theme': '阅读器默认主题',
    'cover-gallery': '封面图集',
  };

  if (!activeModal) return null;

  return (
    <BottomSheet open={!!activeModal} onClose={onClose} title={titleMap[activeModal]}>
      {activeModal === 'profile' && (
        <div className="space-y-4">
          <div>
            <label className="block text-[13px] text-[var(--text-3)] mb-1.5">创作者昵称</label>
            <input
              value={nickInput}
              onChange={(e) => setNickInput(e.target.value)}
              className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[15px] text-[var(--text-1)]"
            />
          </div>
          <div>
            <label className="block text-[13px] text-[var(--text-3)] mb-1.5">
              阅读速度计算方式
            </label>
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'auto' as const, label: '自动测算（推荐）' },
                { id: 'manual' as const, label: '手动指定' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSpeedSourceInput(opt.id)}
                  className={`h-[40px] rounded-[10px] border text-[13px] ${
                    speedSourceInput === opt.id
                      ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] font-semibold'
                      : 'border-[var(--border-deep)] bg-[var(--surface)] text-[var(--text-2)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {speedSourceInput === 'auto' ? (
              <p className="mt-2 text-[12px] text-[var(--text-3)] leading-relaxed tabular-nums">
                {readingSpeedInfo.source === '30d'
                  ? `已基于你近 30 天 ${readingSpeedInfo.sampleHours} 小时的有效阅读自动测算：约 ${readingSpeedInfo.value} 字/分`
                  : readingSpeedInfo.source === 'history'
                  ? `已基于历史 ${readingSpeedInfo.sampleHours} 小时的有效阅读自动测算：约 ${readingSpeedInfo.value} 字/分`
                  : `有效阅读样本不足（需累计满 10 分钟且 3,000 字，当前 ${Math.round(
                      readingSpeedInfo.sampleSeconds / 60
                    )} 分钟 / ${readingSpeedInfo.sampleWords} 字），暂按 400 字/分估算`}
              </p>
            ) : (
              <div className="mt-2.5">
                <input
                  type="number"
                  min={30}
                  max={3000}
                  value={speedInput}
                  onChange={(e) => setSpeedInput(e.target.value)}
                  placeholder="例如：400"
                  className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[15px] text-[var(--text-1)] tabular-nums"
                />
                <p className="mt-1 text-[11px] text-[var(--text-3)]">单位：字/分钟（30–3000）</p>
              </div>
            )}
          </div>
          <label className="inline-flex items-center gap-2 px-4 h-[40px] rounded-full border border-[var(--border-deep)] text-[13px] text-[var(--text-2)] cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>上传头像</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  const oldId = settings.avatarImageId;
                  const stored = await processAndSaveImage(file, 'avatar');
                  updateSettings({ avatarImageId: stored.id, avatarDataUrl: undefined });
                  if (oldId && oldId !== stored.id) {
                    void dbApi.deleteImageIfUnreferenced(oldId);
                  }
                  showToast('头像已更新');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : '头像处理失败');
                }
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              const parsedSpeed = parseInt(speedInput, 10);
              updateSettings({
                nickname: nickInput.trim() || 'Mielle 作者',
                readingSpeedSource: speedSourceInput,
                readingSpeedWpm: Math.min(
                  3000,
                  Math.max(30, Number.isFinite(parsedSpeed) ? parsedSpeed : 400)
                ),
              });
              showToast('个人资料已保存');
              onClose();
            }}
            className="w-full h-[48px] rounded-[24px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold"
          >
            保存
          </button>
        </div>
      )}

      {activeModal === 'search' && (
        <div className="space-y-4">
          <input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="搜索书名、章节正文、阅读笔记..."
            autoFocus
            className="w-full h-[46px] px-4 rounded-full bg-[var(--surface-2)] text-[14px] text-[var(--text-1)]"
          />
          {searchTerm.trim() ? (
            <div className="space-y-3">
              {books
                .filter(
                  (b) =>
                    b.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    b.author.toLowerCase().includes(searchTerm.toLowerCase())
                )
                .map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenBookDetail(b.id);
                    }}
                    className="w-full p-3 rounded-[12px] border border-[var(--border)] text-left hover:bg-[var(--surface-hover)]"
                  >
                    <div className="text-[14px] font-semibold text-[var(--text-1)]">
                      书籍 · {b.title}
                    </div>
                    {b.author && <div className="text-[12px] text-[var(--text-3)]">{b.author}</div>}
                  </button>
                ))}
              {chapters
                .filter(
                  (c) =>
                    c.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    c.content.toLowerCase().includes(searchTerm.toLowerCase())
                )
                .slice(0, 10)
                .map((c) => {
                  const bk = books.find((b) => b.id === c.bookId);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        if (bk) {
                          onClose();
                          onOpenBookDetail(bk.id);
                        }
                      }}
                      className="w-full p-3 rounded-[12px] border border-[var(--border)] text-left hover:bg-[var(--surface-hover)]"
                    >
                      <div className="text-[13px] font-semibold text-[var(--text-1)]">
                        章节 · {bk?.title} / {c.title}
                      </div>
                      <div className="text-[12px] text-[var(--text-3)] line-clamp-2 mt-0.5">
                        {c.content.slice(0, 100)}
                      </div>
                    </button>
                  );
                })}
            </div>
          ) : (
            <div className="py-8 text-center text-[13px] text-[var(--text-4)]">
              输入关键词搜索全库内容
            </div>
          )}
        </div>
      )}

      {activeModal === 'import-books' && (
        <div className="space-y-3">
          <label className="w-full h-[46px] rounded-[12px] border border-dashed border-[var(--border-deep)] flex items-center justify-center gap-2 text-[13px] text-[var(--text-2)] cursor-pointer hover:bg-[var(--surface-hover)]">
            <Upload className="w-4 h-4" />
            <span>选择本地 .txt / .md 文件自动拆章</span>
            <input
              type="file"
              accept=".txt,.md,text/plain"
              onChange={handleImportTxtFile}
              className="hidden"
            />
          </label>
          <div className="grid grid-cols-2 gap-2.5">
            <input
              value={importTitle}
              onChange={(e) => setImportTitle(e.target.value)}
              placeholder="书名"
              className="h-[44px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
            />
            <input
              value={importAuthor}
              onChange={(e) => setImportAuthor(e.target.value)}
              placeholder="作者（可选）"
              className="h-[44px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
            />
          </div>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={6}
            placeholder="粘贴小说正文（自动识别“第X章”或 Markdown 标题拆分章节）"
            className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
          />
          <button
            type="button"
            onClick={handleConfirmBookImport}
            className="w-full h-[48px] rounded-[24px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold"
          >
            导入并拆章入库
          </button>
        </div>
      )}

      {activeModal === 'tags' && (
        <div className="space-y-4">
          {allTags.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-4)]">暂无标签</div>
          ) : (
            <>
              <div className="divide-y divide-[var(--divider)] border border-[var(--border)] rounded-[12px]">
                {allTags.map(([tag, count]) => (
                  <div
                    key={tag}
                    className="px-3.5 py-2.5 flex items-center justify-between text-[14px] text-[var(--text-1)]"
                  >
                    <span>{tag}</span>
                    <div className="flex items-center gap-3">
                      <span className="text-[12px] text-[var(--text-3)] tabular-nums">
                        {count} 本
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          for (const b of books) {
                            if (b.tags.includes(tag)) {
                              await saveBook({ ...b, tags: b.tags.filter((t) => t !== tag) });
                            }
                          }
                          showToast(`已移除标签「${tag}」`);
                        }}
                        className="text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                      >
                        移除
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  value={tagReplaceFrom}
                  onChange={(e) => setTagReplaceFrom(e.target.value)}
                  placeholder="原标签"
                  className="h-[40px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                />
                <input
                  value={tagReplaceTo}
                  onChange={(e) => setTagReplaceTo(e.target.value)}
                  placeholder="改为"
                  className="h-[40px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!tagReplaceFrom.trim() || !tagReplaceTo.trim()) return;
                    for (const b of books) {
                      if (b.tags.includes(tagReplaceFrom.trim())) {
                        await saveBook({
                          ...b,
                          tags: Array.from(
                            new Set(
                              b.tags.map((t) =>
                                t === tagReplaceFrom.trim() ? tagReplaceTo.trim() : t
                              )
                            )
                          ),
                        });
                      }
                    }
                    showToast('标签已批量重命名');
                    setTagReplaceFrom('');
                    setTagReplaceTo('');
                  }}
                  className="h-[40px] rounded-[10px] bg-[var(--ink)] text-[var(--on-ink)] text-[13px]"
                >
                  重命名
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {activeModal === 'groups' && (
        <div className="space-y-3">
          {groups.map((g) => (
            <div
              key={g.id}
              className="px-3.5 py-3 rounded-[12px] border border-[var(--border)] flex items-center justify-between"
            >
              <span className="text-[14px] text-[var(--text-1)]">{g.name}</span>
              <button
                type="button"
                onClick={() => deleteGroup(g.id)}
                className="text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]"
              >
                删除
              </button>
            </div>
          ))}
          <div className="flex gap-2 pt-2">
            <input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="新分组名称"
              className="flex-1 h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
            />
            <button
              type="button"
              onClick={async () => {
                if (!groupName.trim()) return;
                await saveGroup({ id: uid('grp'), name: groupName.trim(), order: groups.length });
                setGroupName('');
                showToast('分组已添加');
              }}
              className="px-4 h-[42px] rounded-[10px] bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
            >
              新建
            </button>
          </div>
        </div>
      )}

      {activeModal === 'lists' && (
        <div className="space-y-4">
          {lists.map((l) => (
            <div key={l.id} className="p-3.5 rounded-[12px] border border-[var(--border)] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-semibold text-[var(--text-1)]">{l.name}</span>
                <button
                  type="button"
                  onClick={() => deleteList(l.id)}
                  className="text-[12px] text-[var(--text-3)]"
                >
                  删除
                </button>
              </div>
              {l.description && <p className="text-[12px] text-[var(--text-3)]">{l.description}</p>}
              <div className="text-[12px] text-[var(--text-3)]">
                收录 {l.bookIds.length} 本：
                {l.bookIds
                  .map((id) => books.find((b) => b.id === id)?.title)
                  .filter(Boolean)
                  .join('、') || '无'}
              </div>
            </div>
          ))}
          <div className="pt-2 border-t border-[var(--divider)] space-y-2.5">
            <input
              value={listName}
              onChange={(e) => setListName(e.target.value)}
              placeholder="新建书单名称"
              className="w-full h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
            />
            <input
              value={listDesc}
              onChange={(e) => setListDesc(e.target.value)}
              placeholder="书单说明"
              className="w-full h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
            />
            <div className="flex flex-wrap gap-1.5">
              {books.map((b) => {
                const sel = listSelectedBooks.includes(b.id);
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() =>
                      setListSelectedBooks((prev) =>
                        sel ? prev.filter((x) => x !== b.id) : [...prev, b.id]
                      )
                    }
                    className={`px-3 h-[30px] rounded-full text-[12px] border ${
                      sel
                        ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)]'
                        : 'border-[var(--border-deep)] text-[var(--text-2)]'
                    }`}
                  >
                    {b.title}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={async () => {
                if (!listName.trim()) return;
                await saveList({
                  id: uid('list'),
                  name: listName.trim(),
                  description: listDesc.trim(),
                  bookIds: listSelectedBooks,
                  createdAt: Date.now(),
                });
                setListName('');
                setListDesc('');
                setListSelectedBooks([]);
                showToast('已保存书单');
              }}
              className="w-full h-[44px] rounded-[22px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
            >
              创建书单
            </button>
          </div>
        </div>
      )}

      {activeModal === 'my-reading' && (
        <div className="space-y-2.5">
          {books.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-4)]">暂无阅读记录</div>
          ) : (
            books.map((b) => {
              const prog = getEffectiveBookProgress(b, chapters, bookProgresses);
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenReader(b.id);
                  }}
                  className="w-full p-3 rounded-[12px] border border-[var(--border)] flex items-center justify-between text-left hover:bg-[var(--surface-hover)]"
                >
                  <div>
                    <div className="text-[14px] font-semibold text-[var(--text-1)]">{b.title}</div>
                    <div className="text-[12px] text-[var(--text-3)] tabular-nums">
                      进度 {prog.percent.toFixed(1)}% · 累计 {Math.round(prog.totalSeconds / 60)} 分钟
                    </div>
                  </div>
                  <span className="text-[12px] text-[var(--text-1)] font-medium">继续</span>
                </button>
              );
            })
          )}
        </div>
      )}

      {activeModal === 'my-reviews' && (
        <div className="space-y-4">
          {reviews.map((r) => {
            const bk = books.find((b) => b.id === r.bookId);
            return (
              <div key={r.id} className="p-3.5 rounded-[12px] border border-[var(--border)] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-semibold text-[var(--text-1)]">
                    《{bk?.title || '已删书籍'}》 · {r.rating}/5 分
                  </span>
                  <button
                    type="button"
                    onClick={() => deleteReview(r.id)}
                    className="text-[12px] text-[var(--text-3)]"
                  >
                    删除
                  </button>
                </div>
                <p className="text-[13px] text-[var(--text-2)]">{r.content}</p>
              </div>
            );
          })}
          {books.length > 0 && (
            <div className="pt-2 border-t border-[var(--divider)] space-y-2.5">
              <select
                value={reviewBookId || books[0]?.id}
                onChange={(e) => setReviewBookId(e.target.value)}
                className="w-full h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
              >
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <span className="text-[13px] text-[var(--text-3)]">评分：</span>
                {[1, 2, 3, 4, 5].map((score) => (
                  <button
                    key={score}
                    type="button"
                    onClick={() => setReviewRating(score)}
                    className={`w-8 h-8 rounded-full text-[13px] border ${
                      reviewRating === score
                        ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)]'
                        : 'border-[var(--border-deep)] text-[var(--text-2)]'
                    }`}
                  >
                    {score}
                  </button>
                ))}
              </div>
              <textarea
                value={reviewContent}
                onChange={(e) => setReviewContent(e.target.value)}
                rows={3}
                placeholder="写下读后感或阶段点评..."
                className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
              />
              <button
                type="button"
                onClick={async () => {
                  const targetBook = reviewBookId || books[0]?.id;
                  if (!targetBook || !reviewContent.trim()) return;
                  await saveReview({
                    id: uid('rev'),
                    bookId: targetBook,
                    rating: reviewRating,
                    content: reviewContent.trim(),
                    createdAt: Date.now(),
                    updatedAt: Date.now(),
                  });
                  setReviewContent('');
                  showToast('书评已保存');
                }}
                className="w-full h-[44px] rounded-[22px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
              >
                发布书评
              </button>
            </div>
          )}
        </div>
      )}

      {activeModal === 'notes' && (
        <div className="space-y-2.5">
          {notes.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-4)]">
              暂无笔记，阅读时点击页面中心可随时摘录笔记
            </div>
          ) : (
            notes.map((n) => {
              const bk = books.find((b) => b.id === n.bookId);
              return (
                <div key={n.id} className="p-3.5 rounded-[12px] border border-[var(--border)] space-y-1.5">
                  <div className="flex items-center justify-between text-[12px] text-[var(--text-3)]">
                    <span>《{bk?.title || '未知书籍'}》</span>
                    <button
                      type="button"
                      onClick={() => deleteNote(n.id)}
                      className="text-[var(--text-3)] hover:text-[var(--text-1)]"
                    >
                      删除
                    </button>
                  </div>
                  {n.quote && (
                    <div className="text-[12px] text-[var(--text-3)] bg-[var(--surface-2)] p-2 rounded-[8px]">
                      「{n.quote}」
                    </div>
                  )}
                  <div className="text-[14px] text-[var(--text-1)]">{n.content}</div>
                </div>
              );
            })
          )}
        </div>
      )}

      {activeModal === 'templates' && (
        <div className="space-y-3">
          {editingTpl ? (
            <div className="space-y-3">
              <input
                value={editingTpl.name || ''}
                onChange={(e) => setEditingTpl({ ...editingTpl, name: e.target.value })}
                placeholder="模板名称"
                className="w-full h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
              />
              <input
                value={editingTpl.category || ''}
                onChange={(e) => setEditingTpl({ ...editingTpl, category: e.target.value })}
                placeholder="分类（如：续写 / 润色 / 世界观）"
                className="w-full h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
              />
              <textarea
                value={editingTpl.content || ''}
                onChange={(e) => setEditingTpl({ ...editingTpl, content: e.target.value })}
                rows={5}
                placeholder="支持变量：{{书名}} {{人物}} {{前文}} {{大纲}} {{字数}}"
                className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTpl(null)}
                  className="h-[42px] rounded-full border border-[var(--border-deep)] text-[14px] text-[var(--text-2)]"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!editingTpl.name?.trim() || !editingTpl.content?.trim()) return;
                    await saveTemplate({
                      id: editingTpl.id || uid('tpl'),
                      name: editingTpl.name.trim(),
                      category: editingTpl.category?.trim() || '自定义',
                      content: editingTpl.content.trim(),
                      isDefault: Boolean(editingTpl.isDefault),
                      createdAt: editingTpl.createdAt || Date.now(),
                    });
                    setEditingTpl(null);
                    showToast('提示词模板已保存');
                  }}
                  className="h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
                >
                  保存模板
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setEditingTpl({ name: '', category: '自定义', content: '' })}
                className="w-full h-[42px] rounded-full border border-[var(--border-deep)] text-[13px] font-medium text-[var(--text-1)] flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>新建提示词模板</span>
              </button>
              <div className="space-y-2">
                {templates.map((t) => (
                  <div key={t.id} className="p-3 rounded-[12px] border border-[var(--border)] space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[14px] font-semibold text-[var(--text-1)]">
                        {t.name}
                        {t.isDefault && (
                          <span className="ml-2 text-[11px] px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[var(--text-1)]">
                            默认
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-2 text-[12px]">
                        {!t.isDefault && (
                          <button
                            type="button"
                            onClick={async () => {
                              for (const item of templates) {
                                await saveTemplate({ ...item, isDefault: item.id === t.id });
                              }
                              showToast('已设为默认模板');
                            }}
                            className="text-[var(--text-3)] hover:text-[var(--text-1)]"
                          >
                            设为默认
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingTpl(t)}
                          className="text-[var(--text-2)]"
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTemplate(t.id)}
                          className="text-[var(--text-3)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[12px] text-[var(--text-3)] line-clamp-2">{t.content}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {activeModal === 'gen-history' && (
        <div className="space-y-2.5">
          {logs.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-4)]">暂无 AI 生成记录</div>
          ) : (
            logs.map((lg) => {
              const isExp = expandedLogId === lg.id;
              return (
                <div key={lg.id} className="p-3.5 rounded-[12px] border border-[var(--border)] space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setExpandedLogId(isExp ? null : lg.id)}
                    className="w-full text-left space-y-1"
                  >
                    <div className="flex items-center justify-between text-[12px] text-[var(--text-3)]">
                      <span className="truncate pr-2">
                        《{lg.bookTitle}》 · {lg.model}
                        {lg.styleName ? ` · ${lg.styleName}` : ''}
                      </span>
                      <span className="inline-flex items-center gap-1 tabular-nums shrink-0">
                        <span>{lg.wordsGenerated} 字</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${isExp ? 'rotate-180' : ''}`}
                        />
                      </span>
                    </div>
                    <div className="text-[13px] text-[var(--text-1)] line-clamp-2">{lg.outputPreview}</div>
                  </button>

                  {isExp && (
                    <div className="pt-2 border-t border-[var(--divider)] space-y-2 text-[12px] text-[var(--text-3)]">
                      {lg.personaMode && (
                        <div>
                          <span className="text-[var(--text-4)]">AI 基础设定：</span>
                          <span className="text-[var(--text-2)]">{lg.personaMode}</span>
                        </div>
                      )}
                      {lg.styleName && (
                        <div>
                          <span className="text-[var(--text-4)]">选用文风：</span>
                          <span className="text-[var(--text-2)]">{lg.styleName}</span>
                        </div>
                      )}
                      {lg.worldBookInjection && lg.worldBookInjection.entryCount > 0 && (
                        <div>
                          <span className="text-[var(--text-4)]">世界书注入：</span>
                          <span className="text-[var(--text-2)]">
                            {lg.worldBookInjection.worldBookCount} 本 · {lg.worldBookInjection.entryCount} 条
                            （高 {lg.worldBookInjection.highCount} / 中 {lg.worldBookInjection.midCount}
                            {lg.worldBookInjection.lowCount > 0 ? ` / 低 ${lg.worldBookInjection.lowCount}` : ''}）
                          </span>
                        </div>
                      )}
                      {lg.settingConflicts && lg.settingConflicts.length > 0 && (
                        <div className="p-2 rounded-[8px] bg-[#F5F5F6] border border-[#ECECEF] space-y-0.5 text-[11px] text-[#55555E]">
                          {lg.settingConflicts.map((c, idx) => (
                            <div key={idx}>{c}</div>
                          ))}
                        </div>
                      )}
                      <div>
                        <span className="text-[var(--text-4)]">创作指令：</span>
                        <span>{lg.prompt}</span>
                      </div>
                      <div className="space-y-1">
                        <div className="text-[var(--text-4)]">
                          本次实际注入的角色与文本（{lg.injectedCharacters?.length || 0} 位）：
                        </div>
                        {lg.injectedCharacters && lg.injectedCharacters.length > 0 ? (
                          <div className="space-y-1.5">
                            {lg.injectedCharacters.map((ic) => (
                              <div
                                key={ic.id}
                                className="p-2 rounded-[8px] bg-[var(--surface-hover)] border border-[var(--border)]"
                              >
                                <div className="text-[11px] font-semibold text-[var(--text-1)]">
                                  {ic.roleName} · {ic.mode === 'free' ? '笼统人设' : '详细人设'}
                                </div>
                                <div className="mt-0.5 text-[11px] text-[var(--text-3)] whitespace-pre-wrap">
                                  {ic.text}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] text-[var(--text-4)]">
                            {lg.injectedContextText || '本次未注入角色设定'}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {activeModal === 'reader-theme' && (
        <div className="grid grid-cols-5 gap-2.5 py-2">
          {[
            { id: 'pure' as const, bg: '#FFFFFF', label: '纯白' },
            { id: 'soft' as const, bg: '#FAFAFA', label: '素白' },
            { id: 'warm-gray' as const, bg: '#F2F1EF', label: '浅灰' },
            { id: 'mist' as const, bg: '#E9E9EA', label: '雾灰' },
            { id: 'night' as const, bg: '#121214', label: '夜读' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                updateSettings({ readerTheme: t.id });
                showToast(`阅读默认主题已设为「${t.label}」`);
              }}
              className="flex flex-col items-center gap-1.5"
            >
              <div
                style={{ backgroundColor: t.bg }}
                className={`w-full h-[48px] rounded-[10px] border ${
                  settings.readerTheme === t.id
                    ? 'border-2 border-[var(--ink)]'
                    : 'border-[var(--border-deep)]'
                }`}
              />
              <span className="text-[12px] text-[var(--text-2)]">{t.label}</span>
            </button>
          ))}
        </div>
      )}

      {activeModal === 'cover-gallery' && (
        <div className="grid grid-cols-3 gap-3 py-2">
          {COVER_PRESETS.map((p) => (
            <div key={p.id} className="flex flex-col items-center gap-1.5">
              <BookCover
                book={{ title: p.name, author: 'Mielle 图集', coverPresetIndex: p.id }}
                width={84}
                height={112}
                radius={6}
              />
              <span className="text-[12px] text-[var(--text-3)]">{p.name}</span>
            </div>
          ))}
        </div>
      )}
    </BottomSheet>
  );
};
