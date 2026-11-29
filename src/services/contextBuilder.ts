import { computeSummaryCache } from '../db/indexedDb';
import {
  AiPersonaMode,
  AiPersonaSetting,
  Book,
  Chapter,
  CharacterCard,
  CharacterInjectMode,
  CharacterPosition,
  InjectedCharacterSnapshot,
  WorldBook,
  WorldBookDepth,
  WorldBookInjectedEntryInfo,
  WorldBookInjectionSummary,
  WritingStyle,
} from '../types/models';
import { resolveAiPersonaPrompt } from '../utils/aiPersona';
import { WORLDBOOK_DEPTH_LABEL, WORLDBOOK_DEPTH_ORDER } from '../utils/worldbook';
import { ChatMessage } from './aiClient';

export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let ascii = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 127) cjk++;
    else ascii++;
  }
  return Math.ceil(cjk * 0.6 + ascii / 4);
}

export interface HighWorldBookOverflowItem {
  worldBookId: string;
  worldBookName: string;
  entryId: string;
  entryTitle: string;
  charCount: number;
}

export interface ContextBuildResult {
  messages: ChatMessage[];
  estimatedTokens: number;
  budget: number | null;
  injectedChars: number;
  compressedNotice?: string;
  injectedCharacters: InjectedCharacterSnapshot[];
  injectedContextText: string;
  personaMode: AiPersonaMode;
  worldBookInjection: WorldBookInjectionSummary;
  settingConflicts: string[];
  highOverflowTop3?: HighWorldBookOverflowItem[];
}

const TRIM_ORDER: CharacterPosition[] = ['路人', '配角', '反派'];
const MODEL_WINDOW_MAX_CHARS = 180000;

function getSingleCharacterText(
  c: CharacterCard,
  allChars: CharacterCard[],
  injectMode: CharacterInjectMode
): string {
  const relText = (c.relations || [])
    .map((r) => {
      const target = allChars.find((x) => x.id === r.targetId);
      return target ? `${target.roleName}(${r.relation})` : '';
    })
    .filter(Boolean)
    .join('、');

  const rawDetailText = c.summaryCache || computeSummaryCache(c.detailFields || []);

  if (injectMode === 'summary') {
    if (c.profileMode === 'free') {
      const clipped = (c.freeText || '').trim().slice(0, 140);
      return `- ${c.roleName}：${clipped || c.identity || '暂无设定'}`;
    }
    const coreLabels = ['性格', '外貌', '动机', '语言风格'];
    const sortedFields = [...(c.detailFields || [])]
      .filter((f) => f.label.trim() && f.value.trim())
      .sort((a, b) => a.order - b.order);
    const prioritized = sortedFields.filter((f) =>
      coreLabels.some((kw) => f.label.includes(kw))
    );
    const chosen = (prioritized.length > 0 ? prioritized : sortedFields).slice(0, 4);
    const digest = chosen.map((f) => `${f.label}:${f.value.trim()}`).join('；');
    return `- ${c.roleName}：${digest || c.identity || '暂无设定'}`;
  }

  const header = `【角色】${c.roleName}${c.realName ? `（${c.realName}）` : ''} [${c.position}${
    c.identity ? ` · ${c.identity}` : ''
  }]`;
  const body =
    c.profileMode === 'free'
      ? (c.freeText || '').trim()
      : rawDetailText;

  return [header, body, relText ? `人物关系：${relText}` : ''].filter(Boolean).join('\n');
}

interface ActiveWbEntry {
  worldBookId: string;
  worldBookName: string;
  entryId: string;
  entryTitle: string;
  content: string;
  depth: WorldBookDepth;
  trigger: 'always' | 'keyword';
  matchedKeywords: string[];
  wbIndex: number;
  entryOrder: number;
}

function formatWorldBookEntryBlock(item: ActiveWbEntry): string {
  const title = item.entryTitle || '未命名条目';
  return `【世界书 · ${item.worldBookName} · ${WORLDBOOK_DEPTH_LABEL[item.depth]}】${title}\n${item.content}`;
}

