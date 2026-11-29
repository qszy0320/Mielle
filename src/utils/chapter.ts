import { Chapter } from '../types/models';

const CHAPTER_PREFIX_RE =
  /^\s*(?:第\s*[0-9一二三四五六七八九十百千万两]+\s*[章回节卷]|Chapter\s*\d+)\s*(?:[·.．:：\-—\s]+)?/i;

/**
 * 去除章节标题前自带的「第N章」「第X章 ·」「Chapter N」等冗余前缀，
 * 以便统一使用系统计算的 order 生成「第{order}章 · {标题}」。
 */
export function stripLeadingChapterPrefix(rawTitle?: string): string {
  if (!rawTitle) return '';
  let trimmed = rawTitle.trim();
  // 如果标题本身就是纯「第 1 章」或「第一章」，剥离后返回空串
  const stripped = trimmed.replace(CHAPTER_PREFIX_RE, '').trim();
  // 防止类似「第1章测试」剥离后变空或保留干净标题
  trimmed = stripped;
  return trimmed.slice(0, 20);
}

/**
 * 统一展示章节标题：
 * - 有自定义/AI标题时：「第{order}章 · {标题}」
 * - 无标题时：「第 {order} 章」
 */
export function formatChapterDisplayTitle(order: number, rawTitle?: string): string {
  const safeOrder = Math.max(1, Math.round(order || 1));
  const clean = stripLeadingChapterPrefix(rawTitle);
  if (!clean) {
    return `第 ${safeOrder} 章`;
  }
  return `第${safeOrder}章 · ${clean}`;
}

/**
 * 左侧两位补零章节编号：01, 02, ...
 */
export function formatChapterCode(order: number): string {
  const safeOrder = Math.max(1, Math.round(order || 1));
  return String(safeOrder).padStart(2, '0');
}

/**
 * 计算全书下一章应使用的 1-based 目标编号（当前最大 order + 1；无章节时为 1）。
 */
export function getNextTargetChapterOrder(bookChapters: Chapter[]): number {
  if (bookChapters.length === 0) return 1;
  const maxOrder = bookChapters.reduce((max, ch) => Math.max(max, Math.max(1, ch.order || 1)), 0);
  return maxOrder + 1;
}

/**
 * 对单本书的章节按当前 order 与创建时间排序，并将 order 规范化为连续的 1, 2, 3...
 * 返回规范化后的新数组与是否有发生变更的标记。
 */
export function normalizeBookChapterOrders(bookChapters: Chapter[]): {
  normalized: Chapter[];
  changed: boolean;
} {
  const sorted = [...bookChapters].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });
  let changed = false;
  const normalized = sorted.map((ch, index) => {
    const targetOrder = index + 1;
    const cleanTitle = stripLeadingChapterPrefix(ch.title);
    if (ch.order !== targetOrder || (ch.title && cleanTitle !== ch.title && CHAPTER_PREFIX_RE.test(ch.title))) {
      changed = true;
    }
    return {
      ...ch,
      order: targetOrder,
      title: cleanTitle,
    };
  });
  return { normalized, changed };
}

/**
 * 对全量章节列表按书分组，将每本书章节 order 规范化为 1, 2, 3...
 */
export function normalizeAllChaptersSequence(allChapters: Chapter[]): {
  normalized: Chapter[];
  changedChapters: Chapter[];
} {
  const byBook = new Map<string, Chapter[]>();
  for (const ch of allChapters) {
    const list = byBook.get(ch.bookId) || [];
    list.push(ch);
    byBook.set(ch.bookId, list);
  }
  const normalized: Chapter[] = [];
  const changedChapters: Chapter[] = [];

  for (const list of byBook.values()) {
    const { normalized: normList, changed } = normalizeBookChapterOrders(list);
    normalized.push(...normList);
    if (changed) {
      for (const nc of normList) {
        const orig = list.find((o) => o.id === nc.id);
        if (!orig || orig.order !== nc.order || orig.title !== nc.title) {
          changedChapters.push(nc);
        }
      }
    }
  }

  normalized.sort((a, b) => a.order - b.order);
  return { normalized, changedChapters };
}

/**
 * 解析 AI 生成输出中的标题与正文：
 * - 优先取 AI 在正文之上返回的标题（如首行 `TITLE: ...` / `标题：...` / `# ...` 或短章首行）
 * - 剥离冗余「第N章」前缀，限制 20 字内
 * - 无有效标题时返回空串（展示层回退为「第 N 章」）
 */
export function parseGeneratedChapterOutput(
  raw: string,
  _targetOrder: number
): { title: string; content: string } {
  const text = raw.trim();
  if (!text) return { title: '', content: '' };

  const lines = text.split('\n');
  let rawTitle = '';
  let contentStartLine = 0;

  const firstLine = (lines[0] || '').trim();
  const taggedTitleMatch = firstLine.match(/^(?:TITLE|标题)\s*[:：]\s*(.+)$/i);
  const headingMatch = firstLine.match(/^#{1,3}\s+(.+)$/);
  const chapterLineMatch = firstLine.match(
    /^第\s*[0-9一二三四五六七八九十百千万两]+\s*章(?:\s*[·.．:：\-—\s]+(.+))?$/
  );

  if (taggedTitleMatch) {
    rawTitle = taggedTitleMatch[1].trim();
    contentStartLine = 1;
  } else if (headingMatch) {
    rawTitle = headingMatch[1].trim();
    contentStartLine = 1;
  } else if (chapterLineMatch && firstLine.length <= 32) {
    rawTitle = chapterLineMatch[1] ? chapterLineMatch[1].trim() : '';
    contentStartLine = 1;
  }

  const cleanTitle = stripLeadingChapterPrefix(rawTitle.replace(/[《》【】"']/g, '').trim()).slice(
    0,
    20
  );
  const content =
    contentStartLine > 0
      ? lines.slice(contentStartLine).join('\n').replace(/^\s*\n+/, '').trim()
      : text;

  return {
    title: cleanTitle,
    content: content || text,
  };
}
