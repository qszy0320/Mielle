import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, X } from 'lucide-react';
import type {
  Book,
  Character,
  CodexCustomEntry,
  CoverItem,
  CoverType,
  LocalPreferences,
  WritingStyle,
} from '../../types/mielle';
import { saveBookSafe } from '../../db/mielleDb';
import { compressCoverImage } from '../../utils/imageCompress';
import { CoverGalleryPickerSheet } from '../covers/CoverGalleryPickerSheet';
import { BookCoverView } from '../ui/BookCoverView';
import { BottomSheet } from '../ui/BottomSheet';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/ToastProvider';

interface CreateBookViewProps {
  covers: CoverItem[];
  characters: Character[];
  styles: WritingStyle[];
  prefs: LocalPreferences;
  onUpdatePrefs: (partial: Partial<LocalPreferences>) => void;
  onManageGallery: () => void;
  onBookCreated: (book: Book, shouldAutoGenCh1: boolean) => void;
  onReload: () => Promise<void>;
}

interface FreeRuleDraft {
  id: string;
  title: string;
  content: string;
}

export function CreateBookView({
  covers,
  characters,
  styles,
  prefs,
  onUpdatePrefs,
  onManageGallery,
  onBookCreated,
  onReload,
}: CreateBookViewProps) {
  const { showToast } = useToast();

  const defaultStyle = styles.find((s) => s.isDefault) ?? null;

  const [title, setTitle] = useState('');
  const [storyContent, setStoryContent] = useState('');
  const [coverType, setCoverType] = useState<CoverType>('none');
  const [coverDataUrl, setCoverDataUrl] = useState<string | undefined>(undefined);
  const [coverUrl, setCoverUrl] = useState<string | undefined>(undefined);
  const [coverRef, setCoverRef] = useState<string | undefined>(undefined);

  const [selectedCharIds, setSelectedCharIds] = useState<string[]>(
    prefs.lastCharacterIds.filter((id) => characters.some((c) => c.id === id))
  );
  const [moreOpen, setMoreOpen] = useState(false);

  // More settings: word count, style, auto-gen switch, free rules
  const [chapterWordCountInput, setChapterWordCountInput] = useState<string>('');
  const [styleId, setStyleId] = useState<string | null>(
    prefs.lastStyleId && styles.some((s) => s.id === prefs.lastStyleId)
      ? prefs.lastStyleId
      : defaultStyle?.id ?? null
  );
  const [freeRules, setFreeRules] = useState<FreeRuleDraft[]>([
    { id: `rule-${Date.now()}`, title: '', content: '' },
  ]);

  // Sheets
  const [urlSheetOpen, setUrlSheetOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [gallerySheetOpen, setGallerySheetOpen] = useState(false);
  const [styleSheetOpen, setStyleSheetOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (styleId === null && defaultStyle && prefs.lastStyleId === null) {
      setStyleId(defaultStyle.id);
    }
  }, [defaultStyle, prefs.lastStyleId, styleId]);

  const activeStyle = styles.find((s) => s.id === styleId) ?? null;

  const handleLocalUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const compressed = await compressCoverImage(files[0], 400 * 1024);
      setCoverType('local');
      setCoverDataUrl(compressed);
      setCoverUrl(undefined);
      setCoverRef(undefined);
      showToast('封面已压缩并载入');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '封面加载失败');
    }
  };

  const handleConfirmUrl = () => {
    const clean = urlInput.trim();
    if (!/^https?:\/\//i.test(clean)) {
      showToast('请输入有效的图片链接 (http/https)');
      return;
    }
    setCoverType('url');
    setCoverUrl(clean);
    setCoverDataUrl(undefined);
    setCoverRef(undefined);
    setUrlSheetOpen(false);
  };

  const toggleCharacter = (id: string) => {
    setSelectedCharIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const addFreeRule = () => {
    if (freeRules.length >= 30) {
      showToast('自由设定最多添加 30 条');
      return;
    }
    setFreeRules((prev) => [
      ...prev,
      { id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, title: '', content: '' },
    ]);
  };

  const removeFreeRule = (id: string) => {
    setFreeRules((prev) => prev.filter((r) => r.id !== id));
  };

  const handleCreateBook = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      showToast('请先输入书名');
      return;
    }

    setSubmitting(true);
    try {
      const parsedWordCount = Number.parseInt(chapterWordCountInput.trim(), 10);
      const chapterWordCount =
        Number.isFinite(parsedWordCount) && parsedWordCount > 0 ? parsedWordCount : null;

      const customEntries: CodexCustomEntry[] = freeRules
        .filter((r) => r.title.trim() || r.content.trim())
        .map((r, idx, arr) => ({
          id: r.id,
          title: r.title.trim() || '自定义设定',
          content: r.content.trim(),
          priority: arr.length - idx,
        }));

      const now = Date.now();
      const newBook: Book = {
        id: `book-${now}-${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        storyContent: storyContent.trim(),
        coverType,
        coverDataUrl: coverType === 'local' ? coverDataUrl : undefined,
        coverUrl: coverType === 'url' ? coverUrl : undefined,
        coverRef: coverType === 'gallery' ? coverRef : undefined,
        characterIds: selectedCharIds,
        styleId,
        chapterWordCount,
        codex: {
          worldviewCore: '',
          volumeOutline: '',
          customEntries,
          contextBudget: null,
        },
        createdAt: now,
        updatedAt: now,
      };

      await saveBookSafe(newBook);
      onUpdatePrefs({
        lastBookId: newBook.id,
        lastCharacterIds: selectedCharIds,
        lastStyleId: styleId,
      });
      await onReload();

      const shouldAutoGen =
        prefs.autoGenerateChapter1 && newBook.storyContent.length > 0;
      onBookCreated(newBook, shouldAutoGen);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建书籍失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="animate-tab-enter mx-auto max-w-2xl px-4 pb-36 pt-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[20px] font-semibold tracking-tight text-[var(--text-l3)]">
          新建书籍
        </h1>
      </div>

      {/* Cover Preview + 3-way Capsule Selector */}
      <div className="mt-5 flex flex-col items-center">
        <div className="w-32">
          <BookCoverView
            book={{
              title: title || '新作品',
              coverType,
              coverDataUrl,
              coverUrl,
              coverRef,
            }}
            covers={covers}
            grayscaleCovers={prefs.grayscaleCovers}
          />
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleLocalUpload(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Three Equal Horizontal Capsules */}
        <div className="mt-4 grid w-full max-w-sm grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={`pressable h-9 rounded-full border text-[12px] font-medium whitespace-nowrap ${
              coverType === 'local'
                ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
            }`}
          >
            本地上传
          </button>
          <button
            type="button"
            onClick={() => {
              setUrlInput(coverUrl || '');
              setUrlSheetOpen(true);
            }}
            className={`pressable h-9 rounded-full border text-[12px] font-medium whitespace-nowrap ${
              coverType === 'url'
                ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
            }`}
          >
            网络链接
          </button>
          <button
            type="button"
            onClick={() => setGallerySheetOpen(true)}
            className={`pressable h-9 rounded-full border text-[12px] font-medium whitespace-nowrap ${
              coverType === 'gallery'
                ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
            }`}
          >
            封面图集
          </button>
        </div>
      </div>

      {/* Book Title & Story Content */}
      <div className="mt-6 space-y-4">
        <div>
          <label className="block text-[13px] font-medium text-[var(--text-l4)]">
            书名
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="输入作品标题"
            className="mt-1.5 h-11 w-full rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3.5 text-[15px] text-[var(--text-l3)] outline-none transition-colors focus:border-[var(--ink-black)] focus:bg-[var(--bg-canvas)]"
          />
        </div>

        <div>
          <label className="block text-[13px] font-medium text-[var(--text-l4)]">
            故事内容
          </label>
          <textarea
            rows={4}
            value={storyContent}
            onChange={(e) => setStoryContent(e.target.value)}
            placeholder="简述核心设定、开篇冲突或你想写的故事梗概…"
            className="mt-1.5 w-full resize-none rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3.5 text-[14px] leading-relaxed text-[var(--text-l3)] outline-none transition-colors focus:border-[var(--ink-black)] focus:bg-[var(--bg-canvas)]"
          />
        </div>

        {/* Character Selection */}
        <div>
          <div className="flex items-center justify-between">
            <label className="text-[13px] font-medium text-[var(--text-l4)]">
              出场角色（{selectedCharIds.length}）
            </label>
          </div>
          {characters.length === 0 ? (
            <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">
              素材库暂无角色，可在「素材」页添加人物卡。
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {characters.map((ch) => {
                const active = selectedCharIds.includes(ch.id);
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => toggleCharacter(ch.id)}
                    className={`pressable inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors duration-[180ms] ${
                      active
                        ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                        : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
                    }`}
                  >
                    <span>{ch.name}</span>
                    {active && (
                      <span className="animate-check-pop inline-block h-1.5 w-1.5 rounded-full bg-[var(--bg-canvas)]" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Collapsible 更多设置 */}
        <div className="rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)]">
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            className="pressable flex w-full items-center justify-between px-4 py-3.5 text-left"
          >
            <span className="text-[14px] font-semibold text-[var(--text-l3)]">
              更多设置
            </span>
            <ChevronDown
              className={`h-4 w-4 text-[var(--text-l4)] transition-transform duration-[180ms] ${
                moreOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <div
            style={{
              maxHeight: moreOpen ? '2400px' : '0px',
              transition: 'max-height 260ms var(--ease-out)',
            }}
            className="overflow-hidden"
          >
            <div className="space-y-5 border-t border-[var(--border-l2)] px-4 pb-5 pt-4">
              {/* 1. 每章目标字数 */}
              <div>
                <label className="block text-[13px] font-medium text-[var(--text-l4)]">
                  每章目标字数
                </label>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    min={200}
                    max={20000}
                    step={100}
                    value={chapterWordCountInput}
                    onChange={(e) => setChapterWordCountInput(e.target.value)}
                    placeholder="留空则不限制单章字数"
                    className="font-mono-tabular h-9 min-w-[170px] flex-1 rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[13px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {[2000, 3000, 4000, 5000].map((num) => {
                      const active = chapterWordCountInput === String(num);
                      return (
                        <button
                          key={num}
                          type="button"
                          onClick={() =>
                            setChapterWordCountInput(active ? '' : String(num))
                          }
                          className={`pressable font-mono-tabular h-8 rounded-full border px-2.5 text-[12px] font-medium ${
                            active
                              ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                              : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
                          }`}
                        >
                          {num} 字
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 2. 文风 */}
              <div className="flex items-center justify-between">
                <span className="text-[13px] text-[var(--text-l4)]">文风</span>
                <button
                  type="button"
                  onClick={() => setStyleSheetOpen(true)}
                  className="pressable rounded-full border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3.5 py-1.5 text-[13px] font-medium text-[var(--text-l3)] hover:bg-[var(--bg-l1-active)]"
                >
                  {activeStyle ? activeStyle.name : '未指定'}
                </button>
              </div>

              {/* 3. 创建后自动生成第一章 */}
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[13px] font-medium text-[var(--text-l3)]">
                    创建后自动生成第一章
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    故事内容非空且已配置 API 时自动进入流式创作
                  </div>
                </div>
                <Switch
                  checked={prefs.autoGenerateChapter1}
                  onChange={(v) => onUpdatePrefs({ autoGenerateChapter1: v })}
                  ariaLabel="创建后自动生成第一章"
                />
              </div>

              {/* 4. 自由设定 */}
              <div className="border-t border-[var(--border-l2)] pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-semibold text-[var(--text-l3)]">
                    自由设定
                  </span>
                  <button
                    type="button"
                    onClick={addFreeRule}
                    className="text-pressable inline-flex items-center gap-1 text-[13px] font-medium text-[var(--text-l3)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>添加一条</span>
                  </button>
                </div>
                <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                  写任何你希望 AI 遵守的内容，会随设定集一起注入
                </p>

                <div className="mt-3 space-y-2.5">
                  {freeRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="relative rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-[12px]"
                    >
                      <button
                        type="button"
                        onClick={() => removeFreeRule(rule.id)}
                        aria-label="删除设定"
                        className="pressable absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full text-[var(--text-subtle)] hover:bg-[var(--bg-l1-active)] hover:text-[var(--text-l3)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                      <input
                        type="text"
                        value={rule.title}
                        onChange={(e) =>
                          setFreeRules((prev) =>
                            prev.map((r) =>
                              r.id === rule.id ? { ...r, title: e.target.value } : r
                            )
                          )
                        }
                        placeholder="如：世界规则 / 不能出现的东西"
                        className="w-full bg-transparent pr-7 text-[13px] font-medium text-[var(--text-l3)] placeholder:text-[var(--text-subtle)] outline-none"
                      />
                      <textarea
                        rows={2}
                        value={rule.content}
                        onChange={(e) =>
                          setFreeRules((prev) =>
                            prev.map((r) =>
                              r.id === rule.id ? { ...r, content: e.target.value } : r
                            )
                          )
                        }
                        placeholder="如：这个世界没有魔法，只有机械与蒸汽"
                        className="mt-1.5 w-full resize-none bg-transparent text-[13px] leading-relaxed text-[var(--text-l4)] placeholder:text-[var(--text-subtle)] outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Create Book CTA */}
        <button
          type="button"
          disabled={submitting}
          onClick={handleCreateBook}
          className="pressable mt-2 h-12 w-full rounded-[12px] bg-[var(--ink-black)] text-[15px] font-semibold text-[var(--bg-canvas)] disabled:opacity-50"
        >
          {submitting ? '正在创建…' : '创建书籍'}
        </button>
      </div>

      {/* URL Cover Sheet */}
      <BottomSheet
        open={urlSheetOpen}
        onClose={() => setUrlSheetOpen(false)}
        title="封面网络链接"
      >
        <div className="space-y-3 p-4 pb-8">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://example.com/cover.jpg"
            className="h-11 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
          />
          <button
            type="button"
            onClick={handleConfirmUrl}
            className="pressable h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)]"
          >
            确定
          </button>
        </div>
      </BottomSheet>

      {/* Cover Gallery Picker Sheet */}
      <CoverGalleryPickerSheet
        open={gallerySheetOpen}
        onClose={() => setGallerySheetOpen(false)}
        covers={covers}
        selectedCoverId={coverRef}
        grayscaleCovers={prefs.grayscaleCovers}
        onConfirm={(id) => {
          setCoverType('gallery');
          setCoverRef(id);
          setCoverDataUrl(undefined);
          setCoverUrl(undefined);
        }}
        onManageGallery={onManageGallery}
      />

      {/* Style Picker Sheet */}
      <BottomSheet
        open={styleSheetOpen}
        onClose={() => setStyleSheetOpen(false)}
        title="选择文风"
      >
        <div className="space-y-2 p-4 pb-8">
          <button
            type="button"
            onClick={() => {
              setStyleId(null);
              setStyleSheetOpen(false);
            }}
            className={`pressable flex w-full items-center justify-between rounded-[12px] border px-4 py-3 text-left ${
              styleId === null
                ? 'border-[var(--ink-black)] bg-[var(--bg-l1)]'
                : 'border-[var(--border-l2)] bg-[var(--bg-canvas)]'
            }`}
          >
            <span className="text-[14px] font-medium text-[var(--text-l3)]">不指定</span>
            {styleId === null && (
              <span className="animate-check-pop h-2 w-2 rounded-full bg-[var(--ink-black)]" />
            )}
          </button>

          {styles.map((s) => {
            const active = styleId === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setStyleId(s.id);
                  setStyleSheetOpen(false);
                }}
                className={`pressable flex w-full items-center justify-between rounded-[12px] border px-4 py-3 text-left ${
                  active
                    ? 'border-[var(--ink-black)] bg-[var(--bg-l1)]'
                    : 'border-[var(--border-l2)] bg-[var(--bg-canvas)]'
                }`}
              >
                <div className="min-w-0 flex-1 pr-3">
                  <div className="text-[14px] font-medium text-[var(--text-l3)]">
                    {s.name}
                    {s.isDefault ? ' · 默认' : ''}
                  </div>
                  <div className="mt-0.5 truncate text-[12px] text-[var(--text-muted)]">
                    {s.description}
                  </div>
                </div>
                <span className="font-mono-tabular shrink-0 text-[12px] text-[var(--text-muted)]">
                  {s.wordCount} 字
                </span>
              </button>
            );
          })}
        </div>
      </BottomSheet>
    </div>
  );
}
