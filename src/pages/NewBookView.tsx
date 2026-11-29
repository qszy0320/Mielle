import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { CoverPickerSheet } from '../components/modals/CoverPickerSheet';
import { WorldBookPickerSheet } from '../components/modals/WorldBookPickerSheet';
import { BlobImage } from '../components/ui/BlobImage';
import { PresetCoverArtwork } from '../components/ui/BookCover';
import { BottomSheet, Card } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { dbApi } from '../db/indexedDb';
import { streamUnifiedAi } from '../services/aiClient';
import {
  Book,
  BookCoverType,
  BookLengthType,
  CustomBookSetting,
  Volume,
} from '../types/models';
import { countWords, uid } from '../utils/format';
import { normalizeImageUrl, processAndSaveImage } from '../utils/image';
import { preloadImage } from '../utils/theme';

export interface NewBookCreatedMeta {
  autoGenerateFirstChapter: boolean;
  selectedCharIds: string[];
}

interface NewBookViewProps {
  onBack: () => void;
  onOpenApiConfig: () => void;
  onOpenCoverGallery: () => void;
  onOpenWorldBooks?: () => void;
  onCreated: (book: Book, meta: NewBookCreatedMeta) => void;
}

const LENGTH_OPTIONS: { value: BookLengthType; label: string; hint: string }[] = [
  { value: 'short', label: '短篇', hint: '10 万字内' },
  { value: 'medium', label: '中篇', hint: '10–50 万字' },
  { value: 'long', label: '长篇', hint: '50 万字以上' },
];

const QUICK_WORD_COUNTS = [2000, 3000, 4000, 5000];

