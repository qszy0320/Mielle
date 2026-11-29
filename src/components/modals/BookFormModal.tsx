import React, { useEffect, useState } from 'react';
import { Image as ImageIcon, Upload, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { dbApi } from '../../db/indexedDb';
import { Book, BookCoverType, BookStatus } from '../../types/models';
import { uid } from '../../utils/format';
import { processAndSaveImage } from '../../utils/image';
import { BookCover, COVER_PRESETS } from '../ui/BookCover';
import { BottomSheet } from '../ui/CommonUI';
import { CoverPickerSheet } from './CoverPickerSheet';
import { WorldBookPickerSheet } from './WorldBookPickerSheet';

interface BookFormModalProps {
  open: boolean;
  onClose: () => void;
  editingBook?: Book | null;
  onSaved?: (book: Book) => void;
  onOpenCoverGallery?: () => void;
  onOpenWorldBooks?: () => void;
}

export const BookFormModal: React.FC<BookFormModalProps> = ({
  open,
  onClose,
  editingBook,
  onSaved,
  onOpenCoverGallery,
  onOpenWorldBooks,
}) => {
  const { saveBook, groups, worldBooks, showToast } = useApp();

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<BookStatus>('unread');
  const [tagsInput, setTagsInput] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [coverType, setCoverType] = useState<BookCoverType>('none');
  const [coverRef, setCoverRef] = useState<string | undefined>(undefined);
  const [coverImageId, setCoverImageId] = useState<string | undefined>(undefined);
  const [coverDataUrl, setCoverDataUrl] = useState<string | undefined>(undefined);
  const [coverUrl, setCoverUrl] = useState<string | undefined>(undefined);
  const [coverPresetIndex, setCoverPresetIndex] = useState(0);
  const [galleryPickerOpen, setGalleryPickerOpen] = useState(false);

  const [perspective, setPerspective] = useState('第三人称限制视角');
  const [style, setStyle] = useState('');
  const [worldview, setWorldview] = useState('');
  const [forbiddenWords, setForbiddenWords] = useState('');
  const [linkedWorldBookIds, setLinkedWorldBookIds] = useState<string[]>([]);
  const [wbPickerOpen, setWbPickerOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingBook) {
      setTitle(editingBook.title);
      setAuthor(editingBook.author);
      setDescription(editingBook.description);
      setStatus(editingBook.status);
      setTagsInput(editingBook.tags.join('，'));
      setSelectedGroupIds(editingBook.groupIds || []);
      setCoverType(
        editingBook.coverType ||
          (editingBook.coverImageId || editingBook.coverDataUrl
            ? 'local'
            : editingBook.coverUrl
            ? 'url'
            : editingBook.coverRef
            ? 'gallery'
            : 'preset')
      );
      setCoverRef(editingBook.coverRef);
      setCoverImageId(editingBook.coverImageId);
      setCoverDataUrl(editingBook.coverDataUrl);
      setCoverUrl(editingBook.coverUrl);
      setCoverPresetIndex(editingBook.coverPresetIndex ?? 0);
      setPerspective(editingBook.settings.perspective || '第三人称限制视角');
      setStyle(editingBook.settings.style || '');
      setWorldview(editingBook.settings.worldview || '');
      setForbiddenWords(editingBook.settings.forbiddenWords || '');
      setLinkedWorldBookIds(editingBook.linkedWorldBookIds || []);
    } else {
      setTitle('');
      setAuthor('');
      setDescription('');
      setStatus('unread');
      setTagsInput('');
      setSelectedGroupIds([]);
      setCoverType('none');
      setCoverRef(undefined);
      setCoverImageId(undefined);
      setCoverDataUrl(undefined);
      setCoverUrl(undefined);
      setCoverPresetIndex(Math.floor(Math.random() * COVER_PRESETS.length));
      setPerspective('第三人称限制视角');
      setStyle('');
      setWorldview('');
      setForbiddenWords('');
      setLinkedWorldBookIds([]);
    }
  }, [open, editingBook]);

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const stored = await processAndSaveImage(file, 'book-cover');
      const prevImgId = coverImageId;
      setCoverType('local');
      setCoverImageId(stored.id);
      setCoverDataUrl(undefined);
      setCoverUrl(undefined);
      setCoverRef(undefined);
      if (prevImgId && prevImgId !== editingBook?.coverImageId) {
        void dbApi.deleteImageIfUnreferenced(prevImgId);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '图片读取失败，请更换一张');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('请输入书名');
      return;
    }
    const now = Date.now();
    const tags = tagsInput
      .split(/[,，、\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const resolvedCoverType: BookCoverType =
      coverType === 'gallery' && coverRef
        ? 'gallery'
        : coverImageId || coverDataUrl
        ? 'local'
        : coverUrl
        ? 'url'
        : coverType === 'none'
        ? 'none'
        : 'preset';

    const book: Book = editingBook
      ? {
          ...editingBook,
          title: title.trim(),
          author: author.trim(),
          description: description.trim(),
          status,
          tags,
          groupIds: selectedGroupIds,
          coverType: resolvedCoverType,
          coverRef: resolvedCoverType === 'gallery' ? coverRef : undefined,
          coverImageId: resolvedCoverType === 'local' ? coverImageId : undefined,
          coverDataUrl: resolvedCoverType === 'local' ? coverDataUrl : undefined,
          coverUrl: resolvedCoverType === 'url' ? coverUrl : undefined,
          coverPresetIndex,
          linkedWorldBookIds,
          settings: {
            ...editingBook.settings,
            perspective: perspective.trim(),
            style: style.trim(),
            worldview: worldview.trim(),
            forbiddenWords: forbiddenWords.trim(),
          },
          updatedAt: now,
        }
      : {
          id: uid('book'),
          title: title.trim(),
          author: author.trim(),
          description: description.trim(),
          coverType: resolvedCoverType,
          coverRef: resolvedCoverType === 'gallery' ? coverRef : undefined,
          coverImageId: resolvedCoverType === 'local' ? coverImageId : undefined,
          coverDataUrl: resolvedCoverType === 'local' ? coverDataUrl : undefined,
          coverUrl: resolvedCoverType === 'url' ? coverUrl : undefined,
          coverPresetIndex,
          linkedWorldBookIds,
          status,
          groupIds: selectedGroupIds,
          tags,
          settings: {
            perspective: perspective.trim(),
            style: style.trim(),
            worldview: worldview.trim(),
            forbiddenWords: forbiddenWords.trim(),
            recentContextChars: 2000,
            tokenBudget: null,
          },
          rollingSummary: '',
          totalReadSeconds: 0,
          createdAt: now,
          updatedAt: now,
        };

    await saveBook(book);
    if (editingBook?.coverImageId && editingBook.coverImageId !== book.coverImageId) {
      void dbApi.deleteImageIfUnreferenced(editingBook.coverImageId);
    }
    showToast(editingBook ? '已更新书籍信息' : '已创建新书');
    onSaved?.(book);
    onClose();
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={editingBook ? '编辑书籍信息' : '新建书籍'}>
      <form onSubmit={handleSubmit} className="space-y-4 pb-2">
        <div className="flex items-start gap-4">
          <BookCover
            book={{
              title: title || '新书',
              author: author || '',
              coverType,
              coverRef,
              coverImageId,
              coverDataUrl,
              coverUrl,
              coverPresetIndex,
            }}
            width={76}
            height={100}
            radius={8}
          />
          <div className="flex-1 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <label className="pressable inline-flex items-center gap-1.5 px-3 h-[34px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)] cursor-pointer hover:bg-[var(--surface-hover)]">
                <Upload className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>上传封面</span>
                <input
                  type="file"
                  accept="image/jpeg,image/jpg,image/png,image/webp"
                  onChange={handleCoverUpload}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => setGalleryPickerOpen(true)}
                className="pressable inline-flex items-center gap-1.5 px-3 h-[34px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-hover)]"
              >
                <ImageIcon className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>封面图集</span>
              </button>
              {(coverImageId || coverDataUrl || coverUrl || (coverType === 'gallery' && coverRef)) && (
                <button
                  type="button"
                  onClick={() => {
                    setCoverType('none');
                    setCoverRef(undefined);
                    setCoverImageId(undefined);
                    setCoverDataUrl(undefined);
                    setCoverUrl(undefined);
                  }}
                  className="pressable inline-flex items-center gap-1 px-2.5 h-[34px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-3)]"
                >
                  <X className="w-3 h-3" />
                  <span>移除</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {COVER_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setCoverType('preset');
                    setCoverRef(undefined);
                    setCoverImageId(undefined);
                    setCoverDataUrl(undefined);
                    setCoverUrl(undefined);
                    setCoverPresetIndex(p.id);
                  }}
                  title={p.name}
                  style={{
                    backgroundColor: p.bg,
                    borderColor:
                      coverType === 'preset' && coverPresetIndex === p.id
                        ? 'var(--ink)'
                        : p.border,
                  }}
                  className={`w-6 h-6 rounded-[6px] border ${
                    coverType === 'preset' && coverPresetIndex === p.id ? 'border-2' : ''
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        <CoverPickerSheet
          open={galleryPickerOpen}
          selectedCoverId={coverType === 'gallery' ? coverRef : undefined}
          onSelect={(id) => {
            setCoverType('gallery');
            setCoverRef(id);
            setCoverImageId(undefined);
            setCoverDataUrl(undefined);
            setCoverUrl(undefined);
            setGalleryPickerOpen(false);
          }}
          onClose={() => setGalleryPickerOpen(false)}
          onManageGallery={() => {
            setGalleryPickerOpen(false);
            onOpenCoverGallery?.();
          }}
        />

        <div>
          <label className="block text-[13px] text-[var(--text-3)] mb-1.5">书名</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="输入小说书名"
            className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[15px] text-[var(--text-1)] focus:border-[var(--ink)]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[13px] text-[var(--text-3)] mb-1.5">作者</label>
            <input
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="留空则不署名"
              className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[15px] text-[var(--text-1)] focus:border-[var(--ink)]"
            />
          </div>
          <div>
            <label className="block text-[13px] text-[var(--text-3)] mb-1.5">阅读状态</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as BookStatus)}
              className="w-full h-[46px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
            >
              <option value="unread">待读</option>
              <option value="reading">在读</option>
              <option value="finished">已读完</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[13px] text-[var(--text-3)] mb-1.5">作品简介</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            placeholder="故事梗概、核心冲突或看点..."
            className="w-full p-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)] resize-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[13px] text-[var(--text-3)] mb-1.5">标签（逗号分隔）</label>
            <input
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="悬疑，都市，克制"
              className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
            />
          </div>
          <div>
            <label className="block text-[13px] text-[var(--text-3)] mb-1.5">叙事人称</label>
            <input
              value={perspective}
              onChange={(e) => setPerspective(e.target.value)}
              placeholder="第三人称限制视角"
              className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
            />
          </div>
        </div>

        {groups.length > 0 && (
          <div>
            <label className="block text-[13px] text-[var(--text-3)] mb-1.5">所属分组</label>
            <div className="flex flex-wrap gap-2">
              {groups.map((g) => {
                const checked = selectedGroupIds.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() =>
                      setSelectedGroupIds((prev) =>
                        checked ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                      )
                    }
                    className={`px-3 h-[32px] rounded-full text-[12px] border transition-colors ${
                      checked
                        ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)]'
                        : 'bg-[var(--surface)] text-[var(--text-2)] border-[var(--border-deep)]'
                    }`}
                  >
                    {g.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <label className="block text-[13px] text-[var(--text-3)] mb-1.5">
            文风与禁忌词（AI 创作参考）
          </label>
          <div className="grid grid-cols-1 gap-2.5">
            <input
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              placeholder="文风要求：冷峻克制、白描为主..."
              className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
            />
            <input
              value={forbiddenWords}
              onChange={(e) => setForbiddenWords(e.target.value)}
              placeholder="禁忌词（逗号分隔）：比如 突然、竟然..."
              className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
            />
            <textarea
              value={worldview}
              onChange={(e) => setWorldview(e.target.value)}
              rows={2}
              placeholder="世界观核心设定（可后续在详情页由 AI 生成补充）"
              className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)] resize-none"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label className="text-[13px] text-[var(--text-3)]">关联世界书</label>
            <button
              type="button"
              onClick={() => setWbPickerOpen(true)}
              className="h-[32px] px-3 rounded-full border border-[var(--border-deep)] bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text-1)] hover:bg-[var(--surface-hover)]"
            >
              {(() => {
                const gCount = worldBooks.filter((w) => w.isGlobal).length;
                const lCount = linkedWorldBookIds.filter((id) =>
                  worldBooks.some((w) => w.id === id && !w.isGlobal)
                ).length;
                const total = gCount + lCount;
                if (total === 0) return '未选择世界书';
                return gCount > 0 ? `已选 ${total} 本（含全局 ${gCount} 本）` : `已选 ${total} 本`;
              })()}
            </button>
          </div>
        </div>

        <button
          type="submit"
          className="w-full h-[50px] rounded-[25px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold hover:opacity-90 active:scale-[0.99] transition-all"
        >
          {editingBook ? '保存修改' : '创建书籍'}
        </button>
      </form>

      <WorldBookPickerSheet
        open={wbPickerOpen}
        onClose={() => setWbPickerOpen(false)}
        worldBooks={worldBooks}
        selectedIds={linkedWorldBookIds}
        onChange={setLinkedWorldBookIds}
        onManageWorldBooks={
          onOpenWorldBooks
            ? () => {
                setWbPickerOpen(false);
                onOpenWorldBooks();
              }
            : undefined
        }
      />
    </BottomSheet>
  );
};
