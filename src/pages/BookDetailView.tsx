import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Feather,
  FolderPlus,
  GripVertical,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Square,
  Unlink,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AiGenerateDrawer } from '../components/modals/AiGenerateDrawer';
import { ContinueGenerateSheet } from '../components/modals/ContinueGenerateSheet';
import { WorldBookPickerSheet } from '../components/modals/WorldBookPickerSheet';
import { AiErrorCard } from '../components/ui/AiErrorCard';
import { BookCover } from '../components/ui/BookCover';
import { BottomSheet, ConfirmDialog } from '../components/ui/CommonUI';
import { SubPageTopBar, ThreeDotsIcon } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { createDefaultDetailFields, dbApi } from '../db/indexedDb';
import { ApiRequestError, streamChatCompletion } from '../services/aiClient';
import { exportBookMarkdown, exportBookTxt, exportChapterTxt } from '../services/syncExport';
import {
  Book,
  Chapter,
  ChapterStatus,
  CharacterCard,
  CharacterPosition,
  CustomBookSetting,
  GenerationDraft,
} from '../types/models';
import {
  formatChapterCode,
  formatChapterDisplayTitle,
  getNextTargetChapterOrder,
  stripLeadingChapterPrefix,
} from '../utils/chapter';
import { countWords, formatWordCount, uid } from '../utils/format';
import { processAndSaveImage } from '../utils/image';
import { getEffectiveBookProgress } from '../utils/readingStats';

interface BookDetailViewProps {
  book: Book;
  onBack: () => void;
  onOpenReader: (book: Book, chapterId?: string) => void;
  onOpenChapterEditor: (book: Book, chapter: Chapter) => void;
  onEditBook: (book: Book) => void;
  onOpenApiConfig: () => void;
  onOpenCharacters: () => void;
  onOpenStyles?: () => void;
  onOpenWorldBooks?: () => void;
  onJumpToWorldBookEntry?: (worldBookId: string, entryId: string) => void;
  onEditCharacter: (char: CharacterCard) => void;
  onNewCharacter: (bookId: string) => void;
  autoGenerateOnMount?: boolean;
  onAutoGenerateConsumed?: () => void;
  showNoApiBanner?: boolean;
}

const STATUS_LABEL: Record<ChapterStatus, string> = {
  draft: '草稿',
  generated: '已生成',
  final: '已定稿',
};

const LENGTH_LABEL: Record<string, string> = {
  short: '短篇',
  medium: '中篇',
  long: '长篇',
};

