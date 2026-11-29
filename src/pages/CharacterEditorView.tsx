import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GripVertical,
  Plus,
  Shuffle,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { AiErrorCard } from '../components/ui/AiErrorCard';
import { BlobImage } from '../components/ui/BlobImage';
import { BottomSheet, ConfirmDialog, SegmentedControl } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { computeSummaryCache, createDefaultDetailFields, dbApi } from '../db/indexedDb';
import { ApiRequestError, estimateTokensLocal, streamChatCompletion } from '../services/aiClient';
import {
  CharacterCard,
  CharacterDetailField,
  CharacterPosition,
  CharacterProfileMode,
  CharacterRelation,
} from '../types/models';
import { countWords, uid } from '../utils/format';
import { processAndSaveImage } from '../utils/image';

interface CharacterEditorViewProps {
  initialCharacter?: CharacterCard;
  defaultBookId?: string;
  onBack: () => void;
  onOpenApiConfig: () => void;
}

const PRESET_AVATARS: string[] = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#F2F2F3"/><circle cx="44" cy="34" r="14" fill="#6E6E76"/><path d="M18 82c2-16 14-24 26-24s24 8 26 24" fill="#6E6E76"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#18181B"/><circle cx="44" cy="34" r="13" fill="#E8E8EA"/><path d="M20 82c3-15 13-22 24-22s21 7 24 22" fill="#E8E8EA"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#EBEBED"/><polygon points="44,16 68,66 20,66" fill="none" stroke="#2A2A2E" stroke-width="2.5"/><circle cx="44" cy="48" r="8" fill="#2A2A2E"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#2A2A2E"/><circle cx="44" cy="44" r="24" fill="none" stroke="#D8D8DC" stroke-width="2"/><circle cx="44" cy="44" r="9" fill="#FFFFFF"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#F7F7F8"/><rect x="24" y="24" width="40" height="40" rx="8" fill="none" stroke="#111113" stroke-width="2"/><line x1="24" y1="64" x2="64" y2="24" stroke="#9C9CA3" stroke-width="1.5"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#DFDFE3"/><path d="M44 18 L66 44 L44 70 L22 44 Z" fill="#2A2A2E"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#FFFFFF"/><circle cx="44" cy="36" r="14" fill="none" stroke="#111113" stroke-width="2"/><path d="M22 76c4-14 12-20 22-20s18 6 22 20" fill="none" stroke="#111113" stroke-width="2"/></svg>`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 88 88"><rect width="88" height="88" fill="#111113"/><path d="M22 28 H66 M22 44 H66 M22 60 H50" stroke="#E8E8EA" stroke-width="3" stroke-linecap="round"/></svg>`,
].map((svg) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);

const FREE_SAMPLE_TEMPLATE = `【性格】外表冷淡疏离，遇事极度克制，但对认定的人非常护短。
【外貌】身高约一米八三，左腕有一道旧刀疤，习惯穿深灰长风衣。
【核心动机】追查十年前实验室失火的真相，阻止幕后组织重启项目。
【说话方式】句式简短、不讲废话，偶尔带点冷幽默，绝不用感叹号。
【经历与暗线】曾是前线调查员，五年前因线人暴露被迫隐退；实则是关键证物的最后保管人。`;

interface AiProposalItem {
  id: string;
  label: string;
  content: string;
  checked: boolean;
}

function parseAiDetailSections(raw: string): AiProposalItem[] {
  const lines = raw.split(/\r?\n/);
  const items: { label: string; lines: string[] }[] = [];
  let curr: { label: string; lines: string[] } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const bracketMatch = trimmed.match(/^【([^】]+)】[：:]?\s*(.*)$/);
    const colonMatch = !bracketMatch ? trimmed.match(/^([^\s：:]{2,12})[：:]\s*(.+)$/) : null;
    if (bracketMatch) {
      curr = { label: bracketMatch[1].trim(), lines: bracketMatch[2] ? [bracketMatch[2].trim()] : [] };
      items.push(curr);
    } else if (colonMatch) {
      curr = { label: colonMatch[1].trim(), lines: [colonMatch[2].trim()] };
      items.push(curr);
    } else if (curr) {
      curr.lines.push(trimmed);
    }
  }

  return items
    .map((item, idx) => ({
      id: `prop_${idx}`,
      label: item.label,
      content: item.lines.join('\n').trim(),
      checked: true,
    }))
    .filter((item) => item.content.length > 0);
}

