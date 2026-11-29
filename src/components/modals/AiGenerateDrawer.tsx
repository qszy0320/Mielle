import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronRight,
  Feather,
  Plus,
  RotateCcw,
  Search,
  Sliders,
  Square,
  Users,
  X,
} from 'lucide-react';
import { AiErrorCard } from '../ui/AiErrorCard';
import { BlobImage } from '../ui/BlobImage';
import { BottomSheet } from '../ui/CommonUI';
import { WorldBookInjectionFooter } from '../ui/WorldBookInjectionFooter';
import { WorldBookOverflowModal } from './WorldBookOverflowModal';
import { useApp } from '../../context/AppContext';
import { computeSummaryCache, createDefaultDetailFields } from '../../db/indexedDb';
import { ApiRequestError, cleanGeneratedNovelText, streamChatCompletion } from '../../services/aiClient';
import { buildNovelContext } from '../../services/contextBuilder';
import {
  Book,
  Chapter,
  CharacterCard,
  CharacterInjectMode,
  CharacterPosition,
} from '../../types/models';
import { startSilentAudioKeepAlive, stopSilentAudioKeepAlive } from '../../utils/bgKeepAlive';
import { countWords, uid } from '../../utils/format';
import {
  DEFAULT_BG_GEN_SETTINGS,
  loadLastSelectedCharIds,
  saveLastSelectedCharIds,
} from '../../utils/storage';

interface AiGenerateDrawerProps {
  open: boolean;
  onClose: () => void;
  book: Book;
  currentChapter?: Chapter;
  initialChip?: string;
  onApplyToChapter?: (text: string, mode: 'append' | 'replace') => void;
  onOpenApiConfig: () => void;
  onOpenCharacters?: () => void;
  onOpenStyles?: () => void;
  onJumpToWorldBookEntry?: (worldBookId: string, entryId: string) => void;
}

const QUICK_CHIPS = [
  '世界观',
  '人物卡',
  '分卷大纲',
  '章节大纲',
  '续写',
  '扩写',
  '缩写',
  '润色',
  '改写',
];

const POSITIONS: ('all' | CharacterPosition)[] = ['all', '主角', '配角', '反派', '路人'];

