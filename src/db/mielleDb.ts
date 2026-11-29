import type {
  AppearanceScheme,
  AudioCacheEntry,
  Book,
  Chapter,
  Character,
  CoverItem,
  DailyStat,
  DraftRecord,
  MusicPlaylist,
  MusicTrack,
  TemplateItem,
  UsageRecord,
  WritingStyle,
} from '../types/mielle';
import { buildPresetSvgDataUrl } from '../utils/imageCompress';
import { loadPreferences, savePreferences } from './preferences';

const DB_NAME = 'mielle-db';

const REQUIRED_STORES: StoreName[] = [
  'books',
  'chapters',
  'characters',
  'styles',
  'appearanceSchemes',
  'musicTracks',
  'musicPlaylists',
  'covers',
  'templates',
  'stats',
  'usage',
  'drafts',
  'audioCache',
];

export type StoreName =
  | 'books'
  | 'chapters'
  | 'characters'
  | 'styles'
  | 'appearanceSchemes'
  | 'musicTracks'
  | 'musicPlaylists'
  | 'covers'
  | 'templates'
  | 'stats'
  | 'usage'
  | 'drafts'
  | 'audioCache';

const TAB_ID = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const SYNC_CHANNEL_NAME = 'mielle-sync';
const SYNC_STORAGE_KEY = 'mielle_sync_ping';
const GEN_LOCK_KEY = 'mielle_gen_lock';
const GEN_LOCK_TTL_MS = 20000;
const SEEDED_FLAG = 'mielle_db_seeded_v1';

let dbPromise: Promise<IDBDatabase> | null = null;
let syncChannel: BroadcastChannel | null = null;

function getSyncChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!syncChannel) {
    syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
  }
  return syncChannel;
}