export const CharacterEditorView: React.FC<CharacterEditorViewProps> = ({
  initialCharacter,
  defaultBookId,
  onBack,
  onOpenApiConfig,
}) => {
  const {
    books,
    characters,
    activeApiProfile,
    proxyPrefix,
    saveCharacter,
    deleteCharacter,
    showToast,
  } = useApp();

  const isEditing = Boolean(initialCharacter);
  const [scrolled, setScrolled] = useState(false);

  const [linkedBookIds, setLinkedBookIds] = useState<string[]>(
    initialCharacter?.linkedBookIds ?? (defaultBookId ? [defaultBookId] : [])
  );
  const [profileMode, setProfileMode] = useState<CharacterProfileMode>(
    initialCharacter?.profileMode || 'detail'
  );
  const [detailFields, setDetailFields] = useState<CharacterDetailField[]>(() =>
    initialCharacter?.detailFields && initialCharacter.detailFields.length > 0
      ? [...initialCharacter.detailFields].sort((a, b) => a.order - b.order)
      : createDefaultDetailFields()
  );
  const [freeText, setFreeText] = useState<string>(initialCharacter?.freeText || '');
  const [tags, setTags] = useState<string[]>(initialCharacter?.tags || []);
  const [tagDraft, setTagDraft] = useState('');
  const [includeInContext, setIncludeInContext] = useState<boolean>(
    initialCharacter?.includeInContext ?? true
  );

  const [roleName, setRoleName] = useState(initialCharacter?.roleName || '');
  const [realName, setRealName] = useState(initialCharacter?.realName || '');
  const [aliases, setAliases] = useState<string[]>(initialCharacter?.aliases || []);
  const [aliasDraft, setAliasDraft] = useState('');
  const [avatarImageId, setAvatarImageId] = useState<string | undefined>(
    initialCharacter?.avatarImageId
  );
  const [avatar, setAvatar] = useState<string | undefined>(initialCharacter?.avatar);
  const [position, setPosition] = useState<CharacterPosition>(initialCharacter?.position || '配角');
  const [gender, setGender] = useState(initialCharacter?.gender || '');
  const [age, setAge] = useState(initialCharacter?.age || '');
  const [identity, setIdentity] = useState(initialCharacter?.identity || '');
  const [relations, setRelations] = useState<CharacterRelation[]>(initialCharacter?.relations || []);
  const [dirty, setDirty] = useState(!isEditing);

  const [bookPickerOpen, setBookPickerOpen] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmToFreeOpen, setConfirmToFreeOpen] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  // AI 补全 / 拆分状态
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiRawStream, setAiRawStream] = useState('');
  const [aiProposals, setAiProposals] = useState<AiProposalItem[]>([]);
  const [aiProposalMode, setAiProposalMode] = useState<'complete' | 'split'>('complete');
  const [aiError, setAiError] = useState<ApiRequestError | null>(null);
  const lastAiArgsRef = useRef<{ mode: 'complete' | 'split'; singleLabel?: string }>({
    mode: 'complete',
  });
  const abortRef = useRef<AbortController | null>(null);

  const markDirty = () => setDirty(true);

  const summaryPreview = useMemo(() => computeSummaryCache(detailFields), [detailFields]);

  const otherCharacters = useMemo(
    () => characters.filter((c) => c.id !== initialCharacter?.id),
    [characters, initialCharacter?.id]
  );

  const incomingRelationHints = useMemo(() => {
    if (!initialCharacter) return [];
    const hints: { sourceChar: CharacterCard; relation: string }[] = [];
    for (const other of otherCharacters) {
      for (const rel of other.relations || []) {
        if (rel.targetId === initialCharacter.id && rel.relation.trim()) {
          if (!relations.some((r) => r.targetId === other.id)) {
            hints.push({ sourceChar: other, relation: rel.relation });
          }
        }
      }
    }
    return hints;
  }, [initialCharacter, otherCharacters, relations]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const stored = await processAndSaveImage(file, 'avatar');
      const prevId = avatarImageId;
      setAvatarImageId(stored.id);
      setAvatar(undefined);
      markDirty();
      if (prevId && prevId !== initialCharacter?.avatarImageId) {
        void dbApi.deleteImageIfUnreferenced(prevId);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '头像处理失败');
    }
  };

  const handleRandomAvatar = () => {
    const idx = Math.floor(Math.random() * PRESET_AVATARS.length);
    if (avatarImageId && avatarImageId !== initialCharacter?.avatarImageId) {
      void dbApi.deleteImageIfUnreferenced(avatarImageId);
    }
    setAvatarImageId(undefined);
    setAvatar(PRESET_AVATARS[idx]);
    markDirty();
  };

  const reorderFields = (from: number, to: number) => {
    if (from === to || to < 0 || to >= detailFields.length) return;
    const copy = [...detailFields];
    const [moved] = copy.splice(from, 1);
    copy.splice(to, 0, moved);
    setDetailFields(copy.map((f, idx) => ({ ...f, order: idx })));
    markDirty();
  };

  const buildPayload = (overrideId?: string, overrideRoleName?: string): CharacterCard => {
    const now = Date.now();
    const orderedFields = detailFields.map((f, idx) => ({ ...f, order: idx }));
    const traitField = orderedFields.find((f) => f.label.includes('性格'));
    const traits = traitField
      ? traitField.value
          .split(/[,，、\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const getVal = (kw: string) =>
      orderedFields.find((f) => f.label.includes(kw))?.value.trim() || '';

    return {
      id: overrideId || initialCharacter?.id || uid('char'),
      linkedBookIds,
      profileMode,
      detailFields: orderedFields,
      freeText,
      tags,
      includeInContext,
      summaryCache: computeSummaryCache(orderedFields),
      roleName: (overrideRoleName ?? roleName).trim(),
      realName: realName.trim(),
      aliases,
      avatarImageId,
      avatar,
      position,
      gender: gender.trim(),
      age: age.trim(),
      identity: identity.trim(),
      traits,
      appearance: getVal('外貌'),
      motivation: getVal('动机'),
      background: getVal('背景'),
      speechStyle: getVal('语言'),
      secret: getVal('秘密') || getVal('伏笔'),
      relations: relations.filter((r) => r.targetId && r.relation.trim()),
      createdAt: overrideId ? now : initialCharacter?.createdAt || now,
      updatedAt: now,
    };
  };

  const handleSave = async () => {
    if (!roleName.trim()) {
      showToast('请填写角色名');
      return;
    }
    await saveCharacter(buildPayload());
    setDirty(false);
    showToast('角色设定已保存');
    onBack();
  };

  const handleDuplicate = async () => {
    await saveCharacter(buildPayload(uid('char'), `${roleName.trim() || '角色'} 副本`));
    showToast('已复制为新角色');
    onBack();
  };

  const executeConvertDetailToFree = () => {
    const parts = detailFields
      .filter((f) => f.label.trim() && f.value.trim())
      .map((f) => `${f.label.trim()}：${f.value.trim()}`);
    if (parts.length === 0) {
      showToast('详细字段暂无可汇总内容');
      setConfirmToFreeOpen(false);
      return;
    }
    const header = `${roleName || '该角色'}${realName ? `（${realName}）` : ''}，定位为${position}${
      identity ? `，身份是${identity}` : ''
    }。`;
    setFreeText(`${header}\n${parts.join('\n')}`);
    setProfileMode('free');
    markDirty();
    setConfirmToFreeOpen(false);
    showToast('已汇总写入笼统模式文本');
  };

  const runAiAssist = async (mode: 'complete' | 'split', singleLabel?: string) => {
    if (!activeApiProfile) {
      showToast('请先配置 API');
      onOpenApiConfig();
      return;
    }
    if (mode === 'split' && !freeText.trim()) {
      showToast('请先在笼统文本框填写内容');
      return;
    }
    if (mode === 'complete' && !roleName.trim() && !realName.trim() && !identity.trim()) {
      showToast('请至少填写角色名、姓名或身份后再使用 AI 补全');
      return;
    }

    lastAiArgsRef.current = { mode, singleLabel };
    setAiError(null);
    setAiGenerating(true);
    setAiRawStream('');
    setAiProposalMode(mode);
    if (!singleLabel) setAiProposals([]);

    const linkedTitles = books
      .filter((b) => linkedBookIds.includes(b.id))
      .map((b) => `《${b.title}》`)
      .join('、');

    const prompt =
      mode === 'split'
        ? [
            `请将以下自由撰写的角色设定文本，结构化拆分为清晰的条目。`,
            `尽量归类为：【性格关键词】【外貌特征】【核心动机】【背景故事】【语言风格】【秘密伏笔】等标题，若原文本包含额外信息可新增合适标题（如【习惯动作】【弱点】）。`,
            `严格按「【标题】内容」格式分段输出，不要多余解释。`,
            `\n原设定文本：\n${freeText}`,
          ].join('\n')
        : [
            `请为小说角色补全立体人设档案${linkedTitles ? `（关联作品：${linkedTitles}）` : ''}。`,
            `角色名：${roleName || '待定'}`,
            `姓名：${realName || '待定'}`,
            `定位：${position}`,
            `身份/职业：${identity || '待定'}`,
            gender || age ? `性别年龄：${gender} ${age}` : '',
            '',
            singleLabel
              ? `请仅重新生成【${singleLabel}】这一项，严格以【${singleLabel}】开头输出。`
              : `请严格按以下标题分段输出（不要寒暄）：\n【性格关键词】3-5个词，用顿号分隔\n【外貌特征】\n【核心动机】\n【背景故事】\n【语言风格】\n【秘密伏笔】`,
          ]
            .filter(Boolean)
            .join('\n');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const full = await streamChatCompletion({
        profile: activeApiProfile,
        model: activeApiProfile.defaultModel || activeApiProfile.models[0],
        messages: [
          {
            role: 'system',
            content: '你是专业小说人设策划师，擅长塑造立体、有反差感与戏剧张力的角色。',
          },
          { role: 'user', content: prompt },
        ],
        proxyPrefix,
        signal: controller.signal,
        usageMeta: {
          actionType: mode === 'split' ? '角色拆分字段' : 'AI 补全人设',
          injectedChars: prompt.length,
        },
        callbacks: {
          onToken: (_d, txt) => setAiRawStream(txt),
          onParamDowngraded: (p) => showToast(`该模型不支持 ${p}，已自动忽略`),
          onContextCompressed: () => showToast('上下文超出模型窗口，已自动精简后重试'),
        },
      });
      const parsed = parseAiDetailSections(full);
      if (singleLabel) {
        const one = parsed[0];
        if (one) {
          setAiProposals((prev) =>
            prev.map((p) => (p.label === singleLabel ? { ...p, content: one.content } : p))
          );
        }
      } else {
        setAiProposals(parsed);
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setAiError(err);
      } else {
        setAiError(new ApiRequestError(err instanceof Error ? err.message : '生成失败', String(err)));
      }
    } finally {
      setAiGenerating(false);
      abortRef.current = null;
    }
  };

  const applySingleProposal = (item: AiProposalItem) => {
    setDetailFields((prev) => {
      const idx = prev.findIndex((f) => f.label.trim() === item.label.trim());
      if (idx >= 0) {
        return prev.map((f, i) => (i === idx ? { ...f, value: item.content } : f));
      }
      return [
        ...prev,
        { id: uid('fld'), label: item.label, value: item.content, order: prev.length },
      ];
    });
    markDirty();
    setAiProposals((prev) => prev.filter((p) => p.id !== item.id));
    showToast(`已采用「${item.label}」`);
  };

  const applyCheckedSplitProposals = () => {
    const selected = aiProposals.filter((p) => p.checked);
    if (selected.length === 0) {
      showToast('请至少勾选一条要采用的字段');
      return;
    }
    setDetailFields((prev) => {
      const next = [...prev];
      for (const item of selected) {
        const idx = next.findIndex((f) => f.label.trim() === item.label.trim());
        if (idx >= 0) {
          next[idx] = { ...next[idx], value: item.content };
        } else {
          next.push({ id: uid('fld'), label: item.label, value: item.content, order: next.length });
        }
      }
      return next.map((f, i) => ({ ...f, order: i }));
    });
    setProfileMode('detail');
    setAiProposals([]);
    markDirty();
    showToast(`已将 ${selected.length} 项写入详细字段`);
  };

  const initialChar = (roleName || realName || '角').slice(0, 1);

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-transparent">
      <SubPageTopBar
        title={isEditing ? roleName || '编辑角色' : '新建角色'}
        onBack={onBack}
        scrolled={scrolled}
        rightAction="custom"
        rightNode={
          <button
            type="button"
            onClick={handleSave}
            className={`text-[15px] font-semibold px-2 py-1 ${
              dirty ? 'text-[var(--text-1)]' : 'text-[var(--text-4)]'
            }`}
          >
            保存
          </button>
        }
      />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain pb-[calc(64px+env(safe-area-inset-bottom))]"
      >
        <div className="max-w-[720px] mx-auto px-[16px] pt-5 space-y-5">
          {/* 1. 头像区 */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-5 flex flex-col items-center gap-3">
            <label className="w-[88px] h-[88px] rounded-full bg-[var(--surface-2)] border border-[var(--border-deep)] overflow-hidden flex items-center justify-center cursor-pointer hover:opacity-90">
              {avatarImageId || avatar ? (
                <BlobImage
                  imageId={avatarImageId}
                  srcFallback={avatar}
                  variant="full"
                  alt={roleName || '角色头像'}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-[28px] font-bold text-[var(--text-3)]">{initialChar}</span>
              )}
              <input type="file" accept="image/*" onChange={handleAvatarUpload} className="hidden" />
            </label>

            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={handleRandomAvatar}
                className="inline-flex items-center gap-1.5 px-3.5 h-[34px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-hover)]"
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>随机默认头像</span>
              </button>
            </div>
          </div>

          {/* 2. 人设模式分段控件 */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] text-[var(--text-3)]">人设模式</span>
              <span className="text-[11px] text-[var(--text-4)]">
                两种模式数据各自保留，切换不会覆盖内容
              </span>
            </div>
            <SegmentedControl
              options={[
                { value: 'detail' as CharacterProfileMode, label: '详细' },
                { value: 'free' as CharacterProfileMode, label: '笼统' },
              ]}
              value={profileMode}
              onChange={(val) => {
                setProfileMode(val);
                markDirty();
              }}
            />
          </div>

          {/* 3. 名称字段 */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-4">
            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">角色名</label>
              <input
                value={roleName}
                onChange={(e) => {
                  setRoleName(e.target.value);
                  markDirty();
                }}
                placeholder="例如：阿序"
                className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[16px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
              <p className="mt-1 text-[12px] text-[var(--text-4)]">
                正文与 AI 生成时使用的代称，如&quot;阿序&quot;&quot;老K&quot;
              </p>
            </div>

            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">姓名</label>
              <input
                value={realName}
                onChange={(e) => {
                  setRealName(e.target.value);
                  markDirty();
                }}
                placeholder="例如：沈知白"
                className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[15px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
              <p className="mt-1 text-[12px] text-[var(--text-4)]">角色全名，如&quot;沈知白&quot;</p>
            </div>

            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">别名（输入后回车添加）</label>
              <input
                value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const val = aliasDraft.trim();
                    if (val && !aliases.includes(val)) {
                      setAliases([...aliases, val]);
                      setAliasDraft('');
                      markDirty();
                    }
                  }
                }}
                placeholder="输入绰号或化名后按 Enter"
                className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
              {aliases.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {aliases.map((al) => (
                    <span
                      key={al}
                      className="inline-flex items-center gap-1 px-2.5 h-[26px] rounded-full bg-[var(--surface-2)] text-[12px] text-[var(--text-2)]"
                    >
                      <span>{al}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setAliases(aliases.filter((x) => x !== al));
                          markDirty();
                        }}
                        className="text-[var(--text-3)] hover:text-[var(--text-1)]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 4. 基础设定 */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-4">
            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">
                关联书籍（可选，可多选）
              </label>
              <button
                type="button"
                onClick={() => setBookPickerOpen(true)}
                className="w-full min-h-[46px] px-3.5 py-2 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] flex items-center justify-between text-left"
              >
                <span className="text-[14px] text-[var(--text-1)] truncate">
                  {linkedBookIds.length === 0
                    ? '未关联书籍（全局通用）'
                    : books
                        .filter((b) => linkedBookIds.includes(b.id))
                        .map((b) => b.title)
                        .join('、') || `已选 ${linkedBookIds.length} 本`}
                </span>
                <ChevronDown className="w-4 h-4 text-[var(--text-3)] shrink-0 ml-2" />
              </button>
              <p className="mt-1 text-[12px] text-[var(--text-4)]">仅用于分类与筛选，不关联也能正常使用</p>
            </div>

            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">角色定位</label>
              <SegmentedControl
                options={[
                  { value: '主角', label: '主角' },
                  { value: '配角', label: '配角' },
                  { value: '反派', label: '反派' },
                  { value: '路人', label: '路人' },
                ]}
                value={position}
                onChange={(val) => {
                  setPosition(val);
                  markDirty();
                }}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[13px] text-[var(--text-3)] mb-1.5">性别</label>
                <input
                  value={gender}
                  onChange={(e) => {
                    setGender(e.target.value);
                    markDirty();
                  }}
                  placeholder="男 / 女 / 未知"
                  className="w-full h-[44px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
              </div>
              <div>
                <label className="block text-[13px] text-[var(--text-3)] mb-1.5">年龄</label>
                <input
                  value={age}
                  onChange={(e) => {
                    setAge(e.target.value);
                    markDirty();
                  }}
                  placeholder="如：24岁"
                  className="w-full h-[44px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">身份 / 职业</label>
              <input
                value={identity}
                onChange={(e) => {
                  setIdentity(e.target.value);
                  markDirty();
                }}
                placeholder="如：落魄剑修 / 某集团继承人"
                className="w-full h-[46px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
            </div>

            <div>
              <label className="block text-[13px] text-[var(--text-3)] mb-1.5">
                标签（用于筛选分组，输入后回车添加）
              </label>
              <input
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const val = tagDraft.trim();
                    if (val && !tags.includes(val)) {
                      setTags([...tags, val]);
                      setTagDraft('');
                      markDirty();
                    }
                  }
                }}
                placeholder="如：都市、古风、主角团"
                className="w-full h-[44px] px-3.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] text-[var(--text-1)] focus:border-[var(--ink)]"
              />
              {tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {tags.map((tg) => (
                    <span
                      key={tg}
                      className="inline-flex items-center gap-1 px-2.5 h-[26px] rounded-full bg-[var(--surface-2)] text-[12px] text-[var(--text-2)]"
                    >
                      <span>{tg}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setTags(tags.filter((x) => x !== tg));
                          markDirty();
                        }}
                        className="text-[var(--text-3)] hover:text-[var(--text-1)]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 5. 双模式人设编辑主体 */}
          {profileMode === 'detail' ? (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <div className="text-[15px] font-bold text-[var(--text-1)]">详细人设字段</div>
                  <div className="text-[12px] text-[var(--text-3)]">
                    支持拖拽排序、修改字段名或新增自定义条目
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmToFreeOpen(true)}
                    className="px-3 h-[34px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-hover)]"
                  >
                    一键生成汇总
                  </button>
                  {aiGenerating ? (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="px-3.5 h-[34px] rounded-full border border-[var(--ink)] text-[12px] font-semibold text-[var(--text-1)] inline-flex items-center gap-1"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>中断</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => runAiAssist('complete')}
                      className="px-3.5 h-[34px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-semibold inline-flex items-center gap-1"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>AI 补全</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                {detailFields.map((fld, idx) => (
                  <div
                    key={fld.id}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null) reorderFields(dragIdx, idx);
                      setDragIdx(null);
                    }}
                    className="p-3 rounded-[12px] border border-[var(--border-deep)] bg-[var(--surface)] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <input
                        value={fld.label}
                        onChange={(e) => {
                          setDetailFields((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item))
                          );
                          markDirty();
                        }}
                        placeholder="字段名（如：战力等级 / 弱点）"
                        className="flex-1 h-[34px] px-2.5 rounded-[8px] bg-[var(--surface-2)] text-[14px] font-semibold text-[var(--text-1)] focus:bg-[var(--surface)] focus:border focus:border-[var(--ink)]"
                      />
                      <div className="flex items-center gap-1 shrink-0 text-[var(--text-3)]">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => reorderFields(idx, idx - 1)}
                          title="上移"
                          className="w-7 h-7 rounded flex items-center justify-center hover:text-[var(--text-1)] disabled:opacity-25"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === detailFields.length - 1}
                          onClick={() => reorderFields(idx, idx + 1)}
                          title="下移"
                          className="w-7 h-7 rounded flex items-center justify-center hover:text-[var(--text-1)] disabled:opacity-25"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <span
                          title="拖拽排序"
                          className="w-7 h-7 rounded flex items-center justify-center cursor-grab text-[var(--text-4)]"
                        >
                          <GripVertical className="w-4 h-4" />
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setDetailFields((prev) =>
                              prev
                                .filter((_, i) => i !== idx)
                                .map((item, i) => ({ ...item, order: i }))
                            );
                            markDirty();
                          }}
                          aria-label="删除字段"
                          className="w-7 h-7 rounded flex items-center justify-center hover:text-[var(--text-1)]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <textarea
                      value={fld.value}
                      onChange={(e) => {
                        setDetailFields((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                        );
                        markDirty();
                      }}
                      rows={fld.label.includes('背景') ? 4 : 2}
                      placeholder={`填写${fld.label || '该项'}内容...`}
                      className="w-full p-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] text-[14px] text-[var(--text-2)] leading-relaxed focus:border-[var(--ink)]"
                    />
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  setDetailFields((prev) => [
                    ...prev,
                    { id: uid('fld'), label: '', value: '', order: prev.length },
                  ]);
                  markDirty();
                }}
                className="text-[13px] font-semibold text-[var(--text-1)] inline-flex items-center gap-1 pt-1"
              >
                <Plus className="w-4 h-4" />
                <span>添加字段</span>
              </button>

              <div className="pt-3 border-t border-[var(--divider)]">
                <button
                  type="button"
                  onClick={() => setPreviewExpanded((v) => !v)}
                  className="w-full flex items-center justify-between text-[13px] text-[var(--text-3)]"
                >
                  <span>最终注入预览（AI 实际读取文本）</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${previewExpanded ? 'rotate-180' : ''}`}
                  />
                </button>
                {previewExpanded && (
                  <pre className="mt-2.5 p-3 rounded-[10px] bg-[var(--surface-hover)] border border-[var(--border)] text-[12px] text-[var(--text-2)] whitespace-pre-wrap leading-relaxed">
                    {summaryPreview || '暂无有效内容（空字段不会注入上下文）'}
                  </pre>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-[15px] font-bold text-[var(--text-1)]">笼统人设文本</div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFreeText(FREE_SAMPLE_TEMPLATE);
                      markDirty();
                      showToast('已填入占位示例（未保存，可自由修改）');
                    }}
                    className="px-3 h-[34px] rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)] hover:bg-[var(--surface-hover)]"
                  >
                    占位示例
                  </button>
                  {aiGenerating ? (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="px-3.5 h-[34px] rounded-full border border-[var(--ink)] text-[12px] font-semibold text-[var(--text-1)] inline-flex items-center gap-1"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>中断</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => runAiAssist('split')}
                      className="px-3.5 h-[34px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-semibold inline-flex items-center gap-1"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>用 AI 拆分字段</span>
                    </button>
                  )}
                </div>
              </div>

              <p className="text-[12px] text-[var(--text-3)]">
                把该角色的人设、说话方式、经历随意写在一起，AI 会整段读取
              </p>

              <textarea
                value={freeText}
                onChange={(e) => {
                  setFreeText(e.target.value);
                  markDirty();
                }}
                placeholder="在这里自由撰写角色小传、性格反差、口癖、关键经历..."
                className="w-full min-h-[320px] p-3.5 rounded-[12px] border border-[var(--border-deep)] bg-[var(--surface)] font-mono text-[13px] leading-[1.8] text-[var(--text-1)] resize-y focus:border-[var(--ink)]"
              />

              <div className="flex items-center justify-between text-[12px] text-[var(--text-3)] tabular-nums">
                <span>{countWords(freeText).toLocaleString('zh-CN')} 字</span>
                <span>预估 {estimateTokensLocal(freeText)} Tokens</span>
              </div>
            </div>
          )}

          {/* AI 流式反馈与候选采纳区 */}
          {(aiGenerating || aiError || aiProposals.length > 0) && (
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-3">
              {aiGenerating && (
                <div className="space-y-2">
                  <div className="h-[2px] w-full bg-[var(--divider)] overflow-hidden rounded-full">
                    <div className="h-full w-1/3 bg-[var(--ink)] animate-pulse" />
                  </div>
                  {aiRawStream && (
                    <div className="p-3 rounded-[10px] bg-[var(--surface-hover)] border border-[var(--border)] text-[12px] text-[var(--text-3)] whitespace-pre-wrap max-h-40 overflow-y-auto">
                      {aiRawStream}
                    </div>
                  )}
                </div>
              )}

              {aiError && (
                <AiErrorCard
                  error={aiError}
                  onRetry={() =>
                    void runAiAssist(lastAiArgsRef.current.mode, lastAiArgsRef.current.singleLabel)
                  }
                  onOpenApiConfig={onOpenApiConfig}
                  compact
                />
              )}

              {aiProposals.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--text-1)]">
                      {aiProposalMode === 'split'
                        ? 'AI 拆分结果（勾选要采用的字段）'
                        : 'AI 补全建议'}
                    </span>
                    {aiProposalMode === 'split' && (
                      <button
                        type="button"
                        onClick={applyCheckedSplitProposals}
                        className="px-3.5 h-[32px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-semibold"
                      >
                        采用所选字段
                      </button>
                    )}
                  </div>

                  {aiProposals.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-[12px] border border-[var(--border-deep)] bg-[var(--surface-hover)] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          {aiProposalMode === 'split' && (
                            <input
                              type="checkbox"
                              checked={item.checked}
                              onChange={(e) =>
                                setAiProposals((prev) =>
                                  prev.map((p) =>
                                    p.id === item.id ? { ...p, checked: e.target.checked } : p
                                  )
                                )
                              }
                              className="accent-[var(--ink)]"
                            />
                          )}
                          <span className="text-[12px] font-semibold text-[var(--text-1)]">{item.label}</span>
                        </label>

                        {aiProposalMode === 'complete' && (
                          <div className="flex items-center gap-3 text-[12px]">
                            <button
                              type="button"
                              onClick={() => applySingleProposal(item)}
                              className="font-semibold text-[var(--text-1)]"
                            >
                              采用
                            </button>
                            <button
                              type="button"
                              onClick={() => runAiAssist('complete', item.label)}
                              className="text-[var(--text-3)] hover:text-[var(--text-1)]"
                            >
                              重新生成
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setAiProposals((p) => p.filter((x) => x.id !== item.id))
                              }
                              className="text-[var(--text-4)]"
                            >
                              丢弃
                            </button>
                          </div>
                        )}
                      </div>
                      <p className="text-[13px] text-[var(--text-2)] whitespace-pre-wrap leading-relaxed">
                        {item.content}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 6. 人物关系 */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-3">
            <div className="text-[13px] text-[var(--text-3)]">人物关系</div>

            {relations.map((rel, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <select
                  value={rel.targetId}
                  onChange={(e) => {
                    const next = relations.map((r, i) =>
                      i === idx ? { ...r, targetId: e.target.value } : r
                    );
                    setRelations(next);
                    markDirty();
                  }}
                  className="w-[42%] h-[42px] px-2.5 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)]"
                >
                  <option value="">选择角色</option>
                  {otherCharacters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.roleName}
                    </option>
                  ))}
                </select>
                <input
                  value={rel.relation}
                  onChange={(e) => {
                    const next = relations.map((r, i) =>
                      i === idx ? { ...r, relation: e.target.value } : r
                    );
                    setRelations(next);
                    markDirty();
                  }}
                  placeholder="如：青梅竹马 / 师徒"
                  className="flex-1 h-[42px] px-3 rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-1)] focus:border-[var(--ink)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setRelations(relations.filter((_, i) => i !== idx));
                    markDirty();
                  }}
                  className="w-8 h-8 flex items-center justify-center text-[var(--text-3)] hover:text-[var(--text-1)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}

            {incomingRelationHints.length > 0 && (
              <div className="p-3 rounded-[10px] bg-[var(--surface-2)] space-y-1.5">
                <div className="text-[11px] text-[var(--text-3)]">
                  双向关系占位提示（未强制写入，可点击补充）：
                </div>
                {incomingRelationHints.map((h) => (
                  <div key={h.sourceChar.id} className="flex items-center justify-between text-[12px]">
                    <span className="text-[var(--text-2)]">
                      {h.sourceChar.roleName} 将本角色关联为「{h.relation}」
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRelations([
                          ...relations,
                          { targetId: h.sourceChar.id, relation: `${h.relation}（待补充称谓）` },
                        ]);
                        markDirty();
                      }}
                      className="text-[var(--text-1)] font-semibold"
                    >
                      + 采纳占位
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setRelations([
                  ...relations,
                  { targetId: otherCharacters[0]?.id || '', relation: '' },
                ]);
                markDirty();
              }}
              className="text-[13px] font-medium text-[var(--text-1)] inline-flex items-center gap-1 pt-1"
            >
              <Plus className="w-4 h-4" />
              <span>添加关系</span>
            </button>
          </div>

          {/* 7. 底部操作区 */}
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 flex items-center justify-between">
            <div>
              <div className="text-[14px] font-semibold text-[var(--text-1)]">参与 AI 生成</div>
              <div className="text-[12px] text-[var(--text-3)]">
                关闭后即使被选中也不会注入生成上下文
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={includeInContext}
              onClick={() => {
                setIncludeInContext((v) => !v);
                markDirty();
              }}
              className={`w-[46px] h-[26px] rounded-full p-0.5 transition-colors ${
                includeInContext ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
              }`}
            >
              <div
                className={`w-[22px] h-[22px] rounded-full bg-[var(--surface)] transition-transform ${
                  includeInContext ? 'translate-x-[20px]' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="space-y-3 pt-1">
            <button
              type="button"
              onClick={handleSave}
              className="w-full h-[50px] rounded-[25px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold hover:opacity-90"
            >
              保存
            </button>

            {isEditing && (
              <div className="flex items-center justify-center gap-6 pt-1">
                <button
                  type="button"
                  onClick={handleDuplicate}
                  className="text-[13px] text-[var(--text-2)] hover:text-[var(--text-1)]"
                >
                  复制为新角色
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteOpen(true)}
                  className="text-[13px] text-[var(--text-3)] hover:text-[var(--text-1)]"
                >
                  删除角色
                </button>
              </div>
            )}
          </div>
        </div>
      </main>

      <BottomSheet
        open={bookPickerOpen}
        onClose={() => setBookPickerOpen(false)}
        title="关联书籍（可选，可多选）"
      >
        {books.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-4)]">
            当前暂无书籍，不关联也可以保存角色
          </div>
        ) : (
          <div className="space-y-2">
            {books.map((b) => {
              const checked = linkedBookIds.includes(b.id);
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setLinkedBookIds((prev) =>
                      checked ? prev.filter((id) => id !== b.id) : [...prev, b.id]
                    );
                    markDirty();
                  }}
                  className={`w-full h-[46px] px-4 rounded-[12px] border flex items-center justify-between text-[14px] ${
                    checked
                      ? 'border-[var(--ink)] bg-[var(--surface-hover)] font-semibold text-[var(--text-1)]'
                      : 'border-[var(--border)] text-[var(--text-2)]'
                  }`}
                >
                  <span className="truncate">{b.title}</span>
                  <span className="text-[12px] text-[var(--text-3)]">
                    {checked ? '✓ 已关联' : '选择'}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={confirmToFreeOpen}
        title="一键生成汇总？"
        description="将根据当前详细字段拼接成自然段并覆盖笼统模式中的现有文本，详细字段本身仍会保留。确定继续吗？"
        confirmLabel="确认生成"
        onCancel={() => setConfirmToFreeOpen(false)}
        onConfirm={executeConvertDetailToFree}
      />

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="确认删除角色？"
        description="删除后该角色设定不可恢复，且不再注入 AI 生成上下文"
        confirmLabel="确认删除"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={async () => {
          if (initialCharacter) {
            await deleteCharacter(initialCharacter.id);
            setConfirmDeleteOpen(false);
            showToast('已删除角色');
            onBack();
          }
        }}
      />
    </div>
  );
};