function parseOptionalNumber(raw: string): number | undefined {
  const t = raw.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

export const AiGenerateDrawer: React.FC<AiGenerateDrawerProps> = ({
  open,
  onClose,
  book,
  currentChapter,
  initialChip,
  onApplyToChapter,
  onOpenApiConfig,
  onOpenCharacters,
  onOpenStyles,
  onJumpToWorldBookEntry,
}) => {
  const {
    apiProfiles,
    proxyPrefix,
    activeApiProfile,
    chapters,
    characters,
    worldBooks,
    aiPersona,
    styles,
    templates,
    settings,
    updateSettings,
    saveBook,
    saveCharacter,
    addGenerationLog,
    addUsageRecord,
    showToast,
  } = useApp();

  const bookChapters = useMemo(
    () => chapters.filter((c) => c.bookId === book.id).sort((a, b) => a.order - b.order),
    [chapters, book.id]
  );

  const enabledProfiles = useMemo(
    () => apiProfiles.filter((p) => p.enabled && p.apiKey.trim()),
    [apiProfiles]
  );

  const [selectedProfileId, setSelectedProfileId] = useState(activeApiProfile?.id || '');
  const selectedProfile =
    enabledProfiles.find((p) => p.id === selectedProfileId) || activeApiProfile;

  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [selectedModel, setSelectedModel] = useState(selectedProfile?.defaultModel || '');

  // 文风选择（'' 表示不使用文风）
  const [selectedStyleId, setSelectedStyleId] = useState<string>('');

  // 单次生成可覆盖参数
  const [paramAdjustOpen, setParamAdjustOpen] = useState(false);
  const [tempStr, setTempStr] = useState('');
  const [topPStr, setTopPStr] = useState('');
  const [maxTokensStr, setMaxTokensStr] = useState('');
  const [ctxLenStr, setCtxLenStr] = useState('');

  const [targetWords, setTargetWords] = useState(book.settings.targetChapterWords || 1500);
  const [instruction, setInstruction] = useState('');
  const [selectedChip, setSelectedChip] = useState<string>('续写');

  // 全局参与角色选择
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
  const [charPickerOpen, setCharPickerOpen] = useState(false);
  const [pickerDraftIds, setPickerDraftIds] = useState<string[]>([]);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerPos, setPickerPos] = useState<'all' | CharacterPosition>('all');
  const [pickerMode, setPickerMode] = useState<'all' | 'detail' | 'free'>('all');

  const [generating, setGenerating] = useState(false);
  const [output, setOutput] = useState('');
  const [errorObj, setErrorObj] = useState<ApiRequestError | null>(null);
  const [overflowModalOpen, setOverflowModalOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const initializedOpenRef = useRef(false);

  const applyProfileDefaults = (p?: typeof selectedProfile, presetId = '') => {
    if (!p) return;
    const preset = presetId ? p.presets?.find((x) => x.id === presetId) : undefined;
    setSelectedPresetId(preset ? preset.id : '');
    setSelectedModel(preset?.model || p.defaultModel || p.models[0] || '');
    const src = preset ? preset.params : p;
    setTempStr(src.temperature !== undefined ? String(src.temperature) : '');
    setTopPStr(src.topP !== undefined ? String(src.topP) : '');
    setMaxTokensStr(src.maxTokens !== undefined ? String(src.maxTokens) : '');
    setCtxLenStr(src.contextLengthChars !== undefined ? String(src.contextLengthChars) : '');
  };

  useEffect(() => {
    if (!open) {
      initializedOpenRef.current = false;
      return;
    }
    if (initializedOpenRef.current) return;
    initializedOpenRef.current = true;

    const targetProfile =
      enabledProfiles.find((p) => p.id === selectedProfileId) || activeApiProfile;
    if (targetProfile) {
      setSelectedProfileId(targetProfile.id);
      applyProfileDefaults(targetProfile);
    }

    if (initialChip) {
      setSelectedChip(initialChip);
      const match = templates.find((t) => t.category === initialChip || t.name.includes(initialChip));
      if (match) {
        setInstruction(match.content);
      } else {
        setInstruction(`请为《${book.title}》执行【${initialChip}】创作任务，目标约 {{字数}} 字。`);
      }
    } else if (!instruction.trim()) {
      const defTpl = templates.find((t) => t.isDefault) || templates[0];
      if (defTpl) setInstruction(defTpl.content);
    }

    setTargetWords(book.chapterWordCount ?? book.settings.targetChapterWords ?? 1500);

    // 优先记住本书上次选用的文风，否则使用全局默认文风
    if (book.lastStyleId !== undefined) {
      const exists = styles.some((s) => s.id === book.lastStyleId);
      setSelectedStyleId(exists ? book.lastStyleId : '');
    } else {
      const defStyle = styles.find((s) => s.isDefault);
      setSelectedStyleId(defStyle?.id || '');
    }

    const validEnabledCharIds = new Set(
      characters.filter((c) => c.includeInContext !== false).map((c) => c.id)
    );
    const savedLast = loadLastSelectedCharIds().filter((id) => validEnabledCharIds.has(id));
    if (currentChapter?.featuredCharacterIds && currentChapter.featuredCharacterIds.length > 0) {
      setSelectedCharIds(
        currentChapter.featuredCharacterIds.filter((id) => validEnabledCharIds.has(id))
      );
    } else {
      setSelectedCharIds(savedLast);
    }
  }, [
    open,
    initialChip,
    activeApiProfile,
    enabledProfiles,
    templates,
    currentChapter,
    characters,
    styles,
    book.title,
    book.lastStyleId,
    book.chapterWordCount,
    book.settings.targetChapterWords,
  ]);

  const selectedStyle = useMemo(
    () => styles.find((s) => s.id === selectedStyleId) || null,
    [styles, selectedStyleId]
  );

  const handleStyleChange = async (nextId: string) => {
    setSelectedStyleId(nextId);
    await saveBook({
      ...book,
      lastStyleId: nextId,
      updatedAt: Date.now(),
    });
  };

  const updateSelectedChars = (nextIds: string[]) => {
    setSelectedCharIds(nextIds);
    saveLastSelectedCharIds(nextIds);
  };

  const selectedCharactersList = useMemo(
    () =>
      selectedCharIds
        .map((id) => characters.find((c) => c.id === id))
        .filter((c): c is CharacterCard => !!c && c.includeInContext !== false),
    [selectedCharIds, characters]
  );

  const handleSelectChip = (chip: string) => {
    setSelectedChip(chip);
    const match = templates.find((t) => t.category === chip || t.name.includes(chip));
    if (match) {
      setInstruction(match.content);
    } else {
      setInstruction(`请为《${book.title}》执行【${chip}】创作任务，目标约 {{字数}} 字。`);
    }
  };

  const parsedTemp = parseOptionalNumber(tempStr);
  const parsedTopP = parseOptionalNumber(topPStr);
  const parsedMaxTokens = parseOptionalNumber(maxTokensStr);
  const parsedCtxLen = parseOptionalNumber(ctxLenStr);

  const contextPreview = useMemo(
    () =>
      buildNovelContext({
        book,
        chapters: bookChapters,
        currentChapter,
        characters,
        worldBooks,
        aiPersona,
        writingStyle: selectedStyle,
        selectedCharacterIds: selectedCharIds,
        featuredCharacterIds: selectedCharIds,
        characterInjectMode: settings.characterInjectMode,
        contextLengthChars: parsedCtxLen,
        instruction: instruction || '续写正文',
        targetWords,
      }),
    [
      aiPersona,
      book,
      bookChapters,
      characters,
      currentChapter,
      instruction,
      parsedCtxLen,
      selectedCharIds,
      selectedStyle,
      settings.characterInjectMode,
      targetWords,
      worldBooks,
    ]
  );

  const activePresetObj = selectedProfile?.presets?.find((x) => x.id === selectedPresetId);

  const handleGenerate = async () => {
    if (!selectedProfile) {
      showToast('请先配置可用的 API 档案');
      onOpenApiConfig();
      return;
    }
    const model = selectedModel.trim() || selectedProfile.defaultModel || selectedProfile.models[0];
    if (!model) {
      showToast('请先填写或选择模型名称');
      return;
    }
    if (!instruction.trim()) {
      showToast('请输入创作指令');
      return;
    }

    if (contextPreview.highOverflowTop3 && contextPreview.highOverflowTop3.length > 0) {
      setOverflowModalOpen(true);
      return;
    }

    const bgSettings = settings.backgroundGen || DEFAULT_BG_GEN_SETTINGS;
    if (bgSettings.enabled && bgSettings.keepAliveMode === 'silent-audio') {
      startSilentAudioKeepAlive();
    }

    setErrorObj(null);
    setOutput('');
    setGenerating(true);

    const controller = new AbortController();
    abortRef.current = controller;

    let streamedText = '';
    try {
      const finalTextRaw = await streamChatCompletion({
        profile: selectedProfile,
        model,
        messages: contextPreview.messages,
        proxyPrefix,
        temperature: parsedTemp,
        topP: parsedTopP,
        maxTokens: parsedMaxTokens,
        signal: controller.signal,
        usageMeta: {
          actionType: selectedChip || 'AI 生成',
          presetName: activePresetObj?.name,
          injectedChars: contextPreview.injectedChars,
          personaMode: contextPreview.personaMode,
          onUsageSaved: (record) => {
            void addUsageRecord(record);
          },
        },
        callbacks: {
          onToken: (_delta, full) => {
            streamedText = full;
            setOutput(full);
          },
          onParamDowngraded: (paramName) => {
            showToast(`该模型不支持 ${paramName}，已自动忽略`);
          },
          onContextCompressed: () => {
            showToast('上下文超出模型窗口，已自动精简后重试');
          },
        },
      });
      const finalText = cleanGeneratedNovelText(finalTextRaw, currentChapter?.title);
      if (finalText && finalText !== finalTextRaw) {
        setOutput(finalText);
      }
      const wordsGen = countWords(finalText || finalTextRaw);
      if (wordsGen > 0) {
        await addGenerationLog({
          id: uid('log'),
          bookId: book.id,
          bookTitle: book.title,
          chapterId: currentChapter?.id,
          chapterTitle: currentChapter?.title,
          prompt: instruction.slice(0, 200),
          model,
          profileName: selectedProfile.name,
          styleName: selectedStyle?.name,
          outputPreview: (finalText || finalTextRaw).slice(0, 160),
          wordsGenerated: wordsGen,
          injectedCharacters: contextPreview.injectedCharacters,
          injectedContextText: contextPreview.injectedContextText,
          personaMode: contextPreview.personaMode,
          worldBookInjection: contextPreview.worldBookInjection,
          settingConflicts: contextPreview.settingConflicts,
          createdAt: Date.now(),
        });
      }
    } catch (err) {
      if (controller.signal.aborted && streamedText) {
        const wordsGen = countWords(streamedText);
        await addGenerationLog({
          id: uid('log'),
          bookId: book.id,
          bookTitle: book.title,
          chapterId: currentChapter?.id,
          chapterTitle: currentChapter?.title,
          prompt: instruction.slice(0, 200),
          model,
          profileName: selectedProfile.name,
          styleName: selectedStyle?.name,
          outputPreview: streamedText.slice(0, 160),
          wordsGenerated: wordsGen,
          injectedCharacters: contextPreview.injectedCharacters,
          injectedContextText: contextPreview.injectedContextText,
          personaMode: contextPreview.personaMode,
          worldBookInjection: contextPreview.worldBookInjection,
          settingConflicts: contextPreview.settingConflicts,
          createdAt: Date.now(),
        });
        showToast('已中断生成并保留已输出内容');
      } else if (err instanceof ApiRequestError) {
        setErrorObj(err);
      } else {
        setErrorObj(
          new ApiRequestError(err instanceof Error ? err.message : '生成失败', String(err))
        );
      }
    } finally {
      stopSilentAudioKeepAlive();
      setGenerating(false);
      abortRef.current = null;
    }
  };

  const filteredPickerChars = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return characters.filter((c) => {
      if (pickerPos !== 'all' && c.position !== pickerPos) return false;
      if (pickerMode !== 'all' && c.profileMode !== pickerMode) return false;
      if (q) {
        const hit =
          c.roleName.toLowerCase().includes(q) ||
          c.realName.toLowerCase().includes(q) ||
          c.identity.toLowerCase().includes(q) ||
          (c.tags || []).some((t) => t.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [characters, pickerPos, pickerMode, pickerSearch]);

  const linkedCountInBook = useMemo(
    () =>
      characters.filter(
        (c) => c.includeInContext !== false && (c.linkedBookIds || []).includes(book.id)
      ).length,
    [characters, book.id]
  );

  return (
    <>
      <BottomSheet
        open={open}
        onClose={() => {
          if (generating) abortRef.current?.abort();
          onClose();
        }}
        title="AI 创作工作台"
        maxHeightClass="max-h-[90vh]"
      >
        <div className="space-y-3.5 pb-2">
          {!selectedProfile && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenApiConfig();
              }}
              className="w-full px-3.5 py-2.5 rounded-[10px] border border-[var(--border-deep)] text-left text-[13px] text-[var(--text-1)] bg-[var(--surface-hover)]"
            >
              未配置 API，点击前往「API 配置」→
            </button>
          )}

          {/* 快捷指令 chips */}
          <div className="flex flex-wrap gap-1.5">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleSelectChip(chip)}
                className={`px-3 h-[30px] rounded-full text-[12px] border transition-colors ${
                  selectedChip === chip
                    ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)]'
                    : 'bg-[var(--surface)] text-[var(--text-2)] border-[var(--border-deep)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                {chip}
              </button>
            ))}
          </div>

          {/* 文风选择区（位于参与角色上方） */}
          <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Feather className="w-4 h-4 stroke-[1.5] text-[var(--text-1)] shrink-0" />
                <span className="text-[13px] font-semibold text-[var(--text-1)]">文风</span>
                {selectedStyle?.isDefault && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-2)] text-[10px] text-[var(--text-3)]">
                    默认
                  </span>
                )}
              </div>
              {onOpenStyles && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenStyles();
                  }}
                  className="inline-flex items-center gap-0.5 text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                >
                  <span>管理文风</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {styles.length === 0 ? (
              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-3)]">
                <span>暂无文风设定，将沿用自由文风</span>
                {onOpenStyles && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenStyles();
                    }}
                    className="px-3 h-[26px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[11px] font-medium"
                  >
                    新建文风
                  </button>
                )}
              </div>
            ) : (
              <select
                value={selectedStyleId}
                onChange={(e) => void handleStyleChange(e.target.value)}
                className="w-full h-[38px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
              >
                <option value="">不使用文风</option>
                {styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.isDefault ? '（默认）' : ''}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* 参与角色选择区（来自全局角色库） */}
          <div className="rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 stroke-[1.5] text-[var(--text-1)] shrink-0" />
                <span className="text-[13px] font-semibold text-[var(--text-1)]">参与角色</span>
                <span className="text-[12px] text-[var(--text-3)] tabular-nums">
                  共 {selectedCharactersList.length} 位已选
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onOpenCharacters && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCharacters();
                    }}
                    className="inline-flex items-center gap-0.5 text-[12px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                  >
                    <span>管理角色</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {characters.length === 0 ? (
              <div className="flex items-center justify-between gap-2 py-1 text-[12px] text-[var(--text-3)]">
                <span>全局角色库暂无角色</span>
                {onOpenCharacters && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCharacters();
                    }}
                    className="px-3 h-[28px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[11px] font-medium"
                  >
                    去创建第一个角色
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                  {selectedCharactersList.map((ch) => (
                    <span
                      key={ch.id}
                      className="inline-flex items-center gap-1.5 pl-1 pr-2 h-[30px] rounded-full bg-[var(--surface-2)] text-[12px] text-[var(--text-1)] shrink-0"
                    >
                      <span className="w-[22px] h-[22px] rounded-full overflow-hidden bg-[var(--surface)] border border-[var(--border-deep)] flex items-center justify-center shrink-0">
                        {ch.avatarImageId || ch.avatar ? (
                          <BlobImage
                            imageId={ch.avatarImageId}
                            srcFallback={ch.avatar}
                            variant="thumb"
                            alt={ch.roleName}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-[10px] font-semibold text-[var(--text-3)]">
                            {ch.roleName.slice(0, 1)}
                          </span>
                        )}
                      </span>
                      <span>{ch.roleName}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${ch.roleName}`}
                        onClick={() =>
                          updateSelectedChars(selectedCharIds.filter((id) => id !== ch.id))
                        }
                        className="text-[var(--text-3)] hover:text-[var(--text-1)]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}

                  <button
                    type="button"
                    onClick={() => {
                      setPickerDraftIds(selectedCharIds);
                      setPickerSearch('');
                      setCharPickerOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-3 h-[30px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-1)] hover:bg-[var(--surface-hover)] shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>选择角色</span>
                  </button>
                </div>

                {selectedCharactersList.length === 0 ? (
                  <p className="text-[11px] text-[var(--text-3)]">
                    未选择任何角色，本次生成将不注入角色设定
                  </p>
                ) : (
                  <div className="flex items-center justify-between pt-1 border-t border-[var(--divider)] text-[11px] text-[var(--text-3)]">
                    <span>角色注入方式</span>
                    <div className="inline-flex rounded-full bg-[var(--surface-2)] p-0.5">
                      {(
                        [
                          { value: 'detailed', label: '分条注入' },
                          { value: 'summary', label: '打包总览' },
                        ] as { value: CharacterInjectMode; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => updateSettings({ characterInjectMode: opt.value })}
                          className={`px-2.5 h-[22px] rounded-full text-[11px] transition-colors ${
                            settings.characterInjectMode === opt.value
                              ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                              : 'text-[var(--text-3)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value=""
              onChange={(e) => {
                const tpl = templates.find((t) => t.id === e.target.value);
                if (tpl) setInstruction(tpl.content);
              }}
              className="h-[38px] px-3 rounded-[10px] border border-[var(--border-deep)] text-[12px] text-[var(--text-2)] bg-[var(--surface)]"
            >
              <option value="">套用提示词模板...</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2 border border-[var(--border-deep)] rounded-[10px] px-3 h-[38px] bg-[var(--surface)]">
              <span className="text-[12px] text-[var(--text-3)] shrink-0">目标字数</span>
              <input
                type="number"
                step="200"
                min="100"
                value={targetWords}
                onChange={(e) => setTargetWords(Number(e.target.value) || 1000)}
                className="w-full text-[13px] text-[var(--text-1)] bg-transparent tabular-nums text-right"
              />
            </div>
          </div>

          <textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={3}
            placeholder="输入创作指令（支持 {{书名}} {{人物}} {{前文}} {{大纲}} {{字数}}）..."
            className="w-full p-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)] focus:border-[var(--ink)]"
          />

          {/* API 配置 · 参数预设与单次参数调整 */}
          {selectedProfile && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <select
                  value={`${selectedProfile.id}::${selectedPresetId}`}
                  onChange={(e) => {
                    const [pid, presetId = ''] = e.target.value.split('::');
                    setSelectedProfileId(pid);
                    const found = enabledProfiles.find((p) => p.id === pid);
                    applyProfileDefaults(found, presetId);
                  }}
                  className="flex-1 h-[38px] px-2.5 rounded-[10px] border border-[var(--border-deep)] text-[12px] text-[var(--text-1)] bg-[var(--surface)] truncate"
                >
                  {enabledProfiles.map((p) => (
                    <React.Fragment key={p.id}>
                      <option value={`${p.id}::`}>
                        {p.name} · 默认（{p.defaultModel || p.models[0] || '未设模型'}）
                      </option>
                      {(p.presets || []).map((pr) => (
                        <option key={pr.id} value={`${p.id}::${pr.id}`}>
                          {p.name} · {pr.name}（{pr.model}）
                        </option>
                      ))}
                    </React.Fragment>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setParamAdjustOpen((v) => !v)}
                  className={`px-3 h-[38px] rounded-[10px] border text-[12px] inline-flex items-center gap-1 shrink-0 ${
                    paramAdjustOpen
                      ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--on-ink)]'
                      : 'border-[var(--border-deep)] text-[var(--text-2)]'
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>调整参数</span>
                </button>
              </div>

              {paramAdjustOpen && (
                <div className="p-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface-hover)] space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-3)]">
                    <span>仅对本次生成生效，留空则不限制 / 不传递</span>
                    <button
                      type="button"
                      onClick={() => applyProfileDefaults(selectedProfile, selectedPresetId)}
                      className="text-[var(--text-1)] hover:opacity-70"
                    >
                      还原默认
                    </button>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-3)] mb-1">模型 ID</label>
                    <input
                      list="mielle-models-datalist"
                      value={selectedModel}
                      onChange={(e) => setSelectedModel(e.target.value)}
                      placeholder="模型名称"
                      className="w-full h-[36px] px-2.5 rounded-[8px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)]"
                    />
                    <datalist id="mielle-models-datalist">
                      {selectedProfile.models.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[var(--text-3)] mb-1">温度（留空默认）</label>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="2"
                        value={tempStr}
                        onChange={(e) => setTempStr(e.target.value)}
                        placeholder="留空不传"
                        className="w-full h-[34px] px-2.5 rounded-[8px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)] tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-3)] mb-1">Top P（留空默认）</label>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="1"
                        value={topPStr}
                        onChange={(e) => setTopPStr(e.target.value)}
                        placeholder="留空不传"
                        className="w-full h-[34px] px-2.5 rounded-[8px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)] tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-3)] mb-1">最大输出 Token</label>
                      <input
                        type="number"
                        step="256"
                        min="1"
                        value={maxTokensStr}
                        onChange={(e) => setMaxTokensStr(e.target.value)}
                        placeholder="不限制"
                        className="w-full h-[34px] px-2.5 rounded-[8px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)] tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-3)] mb-1">上下文截取字数</label>
                      <input
                        type="number"
                        step="500"
                        min="300"
                        value={ctxLenStr}
                        onChange={(e) => setCtxLenStr(e.target.value)}
                        placeholder="自动"
                        className="w-full h-[34px] px-2.5 rounded-[8px] border border-[var(--border-deep)] bg-[var(--surface)] text-[12px] text-[var(--text-1)] tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1 px-1">
            <div className="text-[11px] text-[var(--text-3)] flex items-center justify-between tabular-nums">
              <span>
                上下文约 {contextPreview.estimatedTokens} / {contextPreview.budget ?? '不限'} Tokens · 注入{' '}
                {contextPreview.injectedCharacters.length} 位角色
                {selectedStyle ? ` · ${selectedStyle.name}` : ''}
              </span>
            </div>
            <WorldBookInjectionFooter
              personaMode={contextPreview.personaMode}
              summary={contextPreview.worldBookInjection}
              settingConflicts={contextPreview.settingConflicts}
              compressedNotice={contextPreview.compressedNotice}
              compact
            />
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={generating}
              onClick={handleGenerate}
              className="flex-1 h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold disabled:opacity-40"
            >
              {generating ? '正在流式生成...' : '开始生成'}
            </button>
            {generating && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="px-4 h-[44px] rounded-full border border-[var(--ink)] text-[var(--text-1)] text-[13px] font-semibold flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>中断</span>
              </button>
            )}
          </div>

          {errorObj && (
            <AiErrorCard
              error={errorObj}
              hasPartialOutput={Boolean(output.trim())}
              onRetry={() => void handleGenerate()}
              onOpenApiConfig={() => {
                onClose();
                onOpenApiConfig();
              }}
              compact
            />
          )}

          {(output || generating) && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface-hover)] max-h-[240px] overflow-y-auto text-[14px] leading-[1.8] text-[var(--text-2)] whitespace-pre-wrap">
                {output || '正在等待模型首字响应...'}
              </div>

              {!generating && output.trim() && (
                <div className="flex flex-wrap gap-2">
                  {onApplyToChapter && currentChapter && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onApplyToChapter(output, 'append');
                          onClose();
                        }}
                        className="flex-1 h-[40px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
                      >
                        追加到当前章
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onApplyToChapter(output, 'replace');
                          onClose();
                        }}
                        className="px-4 h-[40px] rounded-full border border-[var(--border-deep)] text-[13px] text-[var(--text-2)]"
                      >
                        替换当前章
                      </button>
                    </>
                  )}

                  {selectedChip === '世界观' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await saveBook({
                          ...book,
                          settings: { ...book.settings, worldview: output.trim() },
                          updatedAt: Date.now(),
                        });
                        showToast('已写入作品世界观设定');
                        onClose();
                      }}
                      className="px-3.5 h-[40px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)]"
                    >
                      设为世界观
                    </button>
                  )}

                  {selectedChip === '人物卡' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const nameMatch = output.match(/(?:姓名|角色名)[：:]\s*([^\n\r]+)/);
                        const rName = nameMatch ? nameMatch[1].trim().slice(0, 20) : '新角色';
                        const fields = createDefaultDetailFields({ background: output.trim() });
                        await saveCharacter({
                          id: uid('char'),
                          linkedBookIds: [book.id],
                          profileMode: 'detail',
                          detailFields: fields,
                          freeText: '',
                          tags: [],
                          includeInContext: true,
                          summaryCache: computeSummaryCache(fields),
                          roleName: rName,
                          realName: rName,
                          aliases: [],
                          position: '配角',
                          gender: '',
                          age: '',
                          identity: '',
                          traits: [],
                          appearance: '',
                          motivation: '',
                          background: output.trim(),
                          speechStyle: '',
                          secret: '',
                          relations: [],
                          createdAt: Date.now(),
                          updatedAt: Date.now(),
                        });
                        showToast('已保存至全局角色库');
                        onClose();
                      }}
                      className="px-3.5 h-[40px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)]"
                    >
                      存为人物卡
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={async () => {
                      await saveBook({
                        ...book,
                        rollingSummary: output.trim(),
                        updatedAt: Date.now(),
                      });
                      showToast('已更新前文滚动摘要');
                    }}
                    className="px-3.5 h-[40px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-3)]"
                  >
                    存为滚动摘要
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* 全局角色多选抽屉 */}
      <BottomSheet
        open={charPickerOpen}
        onClose={() => setCharPickerOpen(false)}
        title="选择参与角色"
        maxHeightClass="max-h-[86vh]"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-3)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.target.value)}
              placeholder="搜索角色名 / 姓名 / 标签"
              className="w-full h-[40px] pl-9 pr-3.5 rounded-full bg-[var(--surface-2)] text-[13px] text-[var(--text-1)]"
            />
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2.5 text-[12px]">
              {POSITIONS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPickerPos(p)}
                  className={
                    pickerPos === p ? 'font-semibold text-[var(--text-1)]' : 'text-[var(--text-3)]'
                  }
                >
                  {p === 'all' ? '全部' : p}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-full bg-[var(--surface-2)] p-0.5 text-[11px]">
              {(
                [
                  { value: 'all', label: '全部' },
                  { value: 'detail', label: '详细' },
                  { value: 'free', label: '笼统' },
                ] as const
              ).map((m) => (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => setPickerMode(m.value)}
                  className={`px-2 py-0.5 rounded-full ${
                    pickerMode === m.value
                      ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                      : 'text-[var(--text-3)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-[12px] text-[var(--text-3)]">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  const ids = filteredPickerChars
                    .filter((c) => c.includeInContext !== false)
                    .map((c) => c.id);
                  setPickerDraftIds(Array.from(new Set([...pickerDraftIds, ...ids])));
                }}
                className="text-[var(--text-1)] hover:opacity-70"
              >
                全选当前
              </button>
              {linkedCountInBook > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const bookIds = characters
                      .filter(
                        (c) =>
                          c.includeInContext !== false && (c.linkedBookIds || []).includes(book.id)
                      )
                      .map((c) => c.id);
                    setPickerDraftIds(Array.from(new Set([...pickerDraftIds, ...bookIds])));
                  }}
                  className="text-[var(--text-1)] hover:opacity-70"
                >
                  选本书常用（{linkedCountInBook}）
                </button>
              )}
              <button
                type="button"
                onClick={() => setPickerDraftIds([])}
                className="hover:text-[var(--text-1)]"
              >
                清空
              </button>
            </div>
            <span className="tabular-nums">已选 {pickerDraftIds.length} 位</span>
          </div>

          <div className="max-h-[42vh] overflow-y-auto space-y-2 pr-0.5">
            {filteredPickerChars.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-3)]">没有匹配的角色</div>
            ) : (
              filteredPickerChars.map((c) => {
                const disabled = c.includeInContext === false;
                const checked = pickerDraftIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      setPickerDraftIds((prev) =>
                        checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                      )
                    }
                    className={`w-full p-2.5 rounded-[12px] border text-left flex items-center gap-3 transition-colors ${
                      disabled
                        ? 'opacity-45 border-[var(--divider)] bg-[var(--surface-hover)] cursor-not-allowed'
                        : checked
                        ? 'border-[var(--ink)] bg-[var(--surface-hover)]'
                        : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <div className="w-[38px] h-[38px] rounded-full bg-[var(--surface-2)] overflow-hidden flex items-center justify-center shrink-0">
                      {c.avatarImageId || c.avatar ? (
                        <BlobImage
                          imageId={c.avatarImageId}
                          srcFallback={c.avatar}
                          variant="thumb"
                          alt={c.roleName}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-[14px] font-semibold text-[var(--text-3)]">
                          {c.roleName.slice(0, 1)}
                        </span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[14px] font-semibold text-[var(--text-1)] truncate">
                          {c.roleName}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-2)] text-[10px] text-[var(--text-3)]">
                          {c.position}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-2)] text-[10px] text-[var(--text-3)]">
                          {c.profileMode === 'free' ? '笼统' : '详细'}
                        </span>
                        {disabled && (
                          <span className="text-[10px] text-[var(--text-4)]">已停用生成</span>
                        )}
                      </div>
                      <div className="text-[12px] text-[var(--text-3)] truncate">
                        {[c.realName, c.identity, ...(c.tags || [])].filter(Boolean).join(' · ') ||
                          '暂无简介'}
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--on-ink)]'
                          : 'border-[var(--border-deep)] bg-[var(--surface)]'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 stroke-[2.5]" />}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              updateSelectedChars(pickerDraftIds);
              setCharPickerOpen(false);
            }}
            className="w-full h-[46px] rounded-[23px] bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            确定（{pickerDraftIds.length}）
          </button>
        </div>
      </BottomSheet>

      <WorldBookOverflowModal
        open={overflowModalOpen}
        items={contextPreview.highOverflowTop3 || []}
        onClose={() => setOverflowModalOpen(false)}
        onJumpToEntry={
          onJumpToWorldBookEntry
            ? (wbId, entryId) => {
                setOverflowModalOpen(false);
                onClose();
                onJumpToWorldBookEntry(wbId, entryId);
              }
            : undefined
        }
      />
    </>
  );
};