export const NewBookView: React.FC<NewBookViewProps> = ({
  onBack,
  onOpenApiConfig,
  onOpenCoverGallery,
  onOpenWorldBooks,
  onCreated,
}) => {
  const {
    characters,
    worldBooks,
    styles,
    covers,
    activeApiProfile,
    hasAnyAi,
    proxyPrefix,
    settings,
    updateSettings,
    saveBook,
    saveVolume,
    saveCharacter,
    addUsageRecord,
    showToast,
  } = useApp();

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 封面状态（三选一：本地上传 / 网络链接 / 封面图集）
  const [coverMode, setCoverMode] = useState<'local' | 'url' | 'gallery'>('local');
  const [coverImageId, setCoverImageId] = useState('');
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const [verifiedCoverUrl, setVerifiedCoverUrl] = useState('');
  const [selectedGalleryCoverId, setSelectedGalleryCoverId] = useState('');
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [coverError, setCoverError] = useState('');
  const [coverLoading, setCoverLoading] = useState(false);

  // 基础信息
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [description, setDescription] = useState('');
  const [storyCore, setStoryCore] = useState('');
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);

  // 更多设置（默认折叠）
  const [moreOpen, setMoreOpen] = useState(false);
  const [tagsInput, setTagsInput] = useState('');
  const [lengthType, setLengthType] = useState<BookLengthType>('medium');
  const [chapterWordCountInput, setChapterWordCountInput] = useState<string>('');
  const defaultStyleId = useMemo(
    () => styles.find((s) => s.isDefault)?.id || '',
    [styles]
  );
  const [selectedStyleId, setSelectedStyleId] = useState<string>(() => defaultStyleId);
  const [stylePickerOpen, setStylePickerOpen] = useState(false);
  const [linkedWorldBookIds, setLinkedWorldBookIds] = useState<string[]>([]);
  const [worldBookPickerOpen, setWorldBookPickerOpen] = useState(false);

  // 自由设定（默认给 1 条空白条目，最多 30 条）
  const [freeSettings, setFreeSettings] = useState<CustomBookSetting[]>(() => [
    { id: uid('cset'), title: '', content: '', priority: 30 },
  ]);

  // 创建后自动生成第一章（默认开启）
  const [autoGenerateFirstChapter, setAutoGenerateFirstChapter] = useState(true);

  // AI 生成状态
  const [titleModalOpen, setTitleModalOpen] = useState(false);
  const [titleCandidates, setTitleCandidates] = useState<string[]>([]);
  const [titleGenerating, setTitleGenerating] = useState(false);
  const [introGenerating, setIntroGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const selectedGalleryCover = useMemo(
    () => covers.find((c) => c.id === selectedGalleryCoverId),
    [covers, selectedGalleryCoverId]
  );

  const selectedStyle = useMemo(
    () => styles.find((s) => s.id === selectedStyleId) || null,
    [styles, selectedStyleId]
  );

  const globalWorldBookCount = useMemo(
    () => worldBooks.filter((w) => w.isGlobal).length,
    [worldBooks]
  );
  const linkedNonGlobalWbCount = useMemo(
    () =>
      linkedWorldBookIds.filter((id) => worldBooks.some((w) => w.id === id && !w.isGlobal)).length,
    [linkedWorldBookIds, worldBooks]
  );
  const totalWbCount = globalWorldBookCount + linkedNonGlobalWbCount;

  const previewCoverImageId =
    coverMode === 'local'
      ? coverImageId
      : coverMode === 'gallery' && selectedGalleryCover?.sourceType !== 'preset'
      ? selectedGalleryCover?.imageId || ''
      : '';

  const previewCoverSrc =
    coverMode === 'url'
      ? verifiedCoverUrl
      : coverMode === 'gallery' && selectedGalleryCover && selectedGalleryCover.sourceType !== 'preset'
      ? selectedGalleryCover.dataUrl || selectedGalleryCover.url || ''
      : '';

  const trimmedStory = storyCore.trim();
  const canSubmit = trimmedStory.length > 0 && !submitting;

  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCoverError('');
    setCoverLoading(true);
    try {
      const stored = await processAndSaveImage(file, 'book-cover');
      const prevId = coverImageId;
      setCoverImageId(stored.id);
      setVerifiedCoverUrl('');
      setCoverUrlInput('');
      setSelectedGalleryCoverId('');
      if (prevId) void dbApi.deleteImageIfUnreferenced(prevId);
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : '图片读取失败，请更换一张');
    } finally {
      setCoverLoading(false);
    }
  };

  const handleLoadCoverUrl = async () => {
    const normalized = normalizeImageUrl(coverUrlInput);
    if (!normalized) {
      setCoverError('请输入图片链接');
      return;
    }
    setCoverError('');
    setCoverLoading(true);
    try {
      await preloadImage(normalized, 10000);
      setVerifiedCoverUrl(normalized);
      setCoverUrlInput(normalized);
      if (coverImageId) {
        const old = coverImageId;
        setCoverImageId('');
        void dbApi.deleteImageIfUnreferenced(old);
      }
      setSelectedGalleryCoverId('');
    } catch {
      setVerifiedCoverUrl('');
      setCoverError('图片无法加载，可能是链接失效、防盗链或跨域限制');
    } finally {
      setCoverLoading(false);
    }
  };

  const handleClearCover = () => {
    if (coverImageId) {
      const old = coverImageId;
      setCoverImageId('');
      void dbApi.deleteImageIfUnreferenced(old);
    }
    setVerifiedCoverUrl('');
    setCoverUrlInput('');
    setSelectedGalleryCoverId('');
    setCoverError('');
  };

  const toggleCharacter = (id: string) => {
    setSelectedCharIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const addFreeSetting = () => {
    if (freeSettings.length >= 30) {
      showToast('自由设定最多添加 30 条');
      return;
    }
    setFreeSettings((prev) => [
      ...prev,
      { id: uid('cset'), title: '', content: '', priority: 30 - prev.length },
    ]);
  };

  const updateFreeSetting = (id: string, patch: Partial<CustomBookSetting>) => {
    setFreeSettings((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const removeFreeSetting = (id: string) => {
    setFreeSettings((prev) => prev.filter((item) => item.id !== id));
  };

  const generateTitleCandidates = async () => {
    if (!trimmedStory) {
      showToast('请先填写故事内容，再生成书名');
      return;
    }
    if (!hasAnyAi) {
      showToast('请先配置 API 接口');
      onOpenApiConfig();
      return;
    }
    setTitleModalOpen(true);
    setTitleGenerating(true);
    try {
      const prompt = [
        '请根据以下小说故事梗概，构思 5 个风格各异、富有画面感与吸引力的中文小说书名。',
        '要求：每行输出一个书名，不要带序号、书名号或任何多余解释。',
        `【故事内容】\n${trimmedStory}`,
        description.trim() ? `【补充简介】\n${description.trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const res = await streamUnifiedAi({
        activeApiProfile: activeApiProfile || null,
        proxyPrefix,
        messages: [
          { role: 'system', content: '你是一名资深小说编辑，擅长拟定简洁有张力的中文书名。' },
          { role: 'user', content: prompt },
        ],
        usageMeta: {
          actionType: 'AI 生成书名',
          onUsageSaved: (rec) => addUsageRecord(rec),
        },
        callbacks: { onToken: () => {} },
      });

      const list = res
        .split(/\r?\n/)
        .map((line) =>
          line
            .replace(/^[\d.\s、\-*•]+/, '')
            .replace(/[《》「」""'']/g, '')
            .trim()
        )
        .filter(Boolean)
        .slice(0, 5);

      if (list.length === 0) {
        showToast('未能解析出候选书名，请重试');
      } else {
        setTitleCandidates(list);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '书名生成失败');
    } finally {
      setTitleGenerating(false);
    }
  };

  const handleGenerateIntro = async () => {
    if (!trimmedStory) {
      showToast('请先填写故事内容，再生成简介');
      return;
    }
    if (!hasAnyAi) {
      showToast('请先配置 API 接口');
      onOpenApiConfig();
      return;
    }
    setIntroGenerating(true);
    try {
      const prompt = [
        '请根据以下故事内容，撰写一段 100–150 字的小说作品简介。',
        '要求：语言精炼有代入感，交代主角、核心冲突与悬念，不要剧透结局，直接输出简介正文。',
        title.trim() ? `【书名】${title.trim()}` : '',
        `【故事内容】\n${trimmedStory}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const res = await streamUnifiedAi({
        activeApiProfile: activeApiProfile || null,
        proxyPrefix,
        messages: [
          { role: 'system', content: '你是一名擅长提炼小说卖点的文学编辑。' },
          { role: 'user', content: prompt },
        ],
        usageMeta: {
          actionType: 'AI 生成简介',
          onUsageSaved: (rec) => addUsageRecord(rec),
        },
        callbacks: { onToken: () => {} },
      });
      if (res.trim()) {
        setDescription(res.trim());
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '简介生成失败');
    } finally {
      setIntroGenerating(false);
    }
  };

  const resolveAutoTitle = async (): Promise<string> => {
    if (title.trim()) return title.trim();
    if (!hasAnyAi) return '未命名作品';
    try {
      const res = await streamUnifiedAi({
        activeApiProfile: activeApiProfile
          ? { ...activeApiProfile, maxRetries: 0, timeoutMs: 12000 }
          : null,
        proxyPrefix,
        messages: [
          { role: 'system', content: '你是一名小说编辑。请只输出一个中文书名，不要带书名号或标点。' },
          { role: 'user', content: `根据故事生成 1 个贴切书名：\n${trimmedStory.slice(0, 600)}` },
        ],
        maxTokens: 32,
        usageMeta: {
          actionType: '自动生成书名',
          onUsageSaved: (rec) => addUsageRecord(rec),
        },
        callbacks: { onToken: () => {} },
      });
      const cleaned = res.split(/\r?\n/)[0]?.replace(/[《》「」""'']/g, '').trim();
      return cleaned || '未命名作品';
    } catch {
      return '未命名作品';
    }
  };

  const handleSubmit = async () => {
    if (!trimmedStory || submitting) return;
    setSubmitting(true);
    try {
      const now = Date.now();
      const finalTitle = await resolveAutoTitle();
      const tags = tagsInput
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      let coverType: BookCoverType = 'none';
      if (coverMode === 'gallery' && selectedGalleryCoverId) {
        coverType = 'gallery';
      } else if (coverMode === 'local' && coverImageId) {
        coverType = 'local';
      } else if (coverMode === 'url' && verifiedCoverUrl) {
        coverType = 'url';
      }

      const parsedWordCount = parseInt(chapterWordCountInput.trim(), 10);
      const chapterWordCount =
        Number.isFinite(parsedWordCount) && parsedWordCount > 0 ? parsedWordCount : null;

      const cleanCustomSettings: CustomBookSetting[] = freeSettings
        .filter((item) => item.title.trim() || item.content.trim())
        .map((item, idx) => ({
          id: item.id,
          title: item.title.trim() || `自定义设定 ${idx + 1}`,
          content: item.content.trim(),
          priority: 30 - idx,
        }));

      const newBook: Book = {
        id: uid('book'),
        title: finalTitle,
        author: author.trim(),
        description: description.trim(),
        coverType,
        coverRef: coverType === 'gallery' ? selectedGalleryCoverId : undefined,
        coverImageId: coverType === 'local' ? coverImageId : undefined,
        coverUrl: coverType === 'url' ? verifiedCoverUrl : undefined,
        coverPresetIndex: Math.floor(Math.random() * 6),
        storyCore: trimmedStory,
        lengthType,
        chapterWordCount,
        styleId: selectedStyleId || undefined,
        linkedWorldBookIds,
        customSettings: cleanCustomSettings,
        volumeOutline: '',
        status: 'unread',
        groupIds: [],
        tags,
        settings: {
          worldview: trimmedStory,
          style: selectedStyle?.name || '',
          forbiddenWords: '',
          perspective: '第三人称',
          recentContextChars: 2400,
          tokenBudget: null,
          targetChapterWords: chapterWordCount ?? 2500,
        },
        rollingSummary: '',
        totalReadSeconds: 0,
        createdAt: now,
        updatedAt: now,
      };

      const initialVolume: Volume = {
        id: uid('vol'),
        bookId: newBook.id,
        title: '第一卷',
        order: 1,
        createdAt: now,
      };

      await saveBook(newBook);
      await saveVolume(initialVolume);

      // 关联选中的全局角色
      if (selectedCharIds.length > 0) {
        await Promise.all(
          characters
            .filter((ch) => selectedCharIds.includes(ch.id))
            .map((ch) =>
              saveCharacter({
                ...ch,
                linkedBookIds: ch.linkedBookIds.includes(newBook.id)
                  ? ch.linkedBookIds
                  : [...ch.linkedBookIds, newBook.id],
                updatedAt: now,
              })
            )
        );
      }

      showToast(`已创建《${newBook.title}》`);
      onCreated(newBook, {
        autoGenerateFirstChapter,
        selectedCharIds,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCount = useMemo(() => selectedCharIds.length, [selectedCharIds]);
  const parsedQuickCount = parseInt(chapterWordCountInput.trim(), 10);

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-[var(--bg)] animate-subpage-enter">
      <SubPageTopBar
        title="新建书籍"
        onBack={onBack}
        scrolled={scrolled}
        rightAction="custom"
        rightNode={
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className="px-3 py-1.5 rounded-full text-[14px] font-semibold text-[var(--text-1)] hover:bg-[var(--surface-2)] disabled:opacity-35 pressable whitespace-nowrap"
          >
            {submitting ? '创建中' : '创建'}
          </button>
        }
      />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
      >
        <div className="max-w-[720px] mx-auto w-full px-4 pt-4 pb-[calc(104px+env(safe-area-inset-bottom))] space-y-4">
          {/* 1. 封面（三选一：本地上传 / 网络链接 / 封面图集） */}
          <Card>
            <div className="flex items-center justify-between mb-3">
              <span className="text-[14px] font-semibold text-[var(--text-1)]">封面</span>
              <span className="text-[12px] text-[var(--text-4)]">可选 · 3:4 比例</span>
            </div>

            <div className="flex items-start gap-4">
              <div className="w-[108px] h-[144px] sm:w-[120px] sm:h-[160px] shrink-0 rounded-[10px] border border-dashed border-[var(--border-deep)] bg-[var(--surface-2)] overflow-hidden flex flex-col items-center justify-center relative">
                {coverLoading ? (
                  <Loader2 className="w-6 h-6 animate-spin text-[var(--text-3)]" />
                ) : coverMode === 'gallery' &&
                  selectedGalleryCover?.sourceType === 'preset' ? (
                  <PresetCoverArtwork
                    presetIndex={selectedGalleryCover.presetIndex ?? 0}
                    className="w-full h-full"
                  />
                ) : previewCoverImageId || previewCoverSrc ? (
                  <BlobImage
                    imageId={previewCoverImageId || undefined}
                    srcFallback={previewCoverSrc || undefined}
                    variant="thumb"
                    alt="书籍封面预览"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-[var(--text-4)] px-2 text-center">
                    <ImagePlus className="w-6 h-6 stroke-[1.5]" />
                    <span className="text-[11px]">留空使用默认</span>
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-3">
                {/* 三枚横向等分胶囊 */}
                <div className="grid grid-cols-3 p-1 rounded-[10px] bg-[var(--surface-2)] gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCoverMode('local');
                      setCoverError('');
                    }}
                    className={`h-[30px] rounded-[7px] text-[12px] transition-colors whitespace-nowrap pressable ${
                      coverMode === 'local'
                        ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                        : 'text-[var(--text-3)]'
                    }`}
                  >
                    本地上传
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCoverMode('url');
                      setCoverError('');
                    }}
                    className={`h-[30px] rounded-[7px] text-[12px] transition-colors whitespace-nowrap pressable ${
                      coverMode === 'url'
                        ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                        : 'text-[var(--text-3)]'
                    }`}
                  >
                    网络链接
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCoverMode('gallery');
                      setCoverError('');
                      setCoverPickerOpen(true);
                    }}
                    className={`h-[30px] rounded-[7px] text-[12px] transition-colors whitespace-nowrap pressable ${
                      coverMode === 'gallery'
                        ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                        : 'text-[var(--text-3)]'
                    }`}
                  >
                    封面图集
                  </button>
                </div>

                {coverMode === 'local' ? (
                  <div className="space-y-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/jpg,image/png,image/webp,image/heic,image/heif"
                      className="hidden"
                      onChange={handleLocalFileChange}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-[34px] px-3.5 rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-hover)] pressable"
                      >
                        {coverImageId ? '更换封面' : '选择图片'}
                      </button>
                      {coverImageId && (
                        <button
                          type="button"
                          onClick={handleClearCover}
                          className="h-[34px] px-3 rounded-full border border-[var(--border)] text-[12px] text-[var(--text-3)] hover:bg-[var(--surface-2)] flex items-center gap-1 pressable"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          移除
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--text-4)] leading-relaxed">
                      支持 jpg/png/webp/heic，≤20MB，自动裁剪压缩至 720×960。
                    </p>
                  </div>
                ) : coverMode === 'url' ? (
                  <div className="space-y-2">
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={coverUrlInput}
                        onChange={(e) => setCoverUrlInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleLoadCoverUrl()}
                        placeholder="输入图片 URL（自动补全 https://）"
                        className="flex-1 min-w-0 h-[36px] px-3 rounded-[10px] bg-[var(--surface-2)] text-[12px] text-[var(--text-1)] placeholder:text-[var(--text-4)]"
                      />
                      <button
                        type="button"
                        onClick={handleLoadCoverUrl}
                        disabled={coverLoading}
                        className="h-[36px] px-3 rounded-[10px] bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-medium shrink-0 flex items-center gap-1 pressable"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        加载
                      </button>
                    </div>
                    {verifiedCoverUrl && (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[var(--text-3)]">图片已就绪</span>
                        <button
                          type="button"
                          onClick={handleClearCover}
                          className="text-[11px] text-[var(--text-3)] underline"
                        >
                          移除
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCoverPickerOpen(true)}
                        className="h-[34px] px-3.5 rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-hover)] pressable"
                      >
                        {selectedGalleryCover ? '重新选择' : '从图集选择'}
                      </button>
                      {selectedGalleryCover && (
                        <button
                          type="button"
                          onClick={handleClearCover}
                          className="h-[34px] px-3 rounded-full border border-[var(--border)] text-[12px] text-[var(--text-3)] hover:bg-[var(--surface-2)] flex items-center gap-1 pressable"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          移除
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--text-4)] leading-relaxed">
                      {selectedGalleryCover
                        ? `已选择图集封面「${selectedGalleryCover.name}」`
                        : '从本地预置与个人收藏图集中挑选封面，不重复占用存储空间。'}
                    </p>
                  </div>
                )}

                {coverError && (
                  <p className="text-[12px] text-[var(--text-2)] bg-[var(--surface-2)] px-2.5 py-1.5 rounded-[8px]">
                    {coverError}
                  </p>
                )}
              </div>
            </div>
          </Card>

          {/* 2. 书名 & 3. 作者 */}
          <Card className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-[14px] font-semibold text-[var(--text-1)]">书名</label>
                <button
                  type="button"
                  onClick={generateTitleCandidates}
                  disabled={titleGenerating}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text-2)] hover:opacity-80 disabled:opacity-50 pressable"
                >
                  {titleGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>AI 生成</span>
                </button>
              </div>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="给这本书起个名字"
                className="w-full h-[42px] px-3.5 rounded-[12px] bg-[var(--surface-2)] text-[15px] text-[var(--text-1)] placeholder:text-[var(--text-4)]"
              />
              <p className="mt-1.5 text-[11px] text-[var(--text-4)]">
                留空创建时将根据故事内容自动拟定书名（未配置 API 则为「未命名作品」）。
              </p>
            </div>

            <div className="pt-3 border-t border-[var(--divider)]">
              <label className="block text-[14px] font-semibold text-[var(--text-1)] mb-2">
                作者
              </label>
              <input
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="留空则不署名"
                className="w-full h-[42px] px-3.5 rounded-[12px] bg-[var(--surface-2)] text-[14px] text-[var(--text-1)] placeholder:text-[var(--text-4)]"
              />
            </div>
          </Card>

          {/* 4. 简介 */}
          <Card>
            <div className="flex items-center justify-between mb-2">
              <div>
                <label className="text-[14px] font-semibold text-[var(--text-1)]">简介</label>
                <span className="ml-2 text-[12px] text-[var(--text-4)]">可选</span>
              </div>
              <button
                type="button"
                onClick={handleGenerateIntro}
                disabled={introGenerating}
                className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text-2)] hover:opacity-80 disabled:opacity-50 pressable"
              >
                {introGenerating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : description.trim() ? (
                  <RefreshCw className="w-3.5 h-3.5" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{description.trim() ? '重新生成' : 'AI 生成'}</span>
              </button>
            </div>
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简述故事看点或简介，留空则在详情页显示「暂无简介」"
              className="w-full p-3.5 rounded-[12px] bg-[var(--surface-2)] text-[14px] text-[var(--text-1)] placeholder:text-[var(--text-4)] resize-none leading-relaxed"
            />
          </Card>

          {/* 5. 故事内容（必填） */}
          <Card>
            <div className="flex items-center justify-between mb-2">
              <label className="text-[14px] font-semibold text-[var(--text-1)]">
                故事内容 <span className="text-[var(--text-3)]">*</span>
              </label>
              <span className="text-[12px] text-[var(--text-4)] tabular-nums">
                {storyCore.length} 字
              </span>
            </div>
            <textarea
              rows={6}
              value={storyCore}
              onChange={(e) => setStoryCore(e.target.value)}
              placeholder="故事讲的是什么？可以写清核心设定、主角目标、主要矛盾或大致走向……"
              className="w-full p-3.5 rounded-[12px] bg-[var(--surface-2)] text-[14px] text-[var(--text-1)] placeholder:text-[var(--text-4)] resize-y leading-relaxed"
            />
            {trimmedStory.length > 0 && trimmedStory.length < 20 && (
              <p className="mt-2 text-[12px] text-[var(--text-2)] bg-[var(--surface-2)] px-3 py-1.5 rounded-[8px]">
                内容偏短，生成结果可能不够准确
              </p>
            )}
            {trimmedStory.length === 0 && (
              <p className="mt-2 text-[12px] text-[var(--text-3)]">请先填写故事内容</p>
            )}
          </Card>

          {/* 6. 参与角色（多选） */}
          <Card>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-[var(--text-3)] stroke-[1.5]" />
                <span className="text-[14px] font-semibold text-[var(--text-1)]">参与角色</span>
              </div>
              <span className="text-[12px] text-[var(--text-3)] tabular-nums">
                {selectedCount > 0 ? `已选 ${selectedCount} 位` : '可选 · 从角色库选择'}
              </span>
            </div>

            {characters.length === 0 ? (
              <p className="text-[12px] text-[var(--text-4)] py-2">
                全局角色库暂无角色，创建书籍后可在书籍详情或角色管理中随时添加。
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                {characters.map((ch) => {
                  const selected = selectedCharIds.includes(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => toggleCharacter(ch.id)}
                      className={`flex items-center gap-2.5 p-2.5 rounded-[12px] border text-left transition-colors pressable ${
                        selected
                          ? 'border-[var(--ink)] bg-[var(--surface-2)]'
                          : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <div className="w-[36px] h-[36px] rounded-full bg-[var(--surface-2)] border border-[var(--border)] overflow-hidden shrink-0 flex items-center justify-center text-[13px] font-semibold text-[var(--text-2)]">
                        {ch.avatarImageId || ch.avatar ? (
                          <BlobImage
                            imageId={ch.avatarImageId}
                            srcFallback={ch.avatar}
                            variant="thumb"
                            alt={ch.roleName}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          ch.roleName.slice(0, 1)
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-semibold text-[var(--text-1)] truncate">
                            {ch.roleName}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-[6px] bg-[var(--surface-2)] text-[10px] text-[var(--text-3)] shrink-0">
                            {ch.position}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-3)] truncate">
                          {ch.identity || ch.realName || '全局角色'}
                        </div>
                      </div>
                      <div
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
                          selected
                            ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--on-ink)]'
                            : 'border-[var(--border-deep)]'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3 stroke-[2.2] animate-check-pop" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* 7. 更多设置（默认折叠） */}
          <Card>
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              className="w-full flex items-center justify-between text-left"
            >
              <span className="text-[14px] font-semibold text-[var(--text-1)]">更多设置</span>
              <span className="flex items-center gap-1 text-[12px] text-[var(--text-3)]">
                <span>{moreOpen ? '收起' : '字数 / 文风 / 世界书 / 自由设定'}</span>
                {moreOpen ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </span>
            </button>

            {moreOpen && (
              <div className="mt-4 pt-4 border-t border-[var(--divider)] space-y-5">
                {/* 标签 */}
                <div>
                  <label className="block text-[13px] font-medium text-[var(--text-2)] mb-1.5">
                    标签
                  </label>
                  <input
                    type="text"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="如：悬疑 群像 都市（逗号或空格分隔）"
                    className="w-full h-[40px] px-3 rounded-[10px] bg-[var(--surface-2)] text-[13px] text-[var(--text-1)] placeholder:text-[var(--text-4)]"
                  />
                </div>

                {/* 预计篇幅 */}
                <div>
                  <label className="block text-[13px] font-medium text-[var(--text-2)] mb-2">
                    预计篇幅
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {LENGTH_OPTIONS.map((opt) => {
                      const active = lengthType === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setLengthType(opt.value)}
                          className={`py-2.5 px-2 rounded-[12px] border text-center transition-colors pressable ${
                            active
                              ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--on-ink)]'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-2)]'
                          }`}
                        >
                          <div className="text-[13px] font-semibold">{opt.label}</div>
                          <div
                            className={`text-[11px] mt-0.5 ${
                              active ? 'opacity-80' : 'text-[var(--text-4)]'
                            }`}
                          >
                            {opt.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 每章目标字数 */}
                <div>
                  <label className="block text-[13px] font-medium text-[var(--text-2)] mb-1.5">
                    每章目标字数
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      min={200}
                      max={20000}
                      value={chapterWordCountInput}
                      onChange={(e) => setChapterWordCountInput(e.target.value)}
                      placeholder="留空则不限制单章字数"
                      className="flex-1 min-w-[160px] h-[38px] px-3 rounded-[10px] bg-[var(--surface-2)] text-[13px] text-[var(--text-1)] placeholder:text-[var(--text-4)] tabular-nums"
                    />
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {QUICK_WORD_COUNTS.map((wc) => {
                        const active = parsedQuickCount === wc;
                        return (
                          <button
                            key={wc}
                            type="button"
                            onClick={() =>
                              setChapterWordCountInput(active ? '' : String(wc))
                            }
                            className={`h-[30px] px-2.5 rounded-full text-[12px] border tabular-nums pressable ${
                              active
                                ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] font-medium'
                                : 'bg-[var(--surface)] text-[var(--text-3)] border-[var(--border-deep)]'
                            }`}
                          >
                            {wc} 字
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 文风选择器 */}
                <div className="flex items-center justify-between py-1">
                  <span className="text-[13px] text-[var(--text-3)]">文风</span>
                  <button
                    type="button"
                    onClick={() => setStylePickerOpen(true)}
                    className="h-[32px] px-3.5 rounded-full border border-[var(--border-deep)] bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text-1)] hover:bg-[var(--surface-hover)] pressable"
                  >
                    {selectedStyle ? selectedStyle.name : '未指定'}
                  </button>
                </div>

                {/* 关联世界书 */}
                <div className="flex items-center justify-between py-1">
                  <span className="text-[13px] text-[var(--text-3)]">世界书</span>
                  <button
                    type="button"
                    onClick={() => setWorldBookPickerOpen(true)}
                    className="h-[32px] px-3.5 rounded-full border border-[var(--border-deep)] bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text-1)] hover:bg-[var(--surface-hover)] pressable"
                  >
                    {totalWbCount > 0
                      ? globalWorldBookCount > 0
                        ? `已选 ${totalWbCount} 本（含全局 ${globalWorldBookCount} 本）`
                        : `已选 ${totalWbCount} 本`
                      : '未选择'}
                  </button>
                </div>

                {/* 创建后自动生成第一章 */}
                <div className="flex items-center justify-between gap-3 pt-1">
                  <div>
                    <div className="text-[13px] font-medium text-[var(--text-1)]">
                      创建后自动生成第一章
                    </div>
                    <div className="text-[11px] text-[var(--text-3)] mt-0.5">
                      创建书籍后直接进入生成页，流式写出第一章并打开阅读
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoGenerateFirstChapter}
                    onClick={() => setAutoGenerateFirstChapter((v) => !v)}
                    className={`w-[46px] h-[26px] rounded-full p-0.5 transition-colors shrink-0 ${
                      autoGenerateFirstChapter ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                    }`}
                  >
                    <div
                      className={`w-[22px] h-[22px] rounded-full bg-[var(--surface)] transition-transform duration-300 ${
                        autoGenerateFirstChapter ? 'translate-x-[20px]' : 'translate-x-0'
                      }`}
                      style={{ transitionTimingFunction: 'var(--ease-spring)' }}
                    />
                  </button>
                </div>

                {/* 自由设定（位于更多设置最底部） */}
                <div className="pt-4 border-t border-[var(--divider)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--text-1)]">自由设定</span>
                    <button
                      type="button"
                      onClick={addFreeSetting}
                      className="text-[12px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)] inline-flex items-center gap-1 text-btn"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>添加一条</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--text-3)]">
                    写任何你希望 AI 遵守的内容，会随设定集一起注入
                  </p>

                  <div className="space-y-2.5">
                    {freeSettings.map((item, idx) => (
                      <div
                        key={item.id}
                        className="relative bg-[#F5F5F6] border border-[#ECECEF] rounded-[10px] p-3 space-y-2"
                      >
                        <button
                          type="button"
                          aria-label="删除条目"
                          onClick={() => removeFreeSetting(item.id)}
                          className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full flex items-center justify-center text-[var(--text-3)] hover:text-[var(--text-1)] hover:bg-[var(--surface)] pressable"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="text"
                          value={item.title}
                          onChange={(e) => updateFreeSetting(item.id, { title: e.target.value })}
                          placeholder={idx % 2 === 0 ? '如：世界规则' : '如：不能出现的东西'}
                          className="w-full pr-7 bg-transparent text-[13px] font-semibold text-[var(--text-1)] placeholder:text-[var(--text-4)] border-b border-[var(--border)] pb-1.5"
                        />
                        <textarea
                          rows={2}
                          value={item.content}
                          onChange={(e) => updateFreeSetting(item.id, { content: e.target.value })}
                          placeholder="如：这个世界没有魔法，只有机械与蒸汽"
                          className="w-full bg-transparent text-[12px] text-[var(--text-2)] placeholder:text-[var(--text-4)] resize-y leading-relaxed"
                        />
                      </div>
                    ))}
                    {freeSettings.length === 0 && (
                      <div className="py-3 text-center text-[12px] text-[var(--text-4)]">
                        暂无自由设定，可点击右上角「+ 添加一条」
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>
      </main>

      {/* 底部固定主操作栏 */}
      <footer className="flex-none border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-[8px] px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] z-40">
        <div className="max-w-[720px] mx-auto w-full">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleSubmit}
            className="w-full h-[50px] rounded-[25px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-40 pressable"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {submitting
                ? title.trim()
                  ? '正在创建书籍…'
                  : '正在拟定书名并创建…'
                : trimmedStory
                ? '创建书籍'
                : '请先填写故事内容'}
            </span>
          </button>
        </div>
      </footer>

      {/* 封面图集选择器 */}
      <CoverPickerSheet
        open={coverPickerOpen}
        selectedCoverId={selectedGalleryCoverId}
        onSelect={(coverId) => {
          setCoverMode('gallery');
          setSelectedGalleryCoverId(coverId);
          if (coverImageId) {
            const old = coverImageId;
            setCoverImageId('');
            void dbApi.deleteImageIfUnreferenced(old);
          }
          setVerifiedCoverUrl('');
        }}
        onClose={() => setCoverPickerOpen(false)}
        onManageGallery={onOpenCoverGallery}
      />

      <WorldBookPickerSheet
        open={worldBookPickerOpen}
        onClose={() => setWorldBookPickerOpen(false)}
        worldBooks={worldBooks}
        selectedIds={linkedWorldBookIds}
        onChange={setLinkedWorldBookIds}
        onManageWorldBooks={onOpenWorldBooks}
      />

      {/* 文风选择面板 */}
      <BottomSheet
        open={stylePickerOpen}
        onClose={() => setStylePickerOpen(false)}
        title="选择文风"
      >
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setSelectedStyleId('');
              setStylePickerOpen(false);
            }}
            className={`w-full px-3.5 py-3 rounded-[12px] border flex items-center justify-between pressable ${
              !selectedStyleId
                ? 'border-[var(--ink)] bg-[var(--surface-2)] font-semibold text-[var(--text-1)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-2)]'
            }`}
          >
            <span className="text-[14px]">不指定</span>
            {!selectedStyleId && <Check className="w-4 h-4 text-[var(--ink)]" />}
          </button>

          {styles.map((st) => {
            const active = selectedStyleId === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setSelectedStyleId(st.id);
                  setStylePickerOpen(false);
                }}
                className={`w-full px-3.5 py-3 rounded-[12px] border flex items-center justify-between pressable ${
                  active
                    ? 'border-[var(--ink)] bg-[var(--surface-2)]'
                    : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <div className="text-left min-w-0">
                  <div className="text-[14px] font-medium text-[var(--text-1)] truncate">
                    {st.name}
                    {st.isDefault && (
                      <span className="ml-2 text-[11px] text-[var(--text-3)] font-normal">
                        默认
                      </span>
                    )}
                  </div>
                </div>
                <span className="text-[12px] text-[var(--text-3)] tabular-nums shrink-0 ml-2">
                  {countWords(st.content || '')} 字
                </span>
              </button>
            );
          })}

          {styles.length === 0 && (
            <p className="py-4 text-center text-[12px] text-[var(--text-3)]">
              文风库暂无条目，可在「我的 → 文风库」中添加
            </p>
          )}
        </div>
      </BottomSheet>

      {/* AI 候选书名抽屉 */}
      <BottomSheet
        open={titleModalOpen}
        onClose={() => setTitleModalOpen(false)}
        title="AI 推荐书名"
      >
        {titleGenerating ? (
          <div className="py-10 flex flex-col items-center justify-center gap-3 text-[var(--text-3)]">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-[13px]">正在根据故事内容构思书名…</span>
          </div>
        ) : (
          <div className="space-y-2.5">
            {titleCandidates.map((cand, idx) => (
              <div
                key={`${cand}-${idx}`}
                className="flex items-center justify-between gap-3 p-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)]"
              >
                <span className="text-[15px] font-semibold text-[var(--text-1)] truncate">
                  {cand}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTitle(cand);
                    setTitleModalOpen(false);
                  }}
                  className="px-3.5 h-[32px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-medium shrink-0 pressable"
                >
                  采用
                </button>
              </div>
            ))}

            {titleCandidates.length === 0 && (
              <p className="text-[13px] text-[var(--text-3)] text-center py-6">
                暂无候选书名，请点击下方「换一批」重试
              </p>
            )}

            <div className="pt-2 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={generateTitleCandidates}
                className="h-[42px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-2)] flex items-center justify-center gap-1.5 pressable"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                换一批
              </button>
              <button
                type="button"
                onClick={() => setTitleModalOpen(false)}
                className="h-[42px] rounded-full bg-[var(--surface-2)] text-[13px] font-medium text-[var(--text-2)] pressable"
              >
                关闭
              </button>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  );
};