export function broadcastDataChange(store: StoreName | 'all', detail?: string): void {
  const payload = { tabId: TAB_ID, store, detail, ts: Date.now() };
  try {
    getSyncChannel()?.postMessage(payload);
  } catch {
    // ignore channel errors
  }
  try {
    localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export function subscribeDataChanges(
  onRemoteChange: (store: StoreName | 'all', detail?: string) => void
): () => void {
  const ch = getSyncChannel();
  const handleChannelMsg = (ev: MessageEvent) => {
    const data = ev.data as { tabId?: string; store?: StoreName | 'all'; detail?: string } | null;
    if (!data || data.tabId === TAB_ID) return;
    onRemoteChange(data.store ?? 'all', data.detail);
  };
  ch?.addEventListener('message', handleChannelMsg);

  const handleStorage = (ev: StorageEvent) => {
    if (ev.key !== SYNC_STORAGE_KEY || !ev.newValue) return;
    try {
      const data = JSON.parse(ev.newValue) as {
        tabId?: string;
        store?: StoreName | 'all';
        detail?: string;
      };
      if (data.tabId === TAB_ID) return;
      onRemoteChange(data.store ?? 'all', data.detail);
    } catch {
      // ignore
    }
  };
  window.addEventListener('storage', handleStorage);

  return () => {
    ch?.removeEventListener('message', handleChannelMsg);
    window.removeEventListener('storage', handleStorage);
  };
}

export function acquireGenerationLock(): boolean {
  const now = Date.now();
  try {
    const raw = localStorage.getItem(GEN_LOCK_KEY);
    if (raw) {
      const lock = JSON.parse(raw) as { tabId: string; expiresAt: number };
      if (lock.tabId !== TAB_ID && lock.expiresAt > now) {
        return false;
      }
    }
    localStorage.setItem(
      GEN_LOCK_KEY,
      JSON.stringify({ tabId: TAB_ID, expiresAt: now + GEN_LOCK_TTL_MS })
    );
    return true;
  } catch {
    return true;
  }
}

export function renewGenerationLock(): void {
  try {
    const raw = localStorage.getItem(GEN_LOCK_KEY);
    if (!raw) return;
    const lock = JSON.parse(raw) as { tabId: string; expiresAt: number };
    if (lock.tabId === TAB_ID) {
      localStorage.setItem(
        GEN_LOCK_KEY,
        JSON.stringify({ tabId: TAB_ID, expiresAt: Date.now() + GEN_LOCK_TTL_MS })
      );
    }
  } catch {
    // ignore
  }
}

export function releaseGenerationLock(): void {
  try {
    const raw = localStorage.getItem(GEN_LOCK_KEY);
    if (!raw) return;
    const lock = JSON.parse(raw) as { tabId: string };
    if (lock.tabId === TAB_ID) {
      localStorage.removeItem(GEN_LOCK_KEY);
    }
  } catch {
    // ignore
  }
}

function ensureStoreAndIndexes(
  db: IDBDatabase,
  tx: IDBTransaction | null,
  name: StoreName,
  indexes: Array<{ name: string; keyPath: string | string[] }>
) {
  let store: IDBObjectStore;
  if (!db.objectStoreNames.contains(name)) {
    store = db.createObjectStore(name, { keyPath: 'id' });
  } else if (tx) {
    store = tx.objectStore(name);
  } else {
    return;
  }
  for (const idx of indexes) {
    if (!store.indexNames.contains(idx.name)) {
      store.createIndex(idx.name, idx.keyPath, { unique: false });
    }
  }
}

function applySchemaUpgrade(db: IDBDatabase, tx: IDBTransaction | null) {
  ensureStoreAndIndexes(db, tx, 'books', [{ name: 'updatedAt', keyPath: 'updatedAt' }]);
  ensureStoreAndIndexes(db, tx, 'chapters', [
    { name: 'bookId', keyPath: 'bookId' },
    { name: 'bookId_order', keyPath: ['bookId', 'order'] },
  ]);
  ensureStoreAndIndexes(db, tx, 'characters', [{ name: 'updatedAt', keyPath: 'updatedAt' }]);
  ensureStoreAndIndexes(db, tx, 'styles', [{ name: 'isDefault', keyPath: 'isDefault' }]);
  ensureStoreAndIndexes(db, tx, 'appearanceSchemes', []);
  ensureStoreAndIndexes(db, tx, 'musicTracks', [
    { name: 'playlistId', keyPath: 'playlistId' },
    { name: 'source', keyPath: 'source' },
  ]);
  ensureStoreAndIndexes(db, tx, 'musicPlaylists', []);
  ensureStoreAndIndexes(db, tx, 'covers', [{ name: 'group', keyPath: 'group' }]);
  ensureStoreAndIndexes(db, tx, 'templates', []);
  ensureStoreAndIndexes(db, tx, 'stats', []);
  ensureStoreAndIndexes(db, tx, 'usage', [{ name: 'createdAt', keyPath: 'createdAt' }]);
  ensureStoreAndIndexes(db, tx, 'drafts', [
    { name: 'bookId', keyPath: 'bookId' },
    { name: 'status', keyPath: 'status' },
  ]);
  ensureStoreAndIndexes(db, tx, 'audioCache', [{ name: 'cachedAt', keyPath: 'cachedAt' }]);
}

function openWithVersion(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req =
      typeof version === 'number'
        ? indexedDB.open(DB_NAME, version)
        : indexedDB.open(DB_NAME);

    req.onupgradeneeded = () => {
      applySchemaUpgrade(req.result, req.transaction);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error || new Error('无法打开本地数据库 mielle-db'));
    req.onblocked = () =>
      reject(new Error('本地数据库升级被其他标签页阻塞，请关闭多余标签页后重试'));
  });
}