function detectSettingConflicts(book: Book, entries: ActiveWbEntry[]): string[] {
  const conflicts: string[] = [];
  if (entries.length === 0) return conflicts;

  const forbiddenList = (book.settings.forbiddenWords || '')
    .split(/[,，、;\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  const perspective = (book.settings.perspective || '').trim();
  const worldviewLower = [
    book.settings.worldview || '',
    book.storyCore || '',
    ...(book.customSettings || []).map((x) => `${x.title} ${x.content}`),
  ]
    .join('\n')
    .toLowerCase();

  for (const item of entries) {
    const title = item.entryTitle || '未命名条目';
    const text = `${title}\n${item.content}`;
    const lower = text.toLowerCase();

    for (const fw of forbiddenList) {
      if (lower.includes(fw.toLowerCase())) {
        conflicts.push(`设定冲突：世界书「${title}」与作品「禁忌词(${fw})」冲突`);
        break;
      }
    }

    if (perspective.includes('第一人称') && /必须.*第三人称|严格采用第三人称/.test(text)) {
      conflicts.push(`设定冲突：世界书「${title}」与作品「叙事人称(${perspective})」冲突`);
    } else if (perspective.includes('第三人称') && /必须.*第一人称|严格采用第一人称/.test(text)) {
      conflicts.push(`设定冲突：世界书「${title}」与作品「叙事人称(${perspective})」冲突`);
    }

    if (worldviewLower) {
      for (const cs of book.customSettings || []) {
        const csTitle = cs.title.trim();
        const csContent = cs.content.trim();
        if (csTitle.length >= 2 && lower.includes(csTitle.toLowerCase())) {
          const csNeg = /禁止|不可|不存在|严禁|不能/.test(csContent);
          const wbNeg = /禁止|不可|不存在|严禁|不能/.test(item.content);
          if (csNeg !== wbNeg && (csNeg || wbNeg)) {
            conflicts.push(`设定冲突：世界书「${title}」与作品自定义设定「${csTitle}」存在否定规则冲突`);
          }
        }
      }
    }
  }

  return Array.from(new Set(conflicts));
}

// 4 层上下文编排 + AI基础设定 + 世界书分级注入与严格优先级裁剪
export function buildNovelContext(params: {
  book: Book;
  chapters: Chapter[];
  currentChapter?: Chapter;
  characters: CharacterCard[];
  worldBooks?: WorldBook[];
  aiPersona?: AiPersonaSetting | null;
  writingStyle?: WritingStyle | null;
  selectedCharacterIds?: string[];
  featuredCharacterIds?: string[];
  characterInjectMode?: CharacterInjectMode;
  contextLengthChars?: number;
  instruction: string;
  targetWords?: number | null;
}): ContextBuildResult {
  const {
    book,
    chapters,
    currentChapter,
    characters,
    worldBooks = [],
    aiPersona,
    writingStyle,
    selectedCharacterIds,
    featuredCharacterIds,
    characterInjectMode = 'detailed',
    contextLengthChars,
    instruction,
    targetWords = book.chapterWordCount ?? book.settings.targetChapterWords ?? 2500,
  } = params;

  const manualBudget =
    typeof book.settings.tokenBudget === 'number' && Number.isFinite(book.settings.tokenBudget)
      ? Math.max(600, book.settings.tokenBudget)
      : null;
  const charBudgetLimit = manualBudget !== null ? manualBudget : MODEL_WINDOW_MAX_CHARS;

  const recentLimit =
    typeof contextLengthChars === 'number' && contextLengthChars > 0
      ? contextLengthChars
      : Math.max(300, book.settings.recentContextChars || 2400);

  // 近期原文来源（提前获取以供世界书关键词扫描）
  const sortedChapters = [...chapters].sort((a, b) => a.order - b.order);
  let recentSource = '';
  if (currentChapter) {
    const idx = sortedChapters.findIndex((c) => c.id === currentChapter.id);
    const prevChapter = idx > 0 ? sortedChapters[idx - 1] : undefined;
    recentSource = `${
      prevChapter ? `【上一章：${prevChapter.title}】\n${prevChapter.content}\n\n` : ''
    }【当前章：${currentChapter.title}】\n${currentChapter.content}`;
  } else if (sortedChapters.length > 0) {
    const last = sortedChapters[sortedChapters.length - 1];
    recentSource = `【最新章节：${last.title}】\n${last.content}`;
  }

  let truncatedOriginal = false;
  let recentExcerpt = recentSource;
  if (manualBudget !== null && recentSource.length > recentLimit) {
    recentExcerpt = recentSource.slice(recentSource.length - recentLimit);
    truncatedOriginal = true;
  }

  // 角色选择 & 主角识别
  const selectedSet = new Set(selectedCharacterIds || []);
  const featuredSet = new Set(featuredCharacterIds || currentChapter?.featuredCharacterIds || []);
  const activeChars = characters.filter(
    (c) => c.includeInContext !== false && selectedSet.has(c.id)
  );
  const protagonist =
    activeChars.find((c) => c.position === '主角') ||
    characters.find((c) => c.linkedBookIds.includes(book.id) && c.position === '主角');

  // 第 0 层：AI 基础设定（system 最顶端，永不截断）
  const { text: personaBlock, mode: personaMode } = resolveAiPersonaPrompt(aiPersona, {
    bookTitle: book.title,
    protagonistName: protagonist?.roleName || '',
    chapterRequirement: instruction,
    targetWords,
  });

  // 世界书去重与触发匹配（全局 + 本书关联）
  const linkedSet = new Set(book.linkedWorldBookIds || []);
  const activeWorldBooks = worldBooks.filter((wb) => wb.isGlobal || linkedSet.has(wb.id));
  const keywordHaystack = `${recentSource.slice(-1500)}\n${instruction}`.toLowerCase();

  const matchedEntries: ActiveWbEntry[] = [];
  activeWorldBooks.forEach((wb, wbIndex) => {
    const sortedEntries = [...(wb.entries || [])].sort((a, b) => a.order - b.order);
    for (const entry of sortedEntries) {
      const contentTrimmed = (entry.content || '').trim();
      if (!contentTrimmed) continue;
      if (entry.trigger === 'keyword') {
        const kws = (entry.keywords || []).map((k) => k.trim()).filter(Boolean);
        const hitKws = kws.filter((kw) => keywordHaystack.includes(kw.toLowerCase()));
        if (hitKws.length === 0) continue;
        matchedEntries.push({
          worldBookId: wb.id,
          worldBookName: wb.name,
          entryId: entry.id,
          entryTitle: entry.title.trim(),
          content: contentTrimmed,
          depth: entry.depth,
          trigger: 'keyword',
          matchedKeywords: hitKws,
          wbIndex,
          entryOrder: entry.order,
        });
      } else {
        matchedEntries.push({
          worldBookId: wb.id,
          worldBookName: wb.name,
          entryId: entry.id,
          entryTitle: entry.title.trim(),
          content: contentTrimmed,
          depth: entry.depth,
          trigger: 'always',
          matchedKeywords: [],
          wbIndex,
          entryOrder: entry.order,
        });
      }
    }
  });

  // 按深度高→中→低、世界书顺序、条目顺序排序
  matchedEntries.sort((a, b) => {
    const dDiff = WORLDBOOK_DEPTH_ORDER[a.depth] - WORLDBOOK_DEPTH_ORDER[b.depth];
    if (dDiff !== 0) return dDiff;
    if (a.wbIndex !== b.wbIndex) return a.wbIndex - b.wbIndex;
    return a.entryOrder - b.entryOrder;
  });

  const highEntries = matchedEntries.filter((e) => e.depth === 'high');
  let midEntries = matchedEntries.filter((e) => e.depth === 'mid').map((e) => ({ ...e }));
  let lowEntries = matchedEntries.filter((e) => e.depth === 'low').map((e) => ({ ...e }));

  const worldBookRuleHeader =
    '【世界书强制规则】以下世界书条目为本作硬性设定基准，创作时必须严格遵守，不得与条目内容冲突。';

  // 检查「AI 基础设定 + 世界书（高）」是否直接超出窗口上限
  const highWorldBookOnlyText =
    highEntries.length > 0
      ? [worldBookRuleHeader, ...highEntries.map(formatWorldBookEntryBlock)].join('\n\n')
      : '';
  const criticalMinLen = personaBlock.length + (highWorldBookOnlyText ? highWorldBookOnlyText.length + 2 : 0);

  let highOverflowTop3: HighWorldBookOverflowItem[] | undefined;
  if (criticalMinLen > charBudgetLimit && highEntries.length > 0) {
    highOverflowTop3 = [...highEntries]
      .sort((a, b) => b.content.length - a.content.length)
      .slice(0, 3)
      .map((e) => ({
        worldBookId: e.worldBookId,
        worldBookName: e.worldBookName,
        entryId: e.entryId,
        entryTitle: e.entryTitle || '未命名条目',
        charCount: e.content.length,
      }));
  }

  // 文风块
  let styleContentText = writingStyle?.content?.trim() || '';
  let styleExampleText = writingStyle?.example?.trim() || '';

  const buildStyleBlock = () => {
    if (!writingStyle || !styleContentText) return '';
    const parts = [`【文风要求】${writingStyle.name}\n${styleContentText}`];
    if (styleExampleText) {
      parts.push(`【风格示例】\n${styleExampleText}`);
    }
    return parts.join('\n\n');
  };

  // 作品设定集核心（永不截断）
  const authorFragment = book.author?.trim() ? `（作者：${book.author.trim()}）` : '';
  const coreSettingLines: string[] = [`你正在协助创作小说《${book.title}》${authorFragment}。`];
  if (book.settings.perspective) coreSettingLines.push(`【叙事人称】${book.settings.perspective}`);
  if (book.settings.style && !writingStyle) {
    coreSettingLines.push(`【文风基调】${book.settings.style}`);
  }
  if (book.settings.worldview?.trim()) {
    coreSettingLines.push(`【世界观核心】\n${book.settings.worldview.trim()}`);
  }
  if (book.storyCore?.trim() && book.storyCore.trim() !== book.settings.worldview?.trim()) {
    coreSettingLines.push(`【故事核心】\n${book.storyCore.trim()}`);
  }
  if (book.settings.forbiddenWords?.trim()) {
    coreSettingLines.push(`【禁忌词/避雷】${book.settings.forbiddenWords.trim()}`);
  }
  const coreWorldviewBlock = coreSettingLines.join('\n');

  let remainingCustomSettings = [...(book.customSettings || [])]
    .filter((item) => item.title.trim() || item.content.trim())
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

  const buildCustomSettingsBlock = () => {
    if (remainingCustomSettings.length === 0) return '';
    const lines = remainingCustomSettings.map((item, i) => {
      const title = item.title.trim() || `设定 ${i + 1}`;
      return `- ${title}：${item.content.trim()}`;
    });
    return `【自定义设定】\n${lines.join('\n')}`;
  };

  let volumeOutlineText = (book.volumeOutline || '').trim();
  const buildVolumeOutlineBlock = () =>
    volumeOutlineText ? `【分卷大纲】\n${volumeOutlineText}` : '';

  let remainingChars = activeChars.map((c) => ({
    char: c,
    isProtected: featuredSet.has(c.id) || c.position === '主角',
    text: getSingleCharacterText(c, characters, characterInjectMode),
    compressed: characterInjectMode === 'summary',
  }));

  let memorySummary = book.rollingSummary?.trim() || '';

  // 模板变量替换
  const outlineText = currentChapter?.outline || book.description || '按主线推进';
  const charNames = activeChars.map((c) => c.roleName).join('、') || '暂无指定人物';
  const targetWordsLabel =
    typeof targetWords === 'number' && targetWords > 0 ? String(targetWords) : '2000-3000';
  const resolvedInstruction = instruction
    .replace(/\{\{书名\}\}/g, book.title)
    .replace(/\{\{人物\}\}/g, charNames)
    .replace(/\{\{前文\}\}/g, recentExcerpt.slice(-800) || '暂无前文')
    .replace(/\{\{大纲\}\}/g, outlineText)
    .replace(/\{\{字数\}\}/g, targetWordsLabel);

  const formatCharsBlock = (list: typeof remainingChars) => {
    if (list.length === 0) return '';
    if (characterInjectMode === 'summary') {
      return `【人物档案总览】\n${list.map((x) => x.text).join('\n')}`;
    }
    return list.map((x) => x.text).join('\n\n');
  };

  const composeParts = () => {
    const orderedWb = [...highEntries, ...midEntries, ...lowEntries];
    const worldBookBlock =
      orderedWb.length > 0
        ? [worldBookRuleHeader, ...orderedWb.map(formatWorldBookEntryBlock)].join('\n\n')
        : '';

    const styleBlock = buildStyleBlock();
    const customBlock = buildCustomSettingsBlock();
    const outlineBlock = buildVolumeOutlineBlock();
    const charsBlockText = formatCharsBlock(remainingChars);

    // 严格按优先级顺序拼装 System 消息：
    // AI 基础设定 > 世界书(高/中/低已排好) > 文风与作品设定集 > 角色卡 > 滚动摘要
    const systemParts: string[] = [
      personaBlock,
      ...(highEntries.length > 0 ? [worldBookRuleHeader, ...highEntries.map(formatWorldBookEntryBlock)] : []),
      styleBlock,
      coreWorldviewBlock,
      customBlock,
      outlineBlock,
      ...(highEntries.length === 0 && (midEntries.length > 0 || lowEntries.length > 0)
        ? [worldBookRuleHeader]
        : []),
      ...midEntries.map(formatWorldBookEntryBlock),
      charsBlockText,
      ...lowEntries.map(formatWorldBookEntryBlock),
      memorySummary ? `【前文滚动摘要】\n${memorySummary}` : '',
    ];

    const systemContent = systemParts.filter(Boolean).join('\n\n');
    const userContent = [
      recentExcerpt ? `【近期原文参考】\n${recentExcerpt}` : '',
      `【本次创作指令】\n${resolvedInstruction}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    return { systemContent, userContent, charsBlockText, worldBookBlock, orderedWb };
  };

  const calcTotalChars = () => {
    const { systemContent, userContent } = composeParts();
    return systemContent.length + userContent.length;
  };

  const compressedParts: string[] = [];
  const droppedLowTitles: string[] = [];
  const trimmedMidTitles: string[] = [];

  // 严格优先级裁剪（从最低优先级开始）：
  // 1) 近期原文 + 滚动摘要 + 文风示例
  if (calcTotalChars() > charBudgetLimit && memorySummary.length > 240) {
    memorySummary = memorySummary.slice(-240);
    compressedParts.push('已精简前文摘要');
  }
  if (calcTotalChars() > charBudgetLimit && recentExcerpt.length > 600) {
    const overflow = calcTotalChars() - charBudgetLimit;
    const keepLen = Math.max(600, recentExcerpt.length - overflow - 40);
    recentExcerpt = recentExcerpt.slice(-keepLen);
    truncatedOriginal = true;
  }
  if (calcTotalChars() > charBudgetLimit && styleExampleText) {
    styleExampleText = '';
    compressedParts.push('已省略文风示例');
  }

  // 2) 世界书（低）：按条从末尾整条丢弃
  while (calcTotalChars() > charBudgetLimit && lowEntries.length > 0) {
    const removed = lowEntries.pop();
    if (removed) {
      droppedLowTitles.push(removed.entryTitle || '未命名条目');
    }
  }
  if (droppedLowTitles.length > 0) {
    compressedParts.push(`已省略 ${droppedLowTitles.length} 条低深度世界书`);
  }

  // 3) 角色卡：先压缩描述，再移除非出场/非主角角色
  if (calcTotalChars() > charBudgetLimit && remainingChars.length > 0) {
    for (let i = 0; i < remainingChars.length; i++) {
      if (calcTotalChars() <= charBudgetLimit) break;
      if (!remainingChars[i].compressed) {
        remainingChars[i] = {
          ...remainingChars[i],
          compressed: true,
          text: getSingleCharacterText(remainingChars[i].char, characters, 'summary'),
        };
        if (!compressedParts.includes('已压缩部分人物卡描述')) {
          compressedParts.push('已压缩部分人物卡描述');
        }
      }
    }

    for (const pos of TRIM_ORDER) {
      if (calcTotalChars() <= charBudgetLimit) break;
      for (let i = remainingChars.length - 1; i >= 0; i--) {
        if (calcTotalChars() <= charBudgetLimit) break;
        const item = remainingChars[i];
        if (item.char.position === pos && !item.isProtected) {
          remainingChars.splice(i, 1);
          if (!compressedParts.includes('已移除部分非出场角色')) {
            compressedParts.push('已移除部分非出场角色');
          }
        }
      }
    }
  }

  // 4) 世界书（中）：仅在角色卡裁剪后仍超窗时，从尾部裁剪中深度条目，保留至少 70%
  if (calcTotalChars() > charBudgetLimit && midEntries.length > 0) {
    for (let i = midEntries.length - 1; i >= 0; i--) {
      if (calcTotalChars() <= charBudgetLimit) break;
      const entry = midEntries[i];
      const minKeep = Math.ceil(entry.content.length * 0.7);
      const overflow = calcTotalChars() - charBudgetLimit;
      const reducible = entry.content.length - minKeep;
      if (reducible > 8) {
        const nextLen = Math.max(minKeep, entry.content.length - overflow - 10);
        entry.content = `${entry.content.slice(0, nextLen).trimEnd()}…`;
        trimmedMidTitles.push(entry.entryTitle || '未命名条目');
      }
    }
    if (trimmedMidTitles.length > 0) {
      compressedParts.push(`已精简 ${trimmedMidTitles.length} 条中深度世界书尾部`);
    }
  }

  // 5) 作品自定义设定 & 分卷大纲
  while (calcTotalChars() > charBudgetLimit && remainingCustomSettings.length > 0) {
    remainingCustomSettings.pop();
    if (!compressedParts.includes('已精简部分低优先级自定义设定')) {
      compressedParts.push('已精简部分低优先级自定义设定');
    }
  }
  if (calcTotalChars() > charBudgetLimit && volumeOutlineText.length > 120) {
    const overflow = calcTotalChars() - charBudgetLimit;
    const nextLen = Math.max(120, volumeOutlineText.length - overflow - 40);
    volumeOutlineText = `${volumeOutlineText.slice(0, nextLen).trimEnd()}…（远期大纲已按预算截断）`;
    compressedParts.push('已截断远期分卷大纲');
  }

  // 6) 若仍超出预算，再进一步缩减近期原文至 0（绝不裁剪 AI 基础设定与世界书(高)）
  if (calcTotalChars() > charBudgetLimit && recentExcerpt.length > 0) {
    const overflow = calcTotalChars() - charBudgetLimit;
    const keepLen = Math.max(0, recentExcerpt.length - overflow - 20);
    recentExcerpt = keepLen > 0 ? recentExcerpt.slice(-keepLen) : '';
    truncatedOriginal = true;
  }

  if (truncatedOriginal && !compressedParts.includes('已自动截断前文')) {
    compressedParts.unshift('已自动截断前文');
  }

  const { systemContent, userContent, charsBlockText, orderedWb } = composeParts();

  const wbSummaryItems: WorldBookInjectedEntryInfo[] = orderedWb.map((item) => ({
    worldBookId: item.worldBookId,
    worldBookName: item.worldBookName,
    entryId: item.entryId,
    entryTitle: item.entryTitle || '未命名条目',
    depth: item.depth,
    trigger: item.trigger,
    matchedKeywords: item.matchedKeywords,
  }));

  const usedWorldBookIds = new Set(wbSummaryItems.map((i) => i.worldBookId));
  const worldBookInjection: WorldBookInjectionSummary = {
    worldBookCount: usedWorldBookIds.size,
    entryCount: wbSummaryItems.length,
    highCount: highEntries.length,
    midCount: midEntries.length,
    lowCount: lowEntries.length,
    items: wbSummaryItems,
    ...(droppedLowTitles.length > 0 ? { droppedLowTitles } : {}),
    ...(trimmedMidTitles.length > 0 ? { trimmedMidTitles } : {}),
  };

  const settingConflicts = detectSettingConflicts(book, orderedWb);

  const injectedSnapshots: InjectedCharacterSnapshot[] = remainingChars.map((item) => ({
    id: item.char.id,
    roleName: item.char.roleName,
    mode: item.char.profileMode,
    text: item.text,
  }));

  const fullInjectedText = [systemContent, userContent].filter(Boolean).join('\n\n');

  return {
    messages: [
      { role: 'system', content: systemContent },
      { role: 'user', content: userContent },
    ],
    estimatedTokens: estimateTokens(fullInjectedText),
    budget: manualBudget,
    injectedChars: fullInjectedText.length,
    compressedNotice: compressedParts.length > 0 ? compressedParts.join(' · ') : undefined,
    injectedCharacters: injectedSnapshots,
    injectedContextText: charsBlockText || '（本次未注入角色卡）',
    personaMode,
    worldBookInjection,
    settingConflicts,
    ...(highOverflowTop3 ? { highOverflowTop3 } : {}),
  };
}