function parseGeneratedCharacters(raw: string, bookId: string): CharacterCard[] {
  const now = Date.now();
  const jsonMatch = raw.match(/\[[\s\S]*\]/);
  if (jsonMatch) {
    try {
      const arr = JSON.parse(jsonMatch[0]);
      if (Array.isArray(arr)) {
        return arr
          .filter((item) => item && (item.roleName || item.name))
          .slice(0, 5)
          .map((item, idx) => {
            const roleName = String(item.roleName || item.name || `角色${idx + 1}`).trim();
            const posRaw = String(item.position || '配角');
            const position: CharacterPosition =
              posRaw === '主角' || posRaw === '反派' || posRaw === '路人' ? posRaw : '配角';
            const traits = Array.isArray(item.traits)
              ? item.traits.map((t: any) => String(t).trim()).filter(Boolean)
              : String(item.traits || '')
                  .split(/[,，、]+/)
                  .map((s) => s.trim())
                  .filter(Boolean);
            const detailFields = createDefaultDetailFields({
              性格关键词: traits.join('、'),
              外貌特征: String(item.appearance || ''),
              核心动机: String(item.motivation || ''),
              背景故事: String(item.background || ''),
              语言风格: String(item.speechStyle || ''),
              秘密伏笔: String(item.secret || ''),
            });
            return {
              id: uid('char'),
              linkedBookIds: [bookId],
              profileMode: 'detail',
              detailFields,
              freeText: '',
              tags: [],
              includeInContext: true,
              roleName,
              realName: String(item.realName || ''),
              aliases: [],
              position,
              gender: String(item.gender || ''),
              age: String(item.age || ''),
              identity: String(item.identity || ''),
              traits,
              appearance: String(item.appearance || ''),
              motivation: String(item.motivation || ''),
              background: String(item.background || ''),
              speechStyle: String(item.speechStyle || ''),
              secret: String(item.secret || ''),
              relations: [],
              summaryCache: '',
              createdAt: now + idx,
              updatedAt: now + idx,
            };
          });
      }
    } catch {
      // fallback to text block parsing
    }
  }

  const blocks = raw
    .split(/(?=(?:^|\n)(?:\d+[.、]\s*)?【?角色名?】?[：:])/g)
    .map((b) => b.trim())
    .filter(Boolean);

  return blocks.slice(0, 4).map((blk, idx) => {
    const lines = blk.split('\n').map((l) => l.trim()).filter(Boolean);
    const first = lines[0]?.replace(/^(?:\d+[.、]\s*)?【?角色名?】?[：:]\s*/, '') || `角色${idx + 1}`;
    const roleName = first.split(/[（(·]/)[0].trim().slice(0, 16) || `角色${idx + 1}`;
    const position: CharacterPosition = idx === 0 ? '主角' : '配角';
    return {
      id: uid('char'),
      linkedBookIds: [bookId],
      profileMode: 'free',
      detailFields: createDefaultDetailFields(),
      freeText: blk,
      tags: [],
      includeInContext: true,
      roleName,
      realName: '',
      aliases: [],
      position,
      gender: '',
      age: '',
      identity: '',
      traits: [],
      appearance: '',
      motivation: '',
      background: '',
      speechStyle: '',
      secret: '',
      relations: [],
      summaryCache: '',
      createdAt: now + idx,
      updatedAt: now + idx,
    };
  });
}

export const BookDetailView: React.FC<BookDetailViewProps> = ({
  book,
  onBack,
  onOpenReader,
  onOpenChapterEditor,
  onEditBook,
  onOpenApiConfig,
  onOpenCharacters,
  onOpenStyles,
  onOpenWorldBooks,
  onJumpToWorldBookEntry,
  onEditCharacter,
  onNewCharacter,
  autoGenerateOnMount,
  onAutoGenerateConsumed,
  showNoApiBanner,
}) => {
  const {
    volumes,
    chapters,
    characters,
    worldBooks,
    styles,
    drafts,
    bookProgresses,
    activeApiProfile,
    hasAnyAi,
    proxyPrefix,
    saveBook,
    saveVolume,
    deleteVolume,
    saveChapter,
    insertChapterAfter,
    reorderBookChapters,
    deleteChapter,
    saveCharacter,
    deleteDraft,
    addUsageRecord,
    showToast,
  } = useApp();

  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<HTMLElement | null>(null);

  const [sectionTab, setSectionTab] = useState<'chapters' | 'memory'>('chapters');
  const [directoryDensity, setDirectoryDensity] = useState<'list' | 'compact'>('list');

  // 章节 AI 工作台（针对单章续写/改写/扩写/润色）
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiTargetChapter, setAiTargetChapter] = useState<Chapter | undefined>(undefined);
  const [aiInitialChip, setAiInitialChip] = useState<string>('续写');

  // 生成第 N 章 / 重写弹窗与草稿三选一
  const [continueSheetOpen, setContinueSheetOpen] = useState(false);
  const [continueResumeDraft, setContinueResumeDraft] = useState(false);
  const [continueDraftTarget, setContinueDraftTarget] = useState<GenerationDraft | null>(null);
  const [continueRewriteChapter, setContinueRewriteChapter] = useState<Chapter | null>(null);
  const [draftChoiceTarget, setDraftChoiceTarget] = useState<GenerationDraft | null>(null);

  // 分卷、插入新章、重命名、菜单、删除确认
  const [newVolOpen, setNewVolOpen] = useState(false);
  const [newVolTitle, setNewVolTitle] = useState('');
  const [insertAfterTarget, setInsertAfterTarget] = useState<Chapter | null | undefined>(undefined);
  const [insertTitle, setInsertTitle] = useState('');
  const [insertContent, setInsertContent] = useState('');
  const [insertVolId, setInsertVolId] = useState('');

  const [renameTarget, setRenameTarget] = useState<Chapter | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const [menuChapter, setMenuChapter] = useState<Chapter | null>(null);
  const [confirmDeleteChap, setConfirmDeleteChap] = useState<Chapter | null>(null);
  const [bookMoreOpen, setBookMoreOpen] = useState(false);

  // 拖拽重排状态
  const [draggingChapId, setDraggingChapId] = useState<string | null>(null);
  const [dragOverChapId, setDragOverChapId] = useState<string | null>(null);

  // 常用角色关联抽屉与从角色库添加弹窗
  const [commonCharsSheetOpen, setCommonCharsSheetOpen] = useState(false);
  const [addFromLibOpen, setAddFromLibOpen] = useState(false);
  const [addLibSearch, setAddLibSearch] = useState('');
  const [addLibPickedIds, setAddLibPickedIds] = useState<string[]>([]);
  const [wbPickerOpen, setWbPickerOpen] = useState(false);

  // 设定集与写作偏好草稿
  const [rollingSummaryDraft, setRollingSummaryDraft] = useState(book.rollingSummary || '');
  const [perspectiveDraft, setPerspectiveDraft] = useState(book.settings.perspective || '');
  const [styleDraft, setStyleDraft] = useState(book.settings.style || '');
  const [forbiddenDraft, setForbiddenDraft] = useState(book.settings.forbiddenWords || '');
  const [worldviewDraft, setWorldviewDraft] = useState(book.settings.worldview || '');
  const [volumeOutlineDraft, setVolumeOutlineDraft] = useState(book.volumeOutline || '');
  const [customSettingsDraft, setCustomSettingsDraft] = useState<CustomBookSetting[]>(
    book.customSettings || []
  );
  const [selectedStyleId, setSelectedStyleId] = useState(
    book.styleId || book.lastStyleId || ''
  );
  const [targetChapterWordsDraft, setTargetChapterWordsDraft] = useState(
    String(book.chapterWordCount ?? book.settings.targetChapterWords ?? 2000)
  );
  const [recentCharsDraft, setRecentCharsDraft] = useState(
    String(book.settings.recentContextChars || 2400)
  );
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [budgetModeUnlimited, setBudgetModeUnlimited] = useState(
    book.settings.tokenBudget === null || book.settings.tokenBudget === undefined
  );
  const [budgetValueInput, setBudgetValueInput] = useState(
    typeof book.settings.tokenBudget === 'number' ? String(book.settings.tokenBudget) : '8000'
  );

  // 自动生成世界观与大纲流水状态
  const [autoGenStep, setAutoGenStep] = useState<0 | 1 | 2 | 3>(0);
  const [autoGenPreview, setAutoGenPreview] = useState('');
  const [autoGenError, setAutoGenError] = useState<ApiRequestError | null>(null);
  const autoGenAbortRef = useRef<AbortController | null>(null);
  const autoGenStartedRef = useRef<string | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
    setScrolled(false);
    setRollingSummaryDraft(book.rollingSummary || '');
    setPerspectiveDraft(book.settings.perspective || '');
    setStyleDraft(book.settings.style || '');
    setForbiddenDraft(book.settings.forbiddenWords || '');
    setWorldviewDraft(book.settings.worldview || '');
    setVolumeOutlineDraft(book.volumeOutline || '');
    setCustomSettingsDraft(book.customSettings || []);
    setSelectedStyleId(book.styleId || book.lastStyleId || '');
    setTargetChapterWordsDraft(
      String(book.chapterWordCount ?? book.settings.targetChapterWords ?? 2000)
    );
    setRecentCharsDraft(String(book.settings.recentContextChars || 2400));
    setBudgetModeUnlimited(
      book.settings.tokenBudget === null || book.settings.tokenBudget === undefined
    );
    setBudgetValueInput(
      typeof book.settings.tokenBudget === 'number' ? String(book.settings.tokenBudget) : '8000'
    );
  }, [book.id]);

  // 自动顺序生成：世界观 -> 人物 -> 分卷大纲
  useEffect(() => {
    if (!autoGenerateOnMount) return;
    if (autoGenStartedRef.current === book.id) return;
    autoGenStartedRef.current = book.id;

    if (!activeApiProfile) {
      showToast('请先配置 API 接口后生成世界观与大纲');
      onAutoGenerateConsumed?.();
      return;
    }

    const controller = new AbortController();
    autoGenAbortRef.current = controller;

    const runPipeline = async () => {
      const model = activeApiProfile.defaultModel || activeApiProfile.models[0] || '';
      const coreContext = [
        `书名：《${book.title}》`,
        book.lengthType ? `篇幅类型：${LENGTH_LABEL[book.lengthType] || book.lengthType}` : '',
        book.tags.length > 0 ? `标签：${book.tags.join('、')}` : '',
        book.description ? `简介：${book.description}` : '',
        book.storyCore ? `故事核心设定：\n${book.storyCore}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      let latestBook: Book = { ...book };

      try {
        setAutoGenError(null);
        setAutoGenStep(1);
        setAutoGenPreview('');
        const worldviewText = await streamChatCompletion({
          profile: activeApiProfile,
          model,
          messages: [
            {
              role: 'system',
              content: '你是专业小说架构师，擅长提炼严谨、可落地的世界观与核心规则。',
            },
            {
              role: 'user',
              content: `请基于以下作品信息，提炼 300-500 字的世界观设定（包含时代背景、社会规则/力量体系、核心矛盾与主要势力）：\n\n${coreContext}`,
            },
          ],
          proxyPrefix,
          signal: controller.signal,
          usageMeta: {
            actionType: '自动生成世界观',
            injectedChars: coreContext.length,
            onUsageSaved: (rec) => {
              void addUsageRecord(rec);
            },
          },
          callbacks: {
            onToken: (_d, full) => setAutoGenPreview(full),
            onParamDowngraded: (p) => showToast(`该模型不支持 ${p}，已自动忽略`),
            onContextCompressed: () => showToast('上下文超出模型窗口，已自动精简后重试'),
          },
        });

        latestBook = {
          ...latestBook,
          settings: { ...latestBook.settings, worldview: worldviewText.trim() },
          updatedAt: Date.now(),
        };
        await saveBook(latestBook);
        setWorldviewDraft(worldviewText.trim());

        if (controller.signal.aborted) return;
        setAutoGenStep(2);
        setAutoGenPreview('');
        const charsRaw = await streamChatCompletion({
          profile: activeApiProfile,
          model,
          messages: [
            {
              role: 'system',
              content:
                '你是专业小说角色设计师。请严格输出纯 JSON 数组（不要 markdown 代码块外多余说明），每个元素包含：roleName, realName, position("主角"|"配角"|"反派"), gender, age, identity, traits(数组), appearance, motivation, background, speechStyle, secret。',
            },
            {
              role: 'user',
              content: `请为这部小说设计 3 位核心人物（1位主角、2位重要配角或反派）：\n\n${coreContext}\n\n世界观：\n${worldviewText.trim()}`,
            },
          ],
          proxyPrefix,
          signal: controller.signal,
          usageMeta: {
            actionType: '自动生成人物设定',
            injectedChars: coreContext.length + worldviewText.length,
            onUsageSaved: (rec) => {
              void addUsageRecord(rec);
            },
          },
          callbacks: {
            onToken: (_d, full) => setAutoGenPreview(full),
          },
        });

        const createdChars = parseGeneratedCharacters(charsRaw, book.id);
        for (const ch of createdChars) {
          await saveCharacter(ch);
        }

        if (controller.signal.aborted) return;
        setAutoGenStep(3);
        setAutoGenPreview('');
        const outlineText = await streamChatCompletion({
          profile: activeApiProfile,
          model,
          messages: [
            {
              role: 'system',
              content: '你是资深小说主编，擅长梳理分卷主线大纲与开篇章节细纲。',
            },
            {
              role: 'user',
              content: `请根据作品信息、世界观与核心人物，输出「第一卷主线大纲」以及「第一章开篇细纲」（共约 400-600 字，可直接作为前文背景记忆使用）：\n\n${coreContext}\n\n世界观：\n${worldviewText.trim()}\n\n核心人物：${createdChars
                .map((c) => `${c.roleName}（${c.position}，${c.identity || c.motivation}）`)
                .join('；')}`,
            },
          ],
          proxyPrefix,
          signal: controller.signal,
          usageMeta: {
            actionType: '自动生成分卷大纲',
            injectedChars: coreContext.length + worldviewText.length,
            onUsageSaved: (rec) => {
              void addUsageRecord(rec);
            },
          },
          callbacks: {
            onToken: (_d, full) => setAutoGenPreview(full),
          },
        });

        latestBook = {
          ...latestBook,
          rollingSummary: outlineText.trim(),
          updatedAt: Date.now(),
        };
        await saveBook(latestBook);
        setRollingSummaryDraft(outlineText.trim());

        const firstChap = chapters
          .filter((c) => c.bookId === book.id)
          .sort((a, b) => a.order - b.order)[0];
        if (firstChap && !firstChap.outline?.trim()) {
          await saveChapter({
            ...firstChap,
            outline: outlineText.trim().slice(0, 320),
            updatedAt: Date.now(),
          });
        }

        showToast('已完成世界观、人物与初始大纲生成');
      } catch (err) {
        if (
          controller.signal.aborted &&
          err instanceof ApiRequestError &&
          err.rawMessage === 'Aborted by user'
        ) {
          showToast('已中止自动生成');
        } else if (err instanceof ApiRequestError) {
          setAutoGenError(err);
        } else {
          setAutoGenError(
            new ApiRequestError(err instanceof Error ? err.message : '自动生成失败', String(err))
          );
        }
      } finally {
        setAutoGenStep(0);
        setAutoGenPreview('');
        autoGenAbortRef.current = null;
        onAutoGenerateConsumed?.();
      }
    };

    void runPipeline();

    return () => {
      controller.abort();
    };
  }, [autoGenerateOnMount, book.id]);

  const bookVolumes = useMemo(
    () => volumes.filter((v) => v.bookId === book.id).sort((a, b) => a.order - b.order),
    [volumes, book.id]
  );
  const bookChapters = useMemo(
    () => chapters.filter((c) => c.bookId === book.id).sort((a, b) => a.order - b.order),
    [chapters, book.id]
  );
  const bookDrafts = useMemo(
    () =>
      drafts
        .filter((d) => d.bookId === book.id)
        .sort((a, b) => (a.targetOrder || a.chapterNumber) - (b.targetOrder || b.chapterNumber)),
    [drafts, book.id]
  );

  const nextTargetOrder = useMemo(() => getNextTargetChapterOrder(bookChapters), [bookChapters]);
  const nextChapterDraft = useMemo(
    () =>
      bookDrafts.find(
        (d) => (d.targetOrder || d.chapterNumber) === nextTargetOrder
      ) || null,
    [bookDrafts, nextTargetOrder]
  );

  const effectiveProgress = useMemo(
    () => getEffectiveBookProgress(book, chapters, bookProgresses),
    [book, chapters, bookProgresses]
  );
  const currentReadingChapterId = useMemo(() => {
    const bp = bookProgresses.find((p) => p.bookId === book.id);
    return bp?.currentChapterId || book.currentChapterId;
  }, [bookProgresses, book.id, book.currentChapterId]);

  const linkedCharacters = useMemo(
    () => characters.filter((c) => (c.linkedBookIds || []).includes(book.id)),
    [characters, book.id]
  );

  const globalWorldBookCount = useMemo(
    () => worldBooks.filter((w) => w.isGlobal).length,
    [worldBooks]
  );
  const linkedNonGlobalWbCount = useMemo(
    () =>
      (book.linkedWorldBookIds || []).filter((id) =>
        worldBooks.some((w) => w.id === id && !w.isGlobal)
      ).length,
    [book.linkedWorldBookIds, worldBooks]
  );
  const totalWorldBookCount = globalWorldBookCount + linkedNonGlobalWbCount;
  const unlinkedCharacters = useMemo(() => {
    const q = addLibSearch.trim().toLowerCase();
    return characters.filter((c) => {
      if ((c.linkedBookIds || []).includes(book.id)) return false;
      if (!q) return true;
      return (
        c.roleName.toLowerCase().includes(q) ||
        c.realName.toLowerCase().includes(q) ||
        c.identity.toLowerCase().includes(q) ||
        (c.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [characters, book.id, addLibSearch]);

  const totalWords = useMemo(
    () => bookChapters.reduce((sum, c) => sum + (c.wordCount || 0), 0),
    [bookChapters]
  );
  const wordsFmt = formatWordCount(totalWords);

  const handleUnlinkCharacter = async (ch: CharacterCard) => {
    await saveCharacter({
      ...ch,
      linkedBookIds: (ch.linkedBookIds || []).filter((id) => id !== book.id),
      updatedAt: Date.now(),
    });
    showToast(`已移除与「${ch.roleName}」的关联`);
  };

  const handleConfirmAddFromLib = async () => {
    if (addLibPickedIds.length === 0) {
      setAddFromLibOpen(false);
      return;
    }
    const now = Date.now();
    for (const cid of addLibPickedIds) {
      const target = characters.find((c) => c.id === cid);
      if (target) {
        const nextLinked = Array.from(new Set([...(target.linkedBookIds || []), book.id]));
        await saveCharacter({ ...target, linkedBookIds: nextLinked, updatedAt: now });
      }
    }
    showToast(`已添加 ${addLibPickedIds.length} 位常用角色`);
    setAddLibPickedIds([]);
    setAddFromLibOpen(false);
  };

  const handleSaveBookPreferences = async () => {
    const parsedTargetWords = parseInt(targetChapterWordsDraft, 10);
    await saveBook({
      ...book,
      styleId: selectedStyleId || undefined,
      lastStyleId: selectedStyleId || undefined,
      chapterWordCount:
        Number.isFinite(parsedTargetWords) && parsedTargetWords >= 200 ? parsedTargetWords : null,
      volumeOutline: volumeOutlineDraft.trim(),
      customSettings: customSettingsDraft
        .filter((item) => item.title.trim() || item.content.trim())
        .map((item, idx) => ({
          ...item,
          title: item.title.trim() || `自定义设定 ${idx + 1}`,
          content: item.content.trim(),
          priority: 30 - idx,
        })),
      settings: {
        ...book.settings,
        perspective: perspectiveDraft.trim(),
        style: styleDraft.trim(),
        forbiddenWords: forbiddenDraft.trim(),
        worldview: worldviewDraft.trim(),
        targetChapterWords: Math.max(200, parsedTargetWords || 2000),
        recentContextChars: Math.max(300, parseInt(recentCharsDraft, 10) || 2400),
      },
      updatedAt: Date.now(),
    });
    showToast('本书设定集与偏好已保存');
  };

  const handleSaveTokenBudget = async () => {
    const nextBudget = budgetModeUnlimited
      ? null
      : Math.max(600, parseInt(budgetValueInput, 10) || 8000);
    await saveBook({
      ...book,
      settings: {
        ...book.settings,
        tokenBudget: nextBudget,
      },
      updatedAt: Date.now(),
    });
    setBudgetModalOpen(false);
    showToast(nextBudget === null ? '已设为上下文预算不限' : `上下文预算已设为 ${nextBudget} 字`);
  };

  // 插入章节（禁止空章节：必须填写非空正文）
  const handleInsertChapterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = insertContent.trim();
    if (!body) {
      showToast('请输入章节正文（目录禁止创建无内容的空章节）');
      return;
    }
    const cleanTitle = stripLeadingChapterPrefix(insertTitle);
    const now = Date.now();
    const newChap: Chapter = {
      id: uid('chap'),
      bookId: book.id,
      volumeId: insertVolId || insertAfterTarget?.volumeId || undefined,
      title: cleanTitle,
      content: body,
      order: 1, // insertChapterAfter 会重算连续 1..N
      status: 'draft',
      wordCount: countWords(body),
      createdAt: now,
      updatedAt: now,
    };
    await insertChapterAfter(insertAfterTarget ? insertAfterTarget.id : null, newChap);
    setInsertAfterTarget(undefined);
    setInsertTitle('');
    setInsertContent('');
    showToast('已插入章节并重排编号');
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    const clean = stripLeadingChapterPrefix(renameValue);
    await saveChapter({
      ...renameTarget,
      title: clean,
      updatedAt: Date.now(),
    });
    setRenameTarget(null);
    setRenameValue('');
    showToast('章节标题已更新');
  };

  const handleCreateVolume = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVolTitle.trim()) return;
    await saveVolume({
      id: uid('vol'),
      bookId: book.id,
      title: newVolTitle.trim(),
      order: bookVolumes.length + 1,
      createdAt: Date.now(),
    });
    setNewVolTitle('');
    setNewVolOpen(false);
    showToast('已创建分卷');
  };

  const handleCoverClickUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const oldImageId = book.coverImageId;
      const stored = await processAndSaveImage(file, 'book-cover');
      await saveBook({
        ...book,
        coverType: 'local',
        coverImageId: stored.id,
        coverDataUrl: undefined,
        coverUrl: undefined,
        coverRef: undefined,
        updatedAt: Date.now(),
      });
      if (oldImageId && oldImageId !== stored.id) {
        void dbApi.deleteImageIfUnreferenced(oldImageId);
      }
      showToast('已更新书籍封面');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '封面图片处理失败');
    }
  };

  const triggerGenerateNextChapter = () => {
    if (!hasAnyAi) {
      showToast('请先配置 API 接口后生成章节');
      onOpenApiConfig();
      return;
    }
    if (nextChapterDraft) {
      setDraftChoiceTarget(nextChapterDraft);
      return;
    }
    setContinueRewriteChapter(null);
    setContinueDraftTarget(null);
    setContinueResumeDraft(false);
    setContinueSheetOpen(true);
  };

  const handleResumeSpecificDraft = (draft: GenerationDraft) => {
    if (!hasAnyAi) {
      showToast('请先配置 API 接口后继续生成');
      onOpenApiConfig();
      return;
    }
    const targetNum = Math.max(1, draft.targetOrder || draft.chapterNumber || 1);
    const conflict = bookChapters.find((c) => c.order === targetNum && !draft.chapterId);
    if (conflict) {
      showToast(`第 ${targetNum} 章已存在，如需重写请在该章菜单中使用『重新生成』`);
      return;
    }
    setDraftChoiceTarget(draft);
  };

  const handleDropReorder = async (targetId: string) => {
    if (!draggingChapId || draggingChapId === targetId) {
      setDraggingChapId(null);
      setDragOverChapId(null);
      return;
    }
    const ids = bookChapters.map((c) => c.id);
    const fromIdx = ids.indexOf(draggingChapId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const nextIds = [...ids];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    setDraggingChapId(null);
    setDragOverChapId(null);
    await reorderBookChapters(book.id, nextIds);
    showToast('已调整章节顺序并重编号');
  };

  const renderChapterRow = (ch: Chapter) => {
    const isActive = currentReadingChapterId === ch.id;
    const isCompact = directoryDensity === 'compact';
    const isDragOver = dragOverChapId === ch.id && draggingChapId !== ch.id;

    return (
      <div
        key={ch.id}
        data-chapter-id={ch.id}
        draggable={!isCompact}
        onDragStart={() => setDraggingChapId(ch.id)}
        onDragOver={(e) => {
          if (isCompact) return;
          e.preventDefault();
          setDragOverChapId(ch.id);
        }}
        onDragLeave={() => {
          if (dragOverChapId === ch.id) setDragOverChapId(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          void handleDropReorder(ch.id);
        }}
        onDragEnd={() => {
          setDraggingChapId(null);
          setDragOverChapId(null);
        }}
        className={`flex items-center gap-2.5 transition-colors ${
          isCompact ? 'py-2.5' : 'py-3.5'
        } ${
          isActive
            ? 'border-l-[3px] border-l-[#111114] bg-[#F5F5F6]/55 pl-3 pr-1 -ml-1 rounded-r-[8px]'
            : 'pl-0.5 pr-0.5'
        } ${isDragOver ? 'bg-[#F0F0F3]' : ''}`}
      >
        {!isCompact && (
          <span
            className="text-[var(--text-4)] cursor-grab active:cursor-grabbing shrink-0"
            title="拖拽调整章节顺序"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </span>
        )}

        <span className="w-6 text-[12px] text-[var(--text-4)] tabular-nums shrink-0 font-mono">
          {formatChapterCode(ch.order)}
        </span>

        <button
          type="button"
          onClick={() => onOpenChapterEditor(book, ch)}
          className="flex-1 min-w-0 text-left"
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className={`text-[15px] text-[var(--text-1)] truncate ${
                isActive ? 'font-bold' : 'font-semibold'
              }`}
            >
              {formatChapterDisplayTitle(ch.order, ch.title)}
            </span>
            {isCompact && (
              <span className="text-[11px] text-[var(--text-4)] tabular-nums shrink-0">
                {ch.wordCount.toLocaleString('zh-CN')}字
              </span>
            )}
          </div>
          {!isCompact && (
            <div className="mt-0.5 text-[12px] text-[var(--text-3)] tabular-nums">
              {ch.wordCount.toLocaleString('zh-CN')} 字 · {STATUS_LABEL[ch.status]}
              {isActive ? ' · 当前阅读' : ''}
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={() => setMenuChapter(ch)}
          aria-label="章节操作"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-4)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)] shrink-0"
        >
          <ThreeDotsIcon />
        </button>
      </div>
    );
  };

  const renderDraftPlaceholderRow = (draft: GenerationDraft) => {
    const orderNum = Math.max(1, draft.targetOrder || draft.chapterNumber || 1);
    const draftWords = countWords(draft.content);
    const cleanSub = stripLeadingChapterPrefix(draft.chapterTitle);
    return (
      <div
        key={draft.id}
        className="py-3 px-2.5 rounded-[10px] bg-[#F5F5F6]/70 border border-dashed border-[#DCDCE0] flex items-center justify-between gap-2 text-[#8E8E96]"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-6 text-[12px] text-[#8E8E96] tabular-nums shrink-0 font-mono">
            {formatChapterCode(orderNum)}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[14px] font-medium text-[#8E8E96] truncate">
                第 {orderNum} 章{cleanSub ? ` · ${cleanSub}` : ''}
              </span>
              <span className="px-1.5 py-0.5 rounded-[4px] bg-[#ECECEF] text-[10px] text-[#55555E] shrink-0">
                草稿
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-[#8E8E96] tabular-nums">
              已 {draftWords.toLocaleString('zh-CN')} 字 · 未落章（不占编号）
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => handleResumeSpecificDraft(draft)}
            className="px-2.5 h-[28px] rounded-full bg-[#111114] text-white text-[11px] font-medium pressable"
          >
            继续生成
          </button>
          <button
            type="button"
            onClick={() => void deleteDraft(draft.id)}
            className="px-2 h-[28px] rounded-full border border-[#DCDCE0] text-[11px] text-[#8E8E96] hover:text-[#111114]"
          >
            丢弃
          </button>
        </div>
      </div>
    );
  };

  const getCharDigest = (c: CharacterCard) => {
    if (c.profileMode === 'free') {
      return c.freeText.trim() || '笼统人设（暂无内容）';
    }
    const vals = (c.detailFields || [])
      .filter((f) => f.value.trim())
      .slice(0, 3)
      .map((f) => `${f.label}：${f.value.trim()}`);
    return vals.join(' · ') || c.motivation || '暂无详细设定';
  };

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
      <SubPageTopBar
        title={book.title}
        onBack={onBack}
        rightAction="more"
        onRightClick={() => setBookMoreOpen(true)}
        scrolled={scrolled}
      />

      <main
        ref={scrollRef}
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(92px+env(safe-area-inset-bottom))]"
      >
        {showNoApiBanner && !hasAnyAi && (
          <div className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2 flex items-center justify-between gap-3">
            <span className="text-[12px] text-[var(--text-3)]">配置 API 后可开始生成</span>
            <button
              type="button"
              onClick={onOpenApiConfig}
              className="text-[12px] font-medium text-[var(--text-1)] hover:opacity-75 text-btn shrink-0"
            >
              去配置 ›
            </button>
          </div>
        )}

        <div className="max-w-[720px] mx-auto px-[16px] pt-4 space-y-5">
          {/* 自动生成世界观与大纲进度条 */}
          {autoGenStep > 0 && (
            <div className="p-4 rounded-[16px] border border-[var(--border)] bg-[var(--surface)] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-1)]">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {autoGenStep === 1 && '正在生成世界观设定 (1/3)...'}
                    {autoGenStep === 2 && '正在塑造核心人物 (2/3)...'}
                    {autoGenStep === 3 && '正在规划分卷大纲 (3/3)...'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => autoGenAbortRef.current?.abort()}
                  className="px-3 h-[28px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)] inline-flex items-center gap-1"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>中止</span>
                </button>
              </div>
              <div className="h-[2px] w-full bg-[var(--surface-2)] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[var(--ink)] transition-all duration-300"
                  style={{ width: `${Math.round((autoGenStep / 3) * 100)}%` }}
                />
              </div>
              {autoGenPreview && (
                <div className="p-2.5 rounded-[10px] bg-[var(--surface-hover)] text-[12px] text-[var(--text-3)] line-clamp-3 whitespace-pre-wrap">
                  {autoGenPreview}
                </div>
              )}
            </div>
          )}

          {autoGenError && (
            <AiErrorCard
              error={autoGenError}
              title="自动生成世界观与大纲中断"
              onOpenApiConfig={onOpenApiConfig}
              onSecondaryAction={() => setAutoGenError(null)}
              secondaryLabel="收起"
              compact
            />
          )}

          {/* 书籍头部信息卡：80×107 封面 + 书名 + 作者 + 元信息 */}
          <div className="flex gap-4 items-start">
            <label className="cursor-pointer relative group shrink-0" title="点击更换封面">
              <BookCover book={book} width={80} height={107} radius={8} />
              <input type="file" accept="image/*" onChange={handleCoverClickUpload} className="hidden" />
            </label>

            <div className="flex-1 min-w-0 space-y-1">
              <h1 className="text-[19px] font-bold text-[var(--text-1)] leading-snug">{book.title}</h1>
              <div className="text-[13px] text-[var(--text-3)]">
                {book.author ? book.author : '未署名'}
              </div>
              <div className="text-[13px] text-[var(--text-3)] tabular-nums">
                {bookChapters.length} 章 · {wordsFmt.value} {wordsFmt.unit} · 已读{' '}
                {effectiveProgress.percent.toFixed(1)}%
              </div>
              {book.tags.length > 0 && (
                <div className="text-[12px] text-[var(--text-4)] truncate">{book.tags.join(' · ')}</div>
              )}
              <button
                type="button"
                onClick={() => setWbPickerOpen(true)}
                className="inline-flex items-center gap-0.5 text-[12px] text-[#55555E] hover:text-[#111114] pt-0.5 pressable"
              >
                <span>
                  {totalWorldBookCount > 0
                    ? `世界书 ${totalWorldBookCount} 本（含全局 ${globalWorldBookCount} 本）`
                    : '未选择世界书'}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-[#8C8C94]" />
              </button>
            </div>
          </div>

          <p className="text-[13px] text-[var(--text-2)] leading-relaxed">
            {book.description || '暂无简介'}
          </p>

          {/* 3 枚并排主操作按钮：继续阅读 / 设定集 / 角色 */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => onOpenReader(book)}
              className="h-[42px] rounded-full bg-[#111114] text-white text-[13px] font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 pressable"
            >
              <BookOpen className="w-4 h-4 stroke-[1.75]" />
              <span>继续阅读</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setRollingSummaryDraft(book.rollingSummary || '');
                setPerspectiveDraft(book.settings.perspective || '');
                setStyleDraft(book.settings.style || '');
                setForbiddenDraft(book.settings.forbiddenWords || '');
                setWorldviewDraft(book.settings.worldview || '');
                setVolumeOutlineDraft(book.volumeOutline || '');
                setCustomSettingsDraft(book.customSettings || []);
                setSelectedStyleId(book.styleId || book.lastStyleId || '');
                setTargetChapterWordsDraft(
                  String(book.chapterWordCount ?? book.settings.targetChapterWords ?? 2000)
                );
                setRecentCharsDraft(String(book.settings.recentContextChars || 2400));
                setSectionTab('memory');
              }}
              className={`h-[42px] rounded-full border text-[13px] font-medium flex items-center justify-center gap-1.5 pressable ${
                sectionTab === 'memory'
                  ? 'border-[#111114] bg-[#F5F5F6] text-[#111114]'
                  : 'border-[var(--border-deep)] bg-[var(--surface)] text-[var(--text-1)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              <Sparkles className="w-4 h-4 stroke-[1.5]" />
              <span>设定集</span>
            </button>
            <button
              type="button"
              onClick={() => setCommonCharsSheetOpen(true)}
              className="h-[42px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[var(--text-1)] text-[13px] font-medium flex items-center justify-center gap-1.5 hover:bg-[var(--surface-hover)] pressable"
            >
              <Users className="w-4 h-4 stroke-[1.5]" />
              <span>角色（{linkedCharacters.length}）</span>
            </button>
          </div>

          {/* 目录 / 设定集 分栏 */}
          <div className="flex items-center justify-between border-b border-[var(--divider)]">
            <div className="flex gap-6">
              <button
                type="button"
                onClick={() => setSectionTab('chapters')}
                className={`pb-2.5 text-[15px] relative ${
                  sectionTab === 'chapters'
                    ? 'font-bold text-[var(--text-1)]'
                    : 'text-[var(--text-4)]'
                }`}
              >
                目录
                {sectionTab === 'chapters' && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--ink)]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRollingSummaryDraft(book.rollingSummary || '');
                  setPerspectiveDraft(book.settings.perspective || '');
                  setStyleDraft(book.settings.style || '');
                  setForbiddenDraft(book.settings.forbiddenWords || '');
                  setWorldviewDraft(book.settings.worldview || '');
                  setVolumeOutlineDraft(book.volumeOutline || '');
                  setCustomSettingsDraft(book.customSettings || []);
                  setSelectedStyleId(book.styleId || book.lastStyleId || '');
                  setTargetChapterWordsDraft(
                    String(book.chapterWordCount ?? book.settings.targetChapterWords ?? 2000)
                  );
                  setRecentCharsDraft(String(book.settings.recentContextChars || 2400));
                  setSectionTab('memory');
                }}
                className={`pb-2.5 text-[15px] relative ${
                  sectionTab === 'memory'
                    ? 'font-bold text-[var(--text-1)]'
                    : 'text-[var(--text-4)]'
                }`}
              >
                设定集
                {sectionTab === 'memory' && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[var(--ink)]" />
                )}
              </button>
            </div>

            {sectionTab === 'chapters' && (
              <div className="flex items-center gap-2 pb-1.5">
                <div className="inline-flex rounded-full bg-[var(--surface-2)] p-0.5 text-[11px]">
                  {(
                    [
                      { id: 'list', label: '列表' },
                      { id: 'compact', label: '紧凑' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setDirectoryDensity(mode.id)}
                      className={`px-2.5 h-[24px] rounded-full transition-colors ${
                        directoryDensity === mode.id
                          ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                          : 'text-[var(--text-3)]'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setNewVolOpen(true)}
                  className="px-2.5 h-[28px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[11px] text-[var(--text-2)] inline-flex items-center gap-1"
                >
                  <FolderPlus className="w-3 h-3" />
                  <span>分卷</span>
                </button>
              </div>
            )}
          </div>

          {sectionTab === 'chapters' ? (
            bookChapters.length === 0 && bookDrafts.length === 0 && bookVolumes.length === 0 ? (
              <div className="py-14 text-center space-y-2">
                <p className="text-[14px] text-[var(--text-3)]">还没有章节，点下方按钮生成第一章</p>
                <button
                  type="button"
                  onClick={() => {
                    setInsertAfterTarget(null);
                    setInsertVolId(bookVolumes[0]?.id || '');
                    setInsertTitle('');
                    setInsertContent('');
                  }}
                  className="text-[12px] text-[var(--text-2)] underline underline-offset-2"
                >
                  或手动编写第一章正文
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {bookVolumes.map((vol) => {
                  const volChaps = bookChapters.filter((c) => c.volumeId === vol.id);
                  return (
                    <div key={vol.id} className="space-y-1">
                      <div className="flex items-center justify-between py-1.5 px-2 bg-[var(--surface-2)] rounded-[8px]">
                        <span className="text-[13px] font-semibold text-[var(--text-2)]">
                          {vol.title}（{volChaps.length} 章）
                        </span>
                        <button
                          type="button"
                          onClick={() => deleteVolume(vol.id)}
                          className="text-[11px] text-[var(--text-3)] px-2 hover:text-[var(--text-1)]"
                        >
                          删除分卷
                        </button>
                      </div>
                      <div className="divide-y divide-[var(--divider)]">
                        {volChaps.map(renderChapterRow)}
                      </div>
                    </div>
                  );
                })}

                <div className="divide-y divide-[var(--divider)]">
                  {bookChapters.filter((c) => !c.volumeId).map(renderChapterRow)}
                </div>

                {/* 未完成草稿占位行（不占章节编号） */}
                {bookDrafts.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {bookDrafts.map(renderDraftPlaceholderRow)}
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="space-y-5">
              {/* 上下文预算状态条 */}
              <div className="px-3.5 py-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] flex items-center justify-between gap-2">
                <span className="text-[13px] text-[var(--text-2)] tabular-nums">
                  {typeof book.settings.tokenBudget === 'number'
                    ? `上下文预算：${book.settings.tokenBudget} 字`
                    : '上下文预算：不限'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setBudgetModeUnlimited(
                      book.settings.tokenBudget === null || book.settings.tokenBudget === undefined
                    );
                    setBudgetValueInput(
                      typeof book.settings.tokenBudget === 'number'
                        ? String(book.settings.tokenBudget)
                        : '8000'
                    );
                    setBudgetModalOpen(true);
                  }}
                  className="text-[13px] text-[var(--text-3)] hover:text-[var(--text-1)] inline-flex items-center gap-0.5 text-btn"
                >
                  <span>调整</span>
                  <ChevronRight className="w-3.5 h-3.5 stroke-[1.5]" />
                </button>
              </div>

              {/* 1. 前文滚动摘要 */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[14px] font-semibold text-[var(--text-1)]">
                    前文滚动摘要（长期记忆）
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await saveBook({
                        ...book,
                        rollingSummary: rollingSummaryDraft.trim(),
                        updatedAt: Date.now(),
                      });
                      showToast('已更新滚动摘要');
                    }}
                    className="text-[12px] font-semibold text-[var(--text-1)]"
                  >
                    保存摘要
                  </button>
                </div>
                <textarea
                  value={rollingSummaryDraft}
                  onChange={(e) => setRollingSummaryDraft(e.target.value)}
                  rows={4}
                  placeholder="记录前文已发生的关键事件、伏笔，AI 续写时会自动注入上下文..."
                  className="w-full p-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] text-[13px] text-[var(--text-1)] leading-relaxed"
                />
              </div>

              {/* 2. 本书写作偏好 */}
              <div className="p-4 rounded-[16px] border border-[var(--border)] bg-[var(--surface)] space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-semibold text-[var(--text-1)]">本书写作偏好</span>
                  <button
                    type="button"
                    onClick={handleSaveBookPreferences}
                    className="text-[12px] font-semibold text-[var(--text-1)] text-btn"
                  >
                    保存设定
                  </button>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[12px] text-[var(--text-3)] inline-flex items-center gap-1">
                      <Feather className="w-3.5 h-3.5" />
                      <span>本书默认文风</span>
                    </label>
                    {onOpenStyles && (
                      <button
                        type="button"
                        onClick={onOpenStyles}
                        className="text-[11px] font-medium text-[var(--text-1)] hover:opacity-75"
                      >
                        去管理文风
                      </button>
                    )}
                  </div>
                  <select
                    value={selectedStyleId}
                    onChange={(e) => setSelectedStyleId(e.target.value)}
                    className="w-full h-[40px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                  >
                    <option value="">跟随全局默认 / 不指定</option>
                    {styles.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                        {st.isDefault ? '（全局默认）' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-[var(--text-3)] mb-1">叙事人称</label>
                    <input
                      value={perspectiveDraft}
                      onChange={(e) => setPerspectiveDraft(e.target.value)}
                      placeholder="第三人称限制视角"
                      className="w-full h-[40px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] text-[var(--text-3)] mb-1">文风补充说明</label>
                    <input
                      value={styleDraft}
                      onChange={(e) => setStyleDraft(e.target.value)}
                      placeholder="冷峻克制、细节白描..."
                      className="w-full h-[40px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] text-[var(--text-3)] mb-1">禁忌词（逗号分隔）</label>
                  <input
                    value={forbiddenDraft}
                    onChange={(e) => setForbiddenDraft(e.target.value)}
                    placeholder="突然、竟然、不禁..."
                    className="w-full h-[40px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[var(--text-3)] mb-1">世界观核心（永不截断）</label>
                  <textarea
                    value={worldviewDraft}
                    onChange={(e) => setWorldviewDraft(e.target.value)}
                    rows={3}
                    placeholder="社会规则、地理背景、核心设定..."
                    className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] text-[var(--text-3)] mb-1">分卷大纲</label>
                  <textarea
                    value={volumeOutlineDraft}
                    onChange={(e) => setVolumeOutlineDraft(e.target.value)}
                    rows={3}
                    placeholder="分卷阶段规划与主线走势（超窗时优先截断远期部分）..."
                    className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                  />
                </div>

                {/* 自定义设定分组 */}
                <div className="pt-2 border-t border-[var(--divider)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--text-1)]">
                      自定义设定（{customSettingsDraft.length}/30）
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (customSettingsDraft.length >= 30) {
                          showToast('最多添加 30 条自定义设定');
                          return;
                        }
                        setCustomSettingsDraft((prev) => [
                          ...prev,
                          { id: uid('cset'), title: '', content: '', priority: 30 - prev.length },
                        ]);
                      }}
                      className="text-[12px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)] inline-flex items-center gap-1 text-btn"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>添加一条</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {customSettingsDraft.map((item, idx) => (
                      <div
                        key={item.id}
                        className="relative bg-[#F5F5F6] border border-[#ECECEF] rounded-[10px] p-3 space-y-1.5"
                      >
                        <button
                          type="button"
                          aria-label="删除"
                          onClick={() =>
                            setCustomSettingsDraft((prev) => prev.filter((x) => x.id !== item.id))
                          }
                          className="absolute top-2.5 right-2.5 w-6 h-6 rounded-full flex items-center justify-center text-[var(--text-3)] hover:text-[var(--text-1)] hover:bg-[var(--surface)] pressable"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="text"
                          value={item.title}
                          onChange={(e) =>
                            setCustomSettingsDraft((prev) =>
                              prev.map((x) =>
                                x.id === item.id ? { ...x, title: e.target.value } : x
                              )
                            )
                          }
                          placeholder={idx % 2 === 0 ? '如：世界规则' : '如：不能出现的东西'}
                          className="w-full pr-7 bg-transparent text-[13px] font-semibold text-[var(--text-1)] placeholder:text-[var(--text-4)] border-b border-[var(--border)] pb-1"
                        />
                        <textarea
                          rows={2}
                          value={item.content}
                          onChange={(e) =>
                            setCustomSettingsDraft((prev) =>
                              prev.map((x) =>
                                x.id === item.id ? { ...x, content: e.target.value } : x
                              )
                            )
                          }
                          placeholder="写任何你希望 AI 遵守的补充约束..."
                          className="w-full bg-transparent text-[12px] text-[var(--text-2)] placeholder:text-[var(--text-4)] resize-y leading-relaxed"
                        />
                      </div>
                    ))}
                    {customSettingsDraft.length === 0 && (
                      <div className="py-2 text-[12px] text-[var(--text-4)]">
                        暂无自定义设定（点击「保存设定」同步生效）
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[var(--text-3)] mb-1">单章参考字数</label>
                    <input
                      type="number"
                      min={200}
                      step={100}
                      value={targetChapterWordsDraft}
                      onChange={(e) => setTargetChapterWordsDraft(e.target.value)}
                      className="w-full h-[38px] px-2.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-3)] mb-1">前文截取字数</label>
                    <input
                      type="number"
                      min={300}
                      step={500}
                      value={recentCharsDraft}
                      onChange={(e) => setRecentCharsDraft(e.target.value)}
                      className="w-full h-[38px] px-2.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)] tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* 3. 本书常用角色 */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[14px] font-semibold text-[var(--text-1)]">
                    本书常用角色（{linkedCharacters.length}）
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setAddLibSearch('');
                        setAddLibPickedIds([]);
                        setAddFromLibOpen(true);
                      }}
                      className="text-[12px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)]"
                    >
                      从角色库添加
                    </button>
                    <button
                      type="button"
                      onClick={() => onNewCharacter(book.id)}
                      className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--text-1)]"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>新建角色</span>
                    </button>
                  </div>
                </div>

                {linkedCharacters.length === 0 ? (
                  <div className="py-6 text-center text-[13px] text-[var(--text-4)] border border-[var(--border)] bg-[var(--surface)] rounded-[12px] space-y-1">
                    <div>尚未关联常用角色，可「从角色库添加」或「新建角色」</div>
                    <div className="text-[11px] text-[var(--text-4)]">
                      关联只影响此处的快捷入口，不改变角色本身
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {linkedCharacters.map((c) => (
                      <div
                        key={c.id}
                        className="p-3.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onEditCharacter(c)}
                            className="flex items-center gap-2 min-w-0 text-left"
                          >
                            <span className="text-[15px] font-semibold text-[var(--text-1)] truncate">
                              {c.roleName}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[11px] text-[var(--text-3)] shrink-0">
                              {c.position}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[11px] text-[var(--text-3)] shrink-0">
                              {c.profileMode === 'free' ? '笼统' : '详细'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUnlinkCharacter(c)}
                            title="仅移除与本书的关联，不会删除角色本体"
                            className="text-[11px] text-[var(--text-3)] hover:text-[var(--text-1)] inline-flex items-center gap-1 shrink-0"
                          >
                            <Unlink className="w-3 h-3" />
                            <span>移除关联</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => onEditCharacter(c)}
                          className="w-full text-left text-[12px] text-[var(--text-3)] line-clamp-2"
                        >
                          {getCharDigest(c)}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      {/* 固定底部操作栏：生成第 N 章 */}
      <footer className="flex-none bg-[var(--surface)]/95 backdrop-blur border-t border-[var(--divider)] px-4 pt-2.5 pb-[calc(10px+env(safe-area-inset-bottom))]">
        <div className="max-w-[720px] mx-auto">
          <button
            type="button"
            onClick={triggerGenerateNextChapter}
            className="w-full h-[46px] rounded-full bg-[#111114] text-white text-[14px] font-semibold flex items-center justify-center gap-2 pressable"
          >
            <Sparkles className="w-4 h-4 stroke-[1.75]" />
            <span>
              {nextChapterDraft
                ? `继续生成第 ${nextTargetOrder} 章（草稿 ${countWords(nextChapterDraft.content)} 字）`
                : `生成第 ${nextTargetOrder} 章`}
            </span>
          </button>
        </div>
      </footer>

      {/* 草稿三选一对话面板 */}
      <BottomSheet
        open={!!draftChoiceTarget}
        onClose={() => setDraftChoiceTarget(null)}
        title={`第 ${draftChoiceTarget?.targetOrder || draftChoiceTarget?.chapterNumber || 1} 章已有未完成草稿`}
      >
        {draftChoiceTarget && (
          <div className="space-y-2.5">
            <p className="text-[13px] text-[var(--text-3)] leading-relaxed">
              已保存 {countWords(draftChoiceTarget.content).toLocaleString('zh-CN')} 字草稿，选择如何继续：
            </p>
            <button
              type="button"
              onClick={() => {
                const draft = draftChoiceTarget;
                setDraftChoiceTarget(null);
                setContinueRewriteChapter(
                  draft.chapterId ? bookChapters.find((c) => c.id === draft.chapterId) || null : null
                );
                setContinueDraftTarget(draft);
                setContinueResumeDraft(true);
                setContinueSheetOpen(true);
              }}
              className="w-full h-[46px] rounded-full bg-[#111114] text-white text-[14px] font-semibold pressable"
            >
              继续上次草稿
            </button>
            <button
              type="button"
              onClick={async () => {
                const draft = draftChoiceTarget;
                setDraftChoiceTarget(null);
                await deleteDraft(draft.id);
                setContinueRewriteChapter(
                  draft.chapterId ? bookChapters.find((c) => c.id === draft.chapterId) || null : null
                );
                setContinueDraftTarget(null);
                setContinueResumeDraft(false);
                setContinueSheetOpen(true);
              }}
              className="w-full h-[46px] rounded-full border border-[var(--border-deep)] text-[14px] text-[var(--text-1)] pressable"
            >
              重新生成（丢弃草稿）
            </button>
            <button
              type="button"
              onClick={() => setDraftChoiceTarget(null)}
              className="w-full h-[42px] text-[13px] text-[var(--text-3)]"
            >
              取消
            </button>
          </div>
        )}
      </BottomSheet>

      {/* 常用角色快捷管理抽屉 */}
      <BottomSheet
        open={commonCharsSheetOpen}
        onClose={() => setCommonCharsSheetOpen(false)}
        title="常用角色"
      >
        <div className="space-y-3">
          <p className="text-[12px] text-[var(--text-3)]">
            关联只影响此处的快捷入口，不改变角色本身；AI 生成时可自由勾选角色库中的任意角色。
          </p>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setAddLibSearch('');
                setAddLibPickedIds([]);
                setAddFromLibOpen(true);
              }}
              className="flex-1 h-[40px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
            >
              从角色库添加
            </button>
            <button
              type="button"
              onClick={() => {
                setCommonCharsSheetOpen(false);
                onNewCharacter(book.id);
              }}
              className="px-4 h-[40px] rounded-full border border-[var(--border-deep)] text-[13px] text-[var(--text-1)]"
            >
              新建角色
            </button>
          </div>

          {linkedCharacters.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-[var(--text-4)]">
              本书暂无常用角色
            </div>
          ) : (
            <div className="space-y-2 max-h-[45vh] overflow-y-auto">
              {linkedCharacters.map((c) => (
                <div
                  key={c.id}
                  className="p-3 rounded-[12px] border border-[var(--border)] flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setCommonCharsSheetOpen(false);
                      onEditCharacter(c);
                    }}
                    className="flex-1 min-w-0 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-[14px] font-semibold text-[var(--text-1)] truncate">
                        {c.roleName}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[10px] text-[var(--text-3)]">
                        {c.position}
                      </span>
                    </div>
                    <div className="text-[12px] text-[var(--text-3)] truncate">
                      {c.identity || getCharDigest(c)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUnlinkCharacter(c)}
                    className="px-2.5 h-[30px] rounded-full border border-[var(--border-deep)] text-[11px] text-[var(--text-3)] hover:text-[var(--text-1)] shrink-0"
                  >
                    移除关联
                  </button>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setCommonCharsSheetOpen(false);
              onOpenCharacters();
            }}
            className="w-full h-[40px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-1)]"
          >
            打开全局角色库（共 {characters.length} 位）
          </button>
        </div>
      </BottomSheet>

      {/* 从全局角色库多选添加关联 */}
      <BottomSheet
        open={addFromLibOpen}
        onClose={() => setAddFromLibOpen(false)}
        title="从角色库添加常用角色"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-4)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={addLibSearch}
              onChange={(e) => setAddLibSearch(e.target.value)}
              placeholder="搜索角色名 / 姓名 / 标签"
              className="w-full h-[40px] pl-9 pr-3.5 rounded-full bg-[var(--surface-2)] text-[13px] text-[var(--text-1)]"
            />
          </div>

          <div className="max-h-[42vh] overflow-y-auto space-y-2">
            {unlinkedCharacters.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-4)]">
                {characters.length === 0 ? '全局角色库为空' : '没有更多可添加的角色'}
              </div>
            ) : (
              unlinkedCharacters.map((c) => {
                const picked = addLibPickedIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      setAddLibPickedIds((prev) =>
                        picked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                      )
                    }
                    className={`w-full p-2.5 rounded-[12px] border text-left flex items-center justify-between gap-2 ${
                      picked
                        ? 'border-[var(--ink)] bg-[var(--surface-hover)]'
                        : 'border-[var(--border)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[14px] font-semibold text-[var(--text-1)] truncate">
                          {c.roleName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[var(--surface-2)] text-[10px] text-[var(--text-3)]">
                          {c.position}
                        </span>
                      </div>
                      <div className="text-[12px] text-[var(--text-3)] truncate">
                        {getCharDigest(c)}
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        picked
                          ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--on-ink)]'
                          : 'border-[var(--border-deep)] bg-[var(--surface)]'
                      }`}
                    >
                      {picked && <Check className="w-3 h-3 stroke-[2.5]" />}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <button
            type="button"
            onClick={handleConfirmAddFromLib}
            className="w-full h-[44px] rounded-[22px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            确认添加（{addLibPickedIds.length}）
          </button>
        </div>
      </BottomSheet>

      <BottomSheet open={newVolOpen} onClose={() => setNewVolOpen(false)} title="新建分卷">
        <form onSubmit={handleCreateVolume} className="space-y-3">
          <input
            value={newVolTitle}
            onChange={(e) => setNewVolTitle(e.target.value)}
            placeholder="例如：第一卷 · 潜渊"
            className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[15px] text-[var(--text-1)]"
          />
          <button
            type="submit"
            className="w-full h-[46px] rounded-[23px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            创建分卷
          </button>
        </form>
      </BottomSheet>

      {/* 在此之后插入一章 / 手动创建 */}
      <BottomSheet
        open={insertAfterTarget !== undefined}
        onClose={() => setInsertAfterTarget(undefined)}
        title={
          insertAfterTarget
            ? `在第 ${insertAfterTarget.order} 章之后插入一章`
            : '手动编写新章节'
        }
      >
        <form onSubmit={handleInsertChapterSubmit} className="space-y-3">
          <input
            value={insertTitle}
            onChange={(e) => setInsertTitle(e.target.value)}
            placeholder="章节标题（可选，不含「第N章」前缀，最多 20 字）"
            maxLength={20}
            className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
          />
          {bookVolumes.length > 0 && (
            <select
              value={insertVolId}
              onChange={(e) => setInsertVolId(e.target.value)}
              className="w-full h-[44px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
            >
              <option value="">不属任何分卷</option>
              {bookVolumes.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title}
                </option>
              ))}
            </select>
          )}
          <textarea
            rows={5}
            value={insertContent}
            onChange={(e) => setInsertContent(e.target.value)}
            placeholder="请输入本章正文（必填，插入后后续章节将自动顺延重编号）..."
            className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] leading-relaxed"
          />
          <button
            type="submit"
            className="w-full h-[46px] rounded-[23px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            保存并插入章节
          </button>
        </form>
      </BottomSheet>

      {/* 重命名章节 */}
      <BottomSheet
        open={!!renameTarget}
        onClose={() => setRenameTarget(null)}
        title={renameTarget ? `重命名第 ${renameTarget.order} 章` : '重命名'}
      >
        <form onSubmit={handleRenameSubmit} className="space-y-3">
          <p className="text-[12px] text-[var(--text-3)]">
            章节序号「第 {renameTarget?.order || 1} 章」由系统自动计算，此处仅需填写标题文字（留空则显示纯序号）。
          </p>
          <input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            maxLength={20}
            placeholder="输入章节标题（最多 20 字）"
            autoFocus
            className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)]"
          />
          <button
            type="submit"
            className="w-full h-[46px] rounded-[23px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            确定
          </button>
        </form>
      </BottomSheet>

      {/* 章节行 ⋯ 操作菜单 */}
      <BottomSheet
        open={!!menuChapter}
        onClose={() => setMenuChapter(null)}
        title={
          menuChapter ? formatChapterDisplayTitle(menuChapter.order, menuChapter.title) : '章节操作'
        }
      >
        {menuChapter && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const target = menuChapter;
                setMenuChapter(null);
                onOpenChapterEditor(book, target);
              }}
              className="w-full h-[46px] rounded-[12px] bg-[#111114] text-white text-[14px] font-semibold"
            >
              编辑正文
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = menuChapter;
                  setMenuChapter(null);
                  setAiTargetChapter(target);
                  setAiInitialChip('续写');
                  setAiDrawerOpen(true);
                }}
                className="h-[42px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-1)] font-medium"
              >
                AI 续写本章
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = menuChapter;
                  setMenuChapter(null);
                  setAiTargetChapter(target);
                  setAiInitialChip('改写');
                  setAiDrawerOpen(true);
                }}
                className="h-[42px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-1)] font-medium"
              >
                AI 改写 / 扩写 / 润色
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                const target = menuChapter;
                setMenuChapter(null);
                if (!hasAnyAi) {
                  showToast('请先配置 API 接口');
                  onOpenApiConfig();
                  return;
                }
                setContinueRewriteChapter(target);
                setContinueDraftTarget(null);
                setContinueResumeDraft(false);
                setContinueSheetOpen(true);
              }}
              className="w-full h-[42px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-1)]"
            >
              重新生成第 {menuChapter.order} 章
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuChapter;
                setMenuChapter(null);
                setInsertAfterTarget(target);
                setInsertVolId(target.volumeId || '');
                setInsertTitle('');
                setInsertContent('');
              }}
              className="w-full h-[42px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-1)]"
            >
              在此后插入一章
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = menuChapter;
                  setMenuChapter(null);
                  setRenameTarget(target);
                  setRenameValue(stripLeadingChapterPrefix(target.title));
                }}
                className="h-[42px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-2)]"
              >
                重命名
              </button>
              <button
                type="button"
                onClick={() => {
                  exportChapterTxt(book, menuChapter, characters);
                  setMenuChapter(null);
                  showToast('已下载单章 TXT');
                }}
                className="h-[42px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-2)]"
              >
                下载此章
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                const target = menuChapter;
                setMenuChapter(null);
                setConfirmDeleteChap(target);
              }}
              className="w-full h-[42px] rounded-[12px] border border-[var(--border)] text-[13px] text-[var(--text-3)]"
            >
              删除本章
            </button>
          </div>
        )}
      </BottomSheet>

      {/* 书籍顶部更多菜单 */}
      <BottomSheet open={bookMoreOpen} onClose={() => setBookMoreOpen(false)} title="书籍操作与导出">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => {
              setBookMoreOpen(false);
              onEditBook(book);
            }}
            className="w-full h-[46px] rounded-[12px] bg-[#111114] text-white text-[14px] font-semibold"
          >
            编辑书籍信息
          </button>
          <button
            type="button"
            onClick={() => {
              setBookMoreOpen(false);
              onOpenCharacters();
            }}
            className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
          >
            全局角色管理（常用 {linkedCharacters.length} / 共 {characters.length} 位）
          </button>
          {onOpenStyles && (
            <button
              type="button"
              onClick={() => {
                setBookMoreOpen(false);
                onOpenStyles();
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
            >
              文风设定（{styles.length} 套）
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setBookMoreOpen(false);
              setWbPickerOpen(true);
            }}
            className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
          >
            关联世界书（{totalWorldBookCount} 本）
          </button>
          <button
            type="button"
            onClick={() => {
              exportBookTxt(book, bookChapters, bookVolumes, characters);
              setBookMoreOpen(false);
              showToast('已导出整书 TXT');
            }}
            className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
          >
            导出整书 TXT
          </button>
          <button
            type="button"
            onClick={() => {
              exportBookMarkdown(book, bookChapters, bookVolumes, characters);
              setBookMoreOpen(false);
              showToast('已导出整书 Markdown');
            }}
            className="w-full h-[46px] rounded-[12px] border border-[var(--border)] text-[14px] text-[var(--text-1)]"
          >
            导出整书 Markdown
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={!!confirmDeleteChap}
        title="删除本章？"
        description={`删除「${
          confirmDeleteChap
            ? formatChapterDisplayTitle(confirmDeleteChap.order, confirmDeleteChap.title)
            : ''
        }」后，本章正文不可恢复，其后章节将自动重新编号。`}
        confirmLabel="确认删除"
        onCancel={() => setConfirmDeleteChap(null)}
        onConfirm={async () => {
          if (confirmDeleteChap) {
            await deleteChapter(confirmDeleteChap.id);
            setConfirmDeleteChap(null);
            showToast('已删除章节并重新编号');
          }
        }}
      />

      <BottomSheet
        open={budgetModalOpen}
        onClose={() => setBudgetModalOpen(false)}
        title="调整上下文预算"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setBudgetModeUnlimited(true)}
              className={`h-[42px] rounded-[10px] border text-[13px] font-medium pressable ${
                budgetModeUnlimited
                  ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--on-ink)]'
                  : 'border-[var(--border-deep)] bg-[var(--surface)] text-[var(--text-2)]'
              }`}
            >
              不限（推荐）
            </button>
            <button
              type="button"
              onClick={() => setBudgetModeUnlimited(false)}
              className={`h-[42px] rounded-[10px] border text-[13px] font-medium pressable ${
                !budgetModeUnlimited
                  ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--on-ink)]'
                  : 'border-[var(--border-deep)] bg-[var(--surface)] text-[var(--text-2)]'
              }`}
            >
              手动限制字数
            </button>
          </div>

          {!budgetModeUnlimited && (
            <div className="space-y-1.5">
              <label className="block text-[12px] text-[var(--text-3)]">
                最大注入字数（单位：字）
              </label>
              <input
                type="number"
                min={600}
                step={500}
                value={budgetValueInput}
                onChange={(e) => setBudgetValueInput(e.target.value)}
                placeholder="例如：8000"
                className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] tabular-nums"
              />
            </div>
          )}

          <p className="text-[12px] text-[var(--text-3)] leading-relaxed bg-[var(--surface-2)] rounded-[10px] p-3">
            不限并不意味着可以塞入无限内容，超出模型窗口时仍会按优先级自动精简（优先保留世界观核心与本章出场角色，依次精简自定义设定、人物卡描述与远期分卷大纲）。
          </p>

          <button
            type="button"
            onClick={handleSaveTokenBudget}
            className="w-full h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold pressable"
          >
            确定
          </button>
        </div>
      </BottomSheet>

      <AiGenerateDrawer
        open={aiDrawerOpen}
        onClose={() => {
          setAiDrawerOpen(false);
          setAiTargetChapter(undefined);
        }}
        book={book}
        currentChapter={aiTargetChapter}
        initialChip={aiInitialChip}
        onApplyToChapter={async (text, mode) => {
          if (!aiTargetChapter) return;
          const nextContent =
            mode === 'replace'
              ? text.trim()
              : aiTargetChapter.content.trim()
              ? `${aiTargetChapter.content.trim()}\n\n${text.trim()}`
              : text.trim();
          await saveChapter({
            ...aiTargetChapter,
            content: nextContent,
            status: 'generated',
            wordCount: countWords(nextContent),
            updatedAt: Date.now(),
          });
          showToast(
            mode === 'replace'
              ? `已替换第 ${aiTargetChapter.order} 章正文`
              : `已续写到第 ${aiTargetChapter.order} 章`
          );
        }}
        onOpenApiConfig={onOpenApiConfig}
        onOpenCharacters={onOpenCharacters}
        onOpenStyles={onOpenStyles}
        onJumpToWorldBookEntry={onJumpToWorldBookEntry}
      />

      <ContinueGenerateSheet
        open={continueSheetOpen}
        book={book}
        lastChapter={bookChapters[bookChapters.length - 1] || null}
        rewriteChapter={continueRewriteChapter}
        allBookChapters={bookChapters}
        nextChapterNumber={continueRewriteChapter ? continueRewriteChapter.order : nextTargetOrder}
        initialDraft={continueDraftTarget}
        resumeFromDraft={continueResumeDraft}
        onClose={() => {
          setContinueSheetOpen(false);
          setContinueRewriteChapter(null);
        }}
        onOpenApiConfig={onOpenApiConfig}
        onJumpToWorldBookEntry={onJumpToWorldBookEntry}
        onCompleted={(newChap) => {
          setContinueSheetOpen(false);
          setContinueRewriteChapter(null);
          setSectionTab('chapters');
          window.requestAnimationFrame(() => {
            const el = document.querySelector(`[data-chapter-id="${newChap.id}"]`);
            if (el instanceof HTMLElement) {
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          });
        }}
      />

      <WorldBookPickerSheet
        open={wbPickerOpen}
        onClose={() => setWbPickerOpen(false)}
        worldBooks={worldBooks}
        selectedIds={book.linkedWorldBookIds || []}
        onChange={(nextIds) => {
          void saveBook({
            ...book,
            linkedWorldBookIds: nextIds,
            updatedAt: Date.now(),
          });
        }}
        onManageWorldBooks={onOpenWorldBooks}
      />
    </div>
  );
};