export function openMielleDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = (async () => {
    // Open without explicit version first so existing v3+ databases never throw VersionError
    const db = await openWithVersion();
    const missingStore = REQUIRED_STORES.some(
      (name) => !db.objectStoreNames.contains(name)
    );

    let needsChaptersIndex = false;
    if (!missingStore && db.objectStoreNames.contains('chapters')) {
      try {
        const checkTx = db.transaction('chapters', 'readonly');
        const chStore = checkTx.objectStore('chapters');
        needsChaptersIndex = !chStore.indexNames.contains('bookId');
        checkTx.abort();
      } catch {
        needsChaptersIndex = false;
      }
    }

    if (missingStore || needsChaptersIndex) {
      const nextVersion = db.version + 1;
      db.close();
      return await openWithVersion(nextVersion);
    }

    return db;
  })().catch((err) => {
    dbPromise = null;
    throw err;
  });

  return dbPromise;
}

function normalizeDbError(err: unknown): Error {
  if (err instanceof DOMException && err.name === 'QuotaExceededError') {
    return new Error('浏览器本地存储空间不足，请清理缓存或导出备份');
  }
  if (err instanceof Error) return err;
  return new Error('本地存储写入失败');
}

function normalizeLegacyRecord<T>(store: StoreName, record: T): T {
  if (!record || typeof record !== 'object') return record;
  if (store === 'books') {
    const b = record as unknown as Partial<Book>;
    return {
      ...b,
      storyContent: b.storyContent ?? '',
      coverType: b.coverType ?? (b.coverDataUrl ? 'local' : b.coverUrl ? 'url' : 'none'),
      characterIds: Array.isArray(b.characterIds) ? b.characterIds : [],
      styleId: b.styleId ?? null,
      chapterWordCount: b.chapterWordCount ?? null,
      codex: {
        worldviewCore: b.codex?.worldviewCore ?? '',
        volumeOutline: b.codex?.volumeOutline ?? '',
        customEntries: Array.isArray(b.codex?.customEntries) ? b.codex.customEntries : [],
        contextBudget: b.codex?.contextBudget ?? null,
      },
      createdAt: b.createdAt ?? Date.now(),
      updatedAt: b.updatedAt ?? Date.now(),
    } as unknown as T;
  }
  if (store === 'chapters') {
    const c = record as unknown as Partial<Chapter>;
    const content = c.content ?? '';
    return {
      ...c,
      order: c.order ?? 1,
      title: c.title ?? `第${c.order ?? 1}章`,
      content,
      wordCount: typeof c.wordCount === 'number' ? c.wordCount : content.replace(/\s+/g, '').length,
      status: c.status ?? 'completed',
      createdAt: c.createdAt ?? Date.now(),
      updatedAt: c.updatedAt ?? Date.now(),
    } as unknown as T;
  }
  return record;
}

export async function getAllFromStore<T>(store: StoreName): Promise<T[]> {
  const db = await openMielleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const os = tx.objectStore(store);
    const req = os.getAll();
    req.onsuccess = () => {
      const rows = (req.result as T[]) ?? [];
      resolve(rows.map((r) => normalizeLegacyRecord(store, r)));
    };
    req.onerror = () => reject(normalizeDbError(req.error));
  });
}

export async function getFromStore<T>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await openMielleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () =>
      resolve(
        req.result !== undefined
          ? normalizeLegacyRecord(store, req.result as T)
          : undefined
      );
    req.onerror = () => reject(normalizeDbError(req.error));
  });
}

export async function putToStore<T>(
  store: StoreName,
  value: T,
  silentSync = false
): Promise<void> {
  const db = await openMielleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(normalizeDbError(tx.error));
    tx.onabort = () => reject(normalizeDbError(tx.error));
  });
  if (!silentSync) {
    broadcastDataChange(store);
  }
}

export async function deleteFromStore(store: StoreName, key: string): Promise<void> {
  const db = await openMielleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(normalizeDbError(tx.error));
    tx.onabort = () => reject(normalizeDbError(tx.error));
  });
  broadcastDataChange(store);
}

