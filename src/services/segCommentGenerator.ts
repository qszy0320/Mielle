import {
  ApiProfile,
  Book,
  Chapter,
  CharacterCard,
  SegCommentSettings,
  SegCommentThread,
  UsageRecord,
  WorldBook,
} from '../types/models';
import { ChatMessage, streamUnifiedAi } from './aiClient';
import { formatChapterDisplayTitle } from '../utils/chapter';
import {
  parseSegCommentsJson,
  pickCommentCandidateParagraphs,
  splitChapterParagraphs,
} from '../utils/segComments';

function buildWorldbookGlossary(book: Book, worldBooks: WorldBook[]): string {
  const linked = new Set(book.linkedWorldBookIds || []);
  const active = worldBooks.filter((wb) => wb.isGlobal || linked.has(wb.id));
  if (active.length === 0) return '';

  const snippets: string[] = [];
  let charCount = 0;
  for (const wb of active) {
    const entries = [...(wb.entries || [])].sort((a, b) => a.order - b.order);
    for (const e of entries) {
      const title = (e.title || '').trim();
      const body = (e.content || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!title && !body) continue;
      const line = title ? `· ${title}：${body}` : `· ${body}`;
      if (charCount + line.length > 760) break;
      snippets.push(line);
      charCount += line.length;
    }
    if (charCount >= 760) break;
  }
  return snippets.join('\n');
}

function buildCharacterListDigest(book: Book, characters: CharacterCard[]): string {
  const linked = characters.filter((c) => c.linkedBookIds.includes(book.id));
  if (linked.length === 0) return '';
  return linked
    .slice(0, 12)
    .map((c) => `${c.roleName}${c.identity ? `(${c.identity})` : ''}`)
    .join('、');
}

export async function generateChapterSegComments(params: {
  book: Book;
  chapter: Chapter;
  characters: CharacterCard[];
  worldBooks: WorldBook[];
  settings: SegCommentSettings;
  activeApiProfile: ApiProfile | null;
  proxyPrefix: string;
  onUsageSaved?: (record: UsageRecord) => void;
  signal?: AbortSignal;
}): Promise<SegCommentThread[]> {
  const {
    book,
    chapter,
    characters,
    worldBooks,
    settings,
    activeApiProfile,
    proxyPrefix,
    onUsageSaved,
    signal,
  } = params;

  const paras = splitChapterParagraphs(chapter.content);
  const candidates = pickCommentCandidateParagraphs(paras, settings.perChapter);
  if (candidates.length === 0) return [];

  const worldbookDigest = settings.useWorldbook ? buildWorldbookGlossary(book, worldBooks) : '';
  const charDigest = buildCharacterListDigest(book, characters);

  const systemPrompt = [
    '你是一个小说阅读页「段评」生成引擎，负责为指定段落生成像真实读者在阅读时留下的简短段落评论。',
    '输出硬性规范：',
    '1. 只输出合法的纯 JSON 数组，禁止任何前言、解释、总结或 Markdown 代码块包裹。',
    '2. JSON 结构严格为：[{"paragraph": 段落编号数字, "comments": [{"nick": "读者昵称", "text": "评论正文", "likes": 点赞整数}]}]',
    `3. 只能从给定的候选段落编号中选择最多 ${candidates.length} 个段落生成，每段生成 ${settings.perThread} 条评论。`,
    '4. 每条评论正文不超过 80 字，语言自然真实，贴合当前段落情境，绝不剧透未出现的后续剧情。',
    '5. 昵称贴近普通网络书友（2-10字，风格多样但不要出现真实明星或敏感词汇），likes 为 0-260 的合理整数。',
  ].join('\n');

  const userParts: string[] = [
    `作品：《${book.title}》 · ${formatChapterDisplayTitle(chapter.order, chapter.title)}`,
  ];
  if (charDigest) userParts.push(`主要人物：${charDigest}`);
  if (worldbookDigest) userParts.push(`世界观参考词条（仅作背景了解，勿生硬背设定）：\n${worldbookDigest}`);
  if (settings.freeform.trim()) {
    userParts.push(`读者氛围与风格要求：${settings.freeform.trim()}`);
  }
  userParts.push(
    '候选段落（方括号内为段落编号）：\n' +
      candidates.map((c) => `[${c.index}] ${c.text.slice(0, 320)}`).join('\n\n')
  );

  const messages: ChatMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userParts.join('\n\n') },
  ];

  // 严格仅调用一次接口，不触发多次自动重试
  const oneShotProfile: ApiProfile | null = activeApiProfile
    ? { ...activeApiProfile, maxRetries: 0 }
    : null;

  const raw = await streamUnifiedAi({
    activeApiProfile: oneShotProfile,
    proxyPrefix,
    messages,
    temperature: 0.85,
    maxTokens: 2048,
    signal,
    callbacks: { onToken: () => {} },
    usageMeta: {
      actionType: '段评',
      injectedChars: worldbookDigest.length,
      onUsageSaved,
    },
  });

  return parseSegCommentsJson(
    raw,
    candidates.map((c) => c.index),
    settings.perChapter,
    settings.perThread
  );
}

export async function regenerateParagraphSegComments(params: {
  book: Book;
  chapter: Chapter;
  paragraphIndex: number;
  paragraphText: string;
  characters: CharacterCard[];
  worldBooks: WorldBook[];
  settings: SegCommentSettings;
  activeApiProfile: ApiProfile | null;
  proxyPrefix: string;
  onUsageSaved?: (record: UsageRecord) => void;
  signal?: AbortSignal;
}): Promise<SegCommentThread | null> {
  const {
    book,
    chapter,
    paragraphIndex,
    paragraphText,
    characters,
    worldBooks,
    settings,
    activeApiProfile,
    proxyPrefix,
    onUsageSaved,
    signal,
  } = params;

  const worldbookDigest = settings.useWorldbook ? buildWorldbookGlossary(book, worldBooks) : '';
  const charDigest = buildCharacterListDigest(book, characters);

  const systemPrompt = [
    '你是一个小说阅读页「段评」生成引擎。请为指定单个段落重新生成一批全新的读者段评。',
    '只输出纯 JSON 数组，不要 Markdown 代码块，格式为：',
    `[{"paragraph": ${paragraphIndex}, "comments": [{"nick": "昵称", "text": "评论正文(<=80字)", "likes": 18}]}]`,
    `请生成 ${settings.perThread} 条互相有差异、像真实读者的简短评论。`,
  ].join('\n');

  const userParts: string[] = [
    `作品：《${book.title}》 · ${formatChapterDisplayTitle(chapter.order, chapter.title)}`,
  ];
  if (charDigest) userParts.push(`人物：${charDigest}`);
  if (worldbookDigest) userParts.push(`世界观参考：\n${worldbookDigest}`);
  if (settings.freeform.trim()) userParts.push(`读者风格要求：${settings.freeform.trim()}`);
  userParts.push(`目标段落 [${paragraphIndex}]：\n${paragraphText.slice(0, 500)}`);

  const oneShotProfile: ApiProfile | null = activeApiProfile
    ? { ...activeApiProfile, maxRetries: 0 }
    : null;

  const raw = await streamUnifiedAi({
    activeApiProfile: oneShotProfile,
    proxyPrefix,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userParts.join('\n\n') },
    ],
    temperature: 0.9,
    maxTokens: 1024,
    signal,
    callbacks: { onToken: () => {} },
    usageMeta: {
      actionType: '段评',
      injectedChars: worldbookDigest.length,
      onUsageSaved,
    },
  });

  const threads = parseSegCommentsJson(raw, [paragraphIndex], 1, settings.perThread);
  return threads[0] || null;
}
