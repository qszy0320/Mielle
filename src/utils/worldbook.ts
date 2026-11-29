import { WorldBook, WorldBookDepth, WorldBookEntry, WorldBookTrigger } from '../types/models';

export const MAX_WORLDBOOK_ENTRIES = 200;

export const WORLDBOOK_DEPTH_LABEL: Record<WorldBookDepth, string> = {
  high: '高',
  mid: '中',
  low: '低',
};

export const WORLDBOOK_DEPTH_ORDER: Record<WorldBookDepth, number> = {
  high: 0,
  mid: 1,
  low: 2,
};

export function createEmptyWorldBookEntry(order = 0): WorldBookEntry {
  return {
    id: `wbe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    title: '',
    content: '',
    depth: 'mid',
    trigger: 'always',
    keywords: [],
    order,
  };
}

export function normalizeWorldBookEntry(raw: Partial<WorldBookEntry>, index: number): WorldBookEntry {
  const depth: WorldBookDepth =
    raw.depth === 'high' || raw.depth === 'mid' || raw.depth === 'low' ? raw.depth : 'mid';
  const trigger: WorldBookTrigger = raw.trigger === 'keyword' ? 'keyword' : 'always';
  const keywords = Array.isArray(raw.keywords)
    ? Array.from(
        new Set(
          raw.keywords
            .map((k) => (typeof k === 'string' ? k.trim() : ''))
            .filter(Boolean)
        )
      )
    : [];
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id
        : `wbe_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`,
    title: typeof raw.title === 'string' ? raw.title : '',
    content: typeof raw.content === 'string' ? raw.content : '',
    depth,
    trigger,
    keywords,
    order: typeof raw.order === 'number' ? raw.order : index,
  };
}

export function normalizeWorldBook(raw: Partial<WorldBook>): WorldBook {
  const now = Date.now();
  const entries = Array.isArray(raw.entries)
    ? raw.entries
        .slice(0, MAX_WORLDBOOK_ENTRIES)
        .map((e, idx) => normalizeWorldBookEntry(e, idx))
        .sort((a, b) => a.order - b.order)
        .map((e, idx) => ({ ...e, order: idx }))
    : [];

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id
        : `wb_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: typeof raw.name === 'string' ? raw.name.trim().slice(0, 30) : '未命名世界书',
    description: typeof raw.description === 'string' ? raw.description : '',
    isGlobal: Boolean(raw.isGlobal),
    entries,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  };
}

export function getWorldBookDepthStats(book: WorldBook): { high: number; mid: number; low: number } {
  let high = 0;
  let mid = 0;
  let low = 0;
  for (const entry of book.entries) {
    if (entry.depth === 'high') high++;
    else if (entry.depth === 'low') low++;
    else mid++;
  }
  return { high, mid, low };
}

export function getWorldBookSummary(book: WorldBook): string {
  const titles = book.entries
    .map((e) => e.title.trim())
    .filter(Boolean)
    .slice(0, 2);
  if (titles.length > 0) return titles.join(' · ');
  if (book.description?.trim()) return book.description.trim();
  return '暂无条目';
}

export function sortWorldBooks(list: WorldBook[]): WorldBook[] {
  return [...list].sort((a, b) => {
    if (a.isGlobal !== b.isGlobal) return a.isGlobal ? -1 : 1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

export interface WorldBookExportEnvelope {
  type: 'mielle-worldbook';
  version: 1;
  exportedAt: number;
  worldBook: WorldBook;
}

export function buildWorldBookExportJson(wb: WorldBook): string {
  const payload: WorldBookExportEnvelope = {
    type: 'mielle-worldbook',
    version: 1,
    exportedAt: Date.now(),
    worldBook: wb,
  };
  return JSON.stringify(payload, null, 2);
}

export function exportWorldBookFile(wb: WorldBook): void {
  const safeName = (wb.name || 'worldbook').replace(/[\\/:*?"<>|]/g, '_');
  const blob = new Blob([buildWorldBookExportJson(wb)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mielle-worldbook-${safeName}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseImportedWorldBooks(rawText: string): WorldBook[] {
  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('无效的世界书 JSON 文件');
  }
  if (Array.isArray(parsed)) {
    return parsed.map((item) => normalizeWorldBook(item));
  }
  if ('worldBook' in parsed && parsed.worldBook && typeof parsed.worldBook === 'object') {
    return [normalizeWorldBook(parsed.worldBook as Partial<WorldBook>)];
  }
  if ('worldBooks' in parsed && Array.isArray(parsed.worldBooks)) {
    return parsed.worldBooks.map((item: Partial<WorldBook>) => normalizeWorldBook(item));
  }
  if ('name' in parsed && 'entries' in parsed) {
    return [normalizeWorldBook(parsed as Partial<WorldBook>)];
  }
  throw new Error('未识别的世界书格式');
}