export async function getChaptersByBookId(bookId: string): Promise<Chapter[]> {
  const db = await openMielleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('chapters', 'readonly');
    const os = tx.objectStore('chapters');
    if (os.indexNames.contains('bookId')) {
      const req = os.index('bookId').getAll(bookId);
      req.onsuccess = () => {
        const list = ((req.result as Chapter[]) ?? [])
          .map((c) => normalizeLegacyRecord('chapters', c))
          .sort((a, b) => a.order - b.order);
        resolve(list);
      };
      req.onerror = () => reject(normalizeDbError(req.error));
    } else {
      const req = os.getAll();
      req.onsuccess = () => {
        const list = ((req.result as Chapter[]) ?? [])
          .filter((c) => c.bookId === bookId)
          .map((c) => normalizeLegacyRecord('chapters', c))
          .sort((a, b) => a.order - b.order);
        resolve(list);
      };
      req.onerror = () => reject(normalizeDbError(req.error));
    }
  });
}

/**
 * Save book with multi-tab conflict detection:
 * If another tab saved a newer updatedAt (> expectedUpdatedAt), preserve a conflict copy first.
 */
export async function saveBookSafe(
  book: Book,
  expectedUpdatedAt?: number
): Promise<{ saved: Book; conflictCopy?: Book }> {
  const existing = await getFromStore<Book>('books', book.id);
  let conflictCopy: Book | undefined;

  if (
    existing &&
    typeof expectedUpdatedAt === 'number' &&
    existing.updatedAt > expectedUpdatedAt &&
    !book.isConflictCopy
  ) {
    const stamp = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    conflictCopy = {
      ...existing,
      id: `book-conflict-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `${existing.title}-冲突副本-${stamp}`,
      isConflictCopy: true,
      updatedAt: Date.now(),
    };
    await putToStore('books', conflictCopy, true);
  }

  const nextBook: Book = {
    ...book,
    updatedAt: Date.now(),
  };
  await putToStore('books', nextBook);
  return { saved: nextBook, conflictCopy };
}

/**
 * Delete a book and cascade clean its chapters, drafts, and readingPosition.
 */
export async function deleteBookCascade(bookId: string): Promise<void> {
  const db = await openMielleDb();
  const chapters = await getChaptersByBookId(bookId);
  const drafts = (await getAllFromStore<DraftRecord>('drafts')).filter(
    (d) => d.bookId === bookId
  );

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['books', 'chapters', 'drafts'], 'readwrite');
    tx.objectStore('books').delete(bookId);
    const chStore = tx.objectStore('chapters');
    for (const ch of chapters) chStore.delete(ch.id);
    const drStore = tx.objectStore('drafts');
    for (const dr of drafts) drStore.delete(dr.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(normalizeDbError(tx.error));
    tx.onabort = () => reject(normalizeDbError(tx.error));
  });

  const prefs = loadPreferences();
  if (prefs.readingPosition?.bookId === bookId) {
    savePreferences({ readingPosition: null });
  }
  if (prefs.lastBookId === bookId) {
    savePreferences({ lastBookId: null });
  }

  broadcastDataChange('all', 'book-deleted');
}

export async function recordWritingStat(
  delta: Partial<Pick<DailyStat, 'wordsWritten' | 'wordsRead' | 'chaptersGenerated' | 'minutesActive'>>
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const existing = (await getFromStore<DailyStat>('stats', today)) ?? {
    id: today,
    date: today,
    wordsWritten: 0,
    wordsRead: 0,
    chaptersGenerated: 0,
    minutesActive: 0,
  };
  const next: DailyStat = {
    ...existing,
    wordsWritten: existing.wordsWritten + (delta.wordsWritten ?? 0),
    wordsRead: existing.wordsRead + (delta.wordsRead ?? 0),
    chaptersGenerated: existing.chaptersGenerated + (delta.chaptersGenerated ?? 0),
    minutesActive: existing.minutesActive + (delta.minutesActive ?? 0),
  };
  await putToStore('stats', next);
}

export async function cacheAudioBlob(trackId: string, blob: Blob): Promise<void> {
  const MAX_CACHE_BYTES = 500 * 1024 * 1024;
  const all = await getAllFromStore<AudioCacheEntry>('audioCache');
  all.sort((a, b) => a.cachedAt - b.cachedAt);

  let totalSize = all.reduce((sum, item) => sum + item.sizeBytes, 0) + blob.size;
  const toDelete: string[] = [];
  for (const item of all) {
    if (totalSize <= MAX_CACHE_BYTES) break;
    if (item.trackId === trackId) continue;
    totalSize -= item.sizeBytes;
    toDelete.push(item.id);
  }

  const db = await openMielleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('audioCache', 'readwrite');
    const store = tx.objectStore('audioCache');
    for (const id of toDelete) store.delete(id);
    store.put({
      id: trackId,
      trackId,
      blob,
      sizeBytes: blob.size,
      cachedAt: Date.now(),
    } satisfies AudioCacheEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(normalizeDbError(tx.error));
  });
}

export async function clearCacheOnly(): Promise<void> {
  const db = await openMielleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['audioCache', 'usage'], 'readwrite');
    tx.objectStore('audioCache').clear();
    tx.objectStore('usage').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(normalizeDbError(tx.error));
  });
  broadcastDataChange('all', 'cache-cleared');
}

export async function clearMusicDataConfirmed(): Promise<void> {
  const db = await openMielleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['musicTracks', 'musicPlaylists', 'audioCache'], 'readwrite');
    tx.objectStore('musicTracks').clear();
    tx.objectStore('musicPlaylists').clear();
    tx.objectStore('audioCache').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(normalizeDbError(tx.error));
  });
  broadcastDataChange('all', 'music-cleared');
}

export async function clearAllUserDataConfirmed(): Promise<void> {
  const db = await openMielleDb();
  const stores: StoreName[] = [
    'books',
    'chapters',
    'characters',
    'styles',
    'musicTracks',
    'musicPlaylists',
    'covers',
    'templates',
    'stats',
    'usage',
    'drafts',
    'audioCache',
  ];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    for (const name of stores) {
      tx.objectStore(name).clear();
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(normalizeDbError(tx.error));
  });
  localStorage.removeItem(SEEDED_FLAG);
  await ensureSeedData();
  broadcastDataChange('all', 'all-cleared');
}

export async function requestStoragePersistence(): Promise<{
  persisted: boolean;
  usageBytes: number;
  quotaBytes: number;
}> {
  let persisted = false;
  try {
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted && navigator.storage?.persist) {
      persisted = await navigator.storage.persist();
    }
  } catch {
    persisted = false;
  }

  let usageBytes = 0;
  let quotaBytes = 0;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage ?? 0;
      quotaBytes = est.quota ?? 0;
    }
  } catch {
    // ignore
  }

  return { persisted, usageBytes, quotaBytes };
}

export async function getStorageInfo(): Promise<{
  persisted: boolean;
  usageBytes: number;
  quotaBytes: number;
}> {
  let persisted = false;
  let usageBytes = 0;
  let quotaBytes = 0;
  try {
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage ?? 0;
      quotaBytes = est.quota ?? 0;
    }
  } catch {
    // ignore
  }
  return { persisted, usageBytes, quotaBytes };
}

export async function ensureSeedData(): Promise<void> {
  const existingCovers = await getAllFromStore<CoverItem>('covers');
  const existingSchemes = await getAllFromStore<AppearanceScheme>('appearanceSchemes');

  const now = Date.now();

  if (existingCovers.length === 0) {
    const presets: Array<{
      id: string;
      name: string;
      pattern: CoverItem['presetPattern'];
    }> = [
      { id: 'preset-cover-lines', name: '细竖线 · 素白', pattern: 'lines' },
      { id: 'preset-cover-frame', name: '方形框 · 留白', pattern: 'frame' },
      { id: 'preset-cover-gradient', name: '渐层灰 · 地平线', pattern: 'gradient' },
      { id: 'preset-cover-grid', name: '十字线 · 方印', pattern: 'grid' },
      { id: 'preset-cover-split', name: '对分墨 · 极简', pattern: 'split' },
      { id: 'preset-cover-circle', name: '同心圆 · 静谧', pattern: 'circle' },
    ];
    for (let i = 0; i < presets.length; i += 1) {
      const p = presets[i];
      await putToStore<CoverItem>(
        'covers',
        {
          id: p.id,
          name: p.name,
          group: 'preset',
          dataUrl: buildPresetSvgDataUrl(p.pattern!),
          presetPattern: p.pattern,
          isPreset: true,
          createdAt: now - (6 - i) * 1000,
        },
        true
      );
    }
  }

  if (existingSchemes.length === 0) {
    await putToStore<AppearanceScheme>(
      'appearanceSchemes',
      { id: 'scheme-light', name: '素白灰阶', mode: 'light', isBuiltIn: true, createdAt: now },
      true
    );
    await putToStore<AppearanceScheme>(
      'appearanceSchemes',
      { id: 'scheme-dark', name: '静夜墨灰', mode: 'dark', isBuiltIn: true, createdAt: now },
      true
    );
  }

  if (localStorage.getItem(SEEDED_FLAG)) return;

  const existingStyles = await getAllFromStore<WritingStyle>('styles');
  if (existingStyles.length === 0) {
    const styles: WritingStyle[] = [
      {
        id: 'style-1',
        name: '冷峻白描',
        description: '短句克制，注重动作与环境细节，少用形容词堆砌，保留留白感。',
        sample: '雨停在半夜三点。街灯照着湿透的石阶，他把旧表收进大衣内袋，转身走进巷口。',
        wordCount: 38,
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'style-2',
        name: '细腻心理',
        description: '侧重人物内心微澜、感官记忆与情绪铺陈，节奏舒缓沉静。',
        sample: '茶水凉下去的那一刻，她忽然记起十年前车站玻璃窗上的雾气，以及没说出口的半句话。',
        wordCount: 40,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'style-3',
        name: '快节奏悬疑',
        description: '强冲突开篇，短段落推进，每章结尾留有清晰悬念钩子。',
        sample: '门锁转动的声音响起时，桌上的录音笔只剩下最后十二秒电量。',
        wordCount: 30,
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      },
    ];
    for (const s of styles) await putToStore('styles', s, true);
  }

  const existingChars = await getAllFromStore<Character>('characters');
  if (existingChars.length === 0) {
    const chars: Character[] = [
      {
        id: 'char-1',
        name: '沈砚',
        role: '主角 / 钟表修复师',
        description: '三十四岁，沉默寡言，左耳听力微弱，习惯随身携带一枚停摆的怀表。',
        traits: '冷静、敏锐、守时',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'char-2',
        name: '林栖',
        role: '重要配角 / 档案管理员',
        description: '负责整理海港旧城区的失踪人口卷宗，擅长从泛黄纸页的日期差中找出异常。',
        traits: '细腻、执拗、记忆力惊人',
        createdAt: now,
        updatedAt: now,
      },
    ];
    for (const c of chars) await putToStore('characters', c, true);
  }

  const existingTemplates = await getAllFromStore<TemplateItem>('templates');
  if (existingTemplates.length === 0) {
    const tpls: TemplateItem[] = [
      {
        id: 'tpl-1',
        name: '零魔法蒸汽工业世界观',
        category: '世界规则',
        content: '这个世界不存在任何魔法或超自然灵力，一切奇观均建立在精密机械、发条齿轮与高压蒸汽之上。',
        createdAt: now,
      },
      {
        id: 'tpl-2',
        name: '禁用现代网络用语',
        category: '文风约束',
        content: '全篇叙事禁止出现现代网络流行词、现代缩写或跳戏的现代俚语，保持时代质感统一。',
        createdAt: now,
      },
    ];
    for (const t of tpls) await putToStore('templates', t, true);
  }

  const existingBooks = await getAllFromStore<Book>('books');
  if (existingBooks.length === 0) {
    const sampleBookId = 'book-sample-1';
    const sampleBook: Book = {
      id: sampleBookId,
      title: '雾港长夜',
      storyContent:
        '一座常年被海雾笼罩的工业港城里，旧钟楼的齿轮每隔七年就会出现一次三分钟的倒转。钟表修复师沈砚与档案员林栖在追查失踪船员名单时，发现那丢失的三分钟正指向十年前的一场沉船事故。',
      coverType: 'gallery',
      coverRef: 'preset-cover-lines',
      characterIds: ['char-1', 'char-2'],
      styleId: 'style-1',
      chapterWordCount: 3000,
      codex: {
        worldviewCore:
          '雾港是一座依托潮汐与蒸汽动力运转的沿海工业城，没有超自然力量，所有异象背后都有人为工程与时间记录偏差。',
        volumeOutline:
          '第一卷《潮声与刻度》：沈砚受委托修缮港口旧钟楼，发现内部多出一组不属于原设计图的铜制擒纵轮；随后与林栖对照船运档案，追查消失的三分钟。\n第二卷《深水日志》：深入旧船坞地下档案室，揭开十年前沉船改期的真正签署人。',
        customEntries: [
          {
            id: 'ce-1',
            title: '物理规则',
            content: '这个世界没有魔法，只有机械、蒸汽与钟表精密结构。',
            priority: 10,
          },
          {
            id: 'ce-2',
            title: '叙事禁忌',
            content: '不要提前剧透十年前沉船的幕后主使，保持线索逐步浮现。',
            priority: 5,
          },
        ],
        contextBudget: null,
      },
      createdAt: now - 3600000,
      updatedAt: now - 1800000,
    };
    await putToStore('books', sampleBook, true);

    const ch1Text = `海雾是在下午四点半压过防波堤的。\n\n沈砚站在修表铺的玻璃门后，用麂皮擦拭镜片上的水汽。街对面的蒸汽路灯刚被点亮，昏白的光晕在潮湿的石板路上切出一道模糊的边界。\n\n木门上的铜铃轻轻晃了一下。走进来的是码头管理处的档案员林栖，她手里捧着一只用油布裹紧的铁盒。\n\n“旧钟楼的主轴又停了，”林栖把铁盒放在工作台上，指节因为海风显得有些发白，“但这一次，塔顶的大钟比标准时间慢了整整三分钟。”\n\n沈砚没有立刻接话。他拧开台灯，把放大镜架在左眼上，掀开了铁盒上的油布。里面躺着一枚直径不过两寸的黄铜擒纵轮，齿牙边缘磨得极亮，明显被人反复拆装过。`;

    const ch2Text = `当晚十一点，旧钟楼底层铁门上的锁锈得几乎拧不动。\n\n林栖举着手提汽灯照亮窄梯，灯光沿着潮湿的砖墙向上爬升，照见墙面上一排排用粉笔写下的检修年份。越往上走，空气里的机油味与咸涩海风混得越重。\n\n“十年前的十月十七日，港口也有过一次三分钟的报时误差。”林栖翻开随身带的牛皮笔记本，纸页边缘微微卷起，“当天夜里，‘北风号’货轮就在外海触礁了。”\n\n沈砚蹲在主传动轴旁，将怀表贴在齿轮箱外壳上仔细听着里面的空转声。齿轮咬合的节奏里夹杂着一声极轻微的金属刮擦，像是有人把一块本不属于这座钟楼的零件，硬生生嵌进了旧日的时间里。`;

    await putToStore<Chapter>(
      'chapters',
      {
        id: 'ch-sample-1',
        bookId: sampleBookId,
        order: 1,
        title: '第一章 雾中铜铃',
        content: ch1Text,
        wordCount: ch1Text.replace(/\s+/g, '').length,
        status: 'completed',
        createdAt: now - 3500000,
        updatedAt: now - 3500000,
      },
      true
    );
    await putToStore<Chapter>(
      'chapters',
      {
        id: 'ch-sample-2',
        bookId: sampleBookId,
        order: 2,
        title: '第二章 消失的三分钟',
        content: ch2Text,
        wordCount: ch2Text.replace(/\s+/g, '').length,
        status: 'completed',
        createdAt: now - 1800000,
        updatedAt: now - 1800000,
      },
      true
    );

    await putToStore<DailyStat>(
      'stats',
      {
        id: new Date().toISOString().slice(0, 10),
        date: new Date().toISOString().slice(0, 10),
        wordsWritten: ch1Text.replace(/\s+/g, '').length + ch2Text.replace(/\s+/g, '').length,
        wordsRead: 420,
        chaptersGenerated: 2,
        minutesActive: 18,
      },
      true
    );
  }

  localStorage.setItem(SEEDED_FLAG, '1');
}

export async function exportFullBackupJson(): Promise<string> {
  const [
    books,
    chapters,
    characters,
    styles,
    appearanceSchemes,
    musicPlaylists,
    covers,
    templates,
    stats,
    usage,
    drafts,
  ] = await Promise.all([
    getAllFromStore<Book>('books'),
    getAllFromStore<Chapter>('chapters'),
    getAllFromStore<Character>('characters'),
    getAllFromStore<WritingStyle>('styles'),
    getAllFromStore<AppearanceScheme>('appearanceSchemes'),
    getAllFromStore<MusicPlaylist>('musicPlaylists'),
    getAllFromStore<CoverItem>('covers'),
    getAllFromStore<TemplateItem>('templates'),
    getAllFromStore<DailyStat>('stats'),
    getAllFromStore<UsageRecord>('usage'),
    getAllFromStore<DraftRecord>('drafts'),
  ]);

  const musicTracksRaw = await getAllFromStore<MusicTrack>('musicTracks');
  // Exclude large binary Blobs from JSON backup, keep metadata + lyrics
  const musicTracks = musicTracksRaw.map(({ fileBlob: _blob, ...rest }) => rest);

  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      preferences: loadPreferences(),
      stores: {
        books,
        chapters,
        characters,
        styles,
        appearanceSchemes,
        musicPlaylists,
        musicTracks,
        covers,
        templates,
        stats,
        usage,
        drafts,
      },
    },
    null,
    2
  );
}

export async function importBackupJson(jsonText: string): Promise<void> {
  const parsed = JSON.parse(jsonText) as {
    preferences?: Record<string, unknown>;
    stores?: Record<string, unknown[]>;
  };
  if (!parsed || typeof parsed !== 'object' || !parsed.stores) {
    throw new Error('无效的备份文件格式');
  }

  const allowedStores: StoreName[] = [
    'books',
    'chapters',
    'characters',
    'styles',
    'appearanceSchemes',
    'musicPlaylists',
    'musicTracks',
    'covers',
    'templates',
    'stats',
    'usage',
    'drafts',
  ];

  const db = await openMielleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(allowedStores, 'readwrite');
    for (const storeName of allowedStores) {
      const items = parsed.stores?.[storeName];
      if (!Array.isArray(items)) continue;
      const os = tx.objectStore(storeName);
      for (const item of items) {
        if (item && typeof item === 'object') {
          os.put(item);
        }
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(normalizeDbError(tx.error));
  });

  if (parsed.preferences) {
    savePreferences(parsed.preferences as Partial<ReturnType<typeof loadPreferences>>);
  }
  broadcastDataChange('all', 'backup-imported');
}
