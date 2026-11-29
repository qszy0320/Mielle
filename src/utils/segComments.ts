import { SegCommentItem, SegCommentThread } from '../types/models';
import { uid } from './format';

export function splitChapterParagraphs(content: string): string[] {
  return (content || '')
    .replace(/\r\n/g, '\n')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function hashChapterContent(content: string): string {
  const normalized = (content || '').replace(/\s+/g, '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}_${normalized.length}`;
}

export interface CandidateParagraph {
  index: number; // 1-based paragraph index
  text: string;
}

function isEligibleParagraph(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 8) return false;
  // 排除章节小标题或纯分隔线
  if (/^(第[零一二三四五六七八九十百千万0-9]+[章节回卷]|[-=*—·\s]{2,})$/.test(clean)) {
    return false;
  }
  // 纯单句极短对话（去掉引号后不足8字）不触发
  const withoutQuotes = clean.replace(/^[「『“"']+|[」』”"']+$/g, '').trim();
  if (withoutQuotes.length < 8) return false;
  return true;
}

/**
 * 按规则挑选候选段落：最多 maxCount 段，相邻段评至少间隔 3 段
 */
export function pickCommentCandidateParagraphs(
  paras: string[],
  maxCount: number
): CandidateParagraph[] {
  const target = Math.max(1, Math.min(10, maxCount));
  const eligible: CandidateParagraph[] = [];
  paras.forEach((p, idx) => {
    if (isEligibleParagraph(p)) {
      eligible.push({ index: idx + 1, text: p });
    }
  });
  if (eligible.length === 0) return [];

  // 若章节段落较少，至少挑选1段；否则尽量按 >= 3 段间距均匀分布
  if (eligible.length <= 3) {
    return [eligible[Math.floor(eligible.length / 2)]];
  }

  const maxPossibleByGap = Math.max(1, Math.floor((eligible[eligible.length - 1].index - eligible[0].index) / 3) + 1);
  const desired = Math.min(target, maxPossibleByGap, eligible.length);

  // 优选较长且分布均匀的段落
  const picked: CandidateParagraph[] = [];
  const step = eligible.length / desired;
  for (let i = 0; i < desired; i++) {
    const windowStart = Math.floor(i * step);
    const windowEnd = Math.min(eligible.length, Math.max(windowStart + 1, Math.floor((i + 1) * step)));
    const slice = eligible.slice(windowStart, windowEnd);
    // 在窗口内找满足与上一段间距 >= 3 且最有信息量的段落
    const validSlice = slice.filter(
      (cand) => picked.length === 0 || cand.index - picked[picked.length - 1].index >= 3
    );
    const pool = validSlice.length > 0 ? validSlice : [];
    if (pool.length === 0) continue;
    // 取中等偏长文本作为更佳触发点
    const best = [...pool].sort((a, b) => b.text.length - a.text.length)[0];
    picked.push(best);
  }

  // 若均匀窗口有空缺，线性扫描补齐至 desired
  if (picked.length < desired) {
    for (const cand of eligible) {
      if (picked.length >= desired) break;
      const tooClose = picked.some((p) => Math.abs(p.index - cand.index) < 3);
      if (!tooClose) picked.push(cand);
    }
  }

  return picked.sort((a, b) => a.index - b.index);
}

function truncateCommentText(raw: string, maxChars = 80): string {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1)}…`;
}

export function parseSegCommentsJson(
  rawText: string,
  allowedParagraphIndices: number[],
  maxThreads: number,
  maxPerThread: number
): SegCommentThread[] {
  let text = (rawText || '').trim();
  // 剥离 markdown 代码块
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) text = fenced[1].trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    const startIdx = text.indexOf('[');
    const endIdx = text.lastIndexOf(']');
    if (startIdx >= 0 && endIdx > startIdx) {
      parsed = JSON.parse(text.slice(startIdx, endIdx + 1));
    } else {
      throw new Error('模型返回格式无法解析为 JSON 数组');
    }
  }

  if (!Array.isArray(parsed)) {
    throw new Error('模型返回的段评数据不是数组');
  }

  const allowedSet = new Set(allowedParagraphIndices);
  const now = Date.now();
  const threads: SegCommentThread[] = [];
  const usedPara = new Set<number>();

  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const pNum = Math.round(Number(obj.paragraph));
    if (!Number.isFinite(pNum) || pNum < 1) continue;
    if (allowedSet.size > 0 && !allowedSet.has(pNum)) continue;
    if (usedPara.has(pNum)) continue;

    const rawComments = Array.isArray(obj.comments) ? obj.comments : [];
    const comments: SegCommentItem[] = [];
    for (let i = 0; i < rawComments.length && comments.length < maxPerThread; i++) {
      const c = rawComments[i] as Record<string, unknown>;
      if (!c || typeof c !== 'object') continue;
      const body = truncateCommentText(String(c.text || c.content || ''), 80);
      if (!body) continue;
      const nick = String(c.nick || c.nickname || `书友${i + 1}`)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 16) || `书友${i + 1}`;
      const rawLikes = Number(c.likes);
      const likes = Number.isFinite(rawLikes) ? Math.min(999, Math.max(0, Math.round(rawLikes))) : 0;
      const minsAgo = Math.max(1, (comments.length + 1) * 7 + (pNum * 3) % 25);
      comments.push({
        id: uid('sc'),
        nick,
        content: body,
        likes,
        createdAt: now - minsAgo * 60_000,
      });
    }

    if (comments.length > 0) {
      usedPara.add(pNum);
      threads.push({
        paragraph: pNum,
        comments,
      });
    }
    if (threads.length >= maxThreads) break;
  }

  return threads.sort((a, b) => a.paragraph - b.paragraph);
}

export function formatRelativeCommentTime(ts: number): string {
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  return `${days} 天前`;
}

export function hashNickname(nick: string): number {
  let h = 2166136261;
  for (let i = 0; i < nick.length; i++) {
    h ^= nick.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const SEG_COMMENT_PROMPT_EXAMPLES: { title: string; prompt: string }[] = [
  {
    title: '追更读者群像（推荐）',
    prompt:
      '像追更的读者在讨论剧情，语气轻松日常，喜欢给主要角色起外号，会捕捉人物微表情和伏笔细节，偶尔吐槽反派智商不在线，不剧透后续内容。',
  },
  {
    title: '剧情伏笔考据党',
    prompt:
      '偏重推理与细节党视角，读者热衷分析对话里的潜台词、时间线矛盾和前文回收的草蛇灰线，说话克制冷静，常出现「这里是不是伏笔」「细思极恐」一类讨论。',
  },
  {
    title: '欢脱玩梗弹幕风',
    prompt:
      '语气活泼接地气，像晚间追剧看弹幕，喜欢抓搞笑反差萌、心理活动和台词吐槽，节奏轻快短平，少量使用拟声词和日常口语。',
  },
  {
    title: '文笔与情绪共鸣',
    prompt:
      '聚焦描写质感、镜头感和角色心理张力，读者容易对细腻的环境渲染和情绪转折产生共鸣，评论偏文艺温和、带点感叹和共情。',
  },
];
