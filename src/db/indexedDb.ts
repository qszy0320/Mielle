import {
  AiPersonaSetting,
  AppearanceScheme,
  Book,
  BookGroup,
  BookList,
  Bookmark,
  BookProgress,
  BookReview,
  CachedAudioItem,
  Chapter,
  ChapterSegComments,
  CharacterCard,
  CharacterDetailField,
  CoverItem,
  DailyStatRecord,
  FullBackupPayload,
  GenerationDraft,
  GenerationLog,
  MusicPlaylist,
  MusicTrack,
  PromptTemplate,
  ReaderFontItem,
  ReaderHighlight,
  ReadingNote,
  ReadingSession,
  StoredImage,
  UsageRecord,
  Volume,
  WorldBook,
  WritingStyle,
} from '../types/models';
import { createDefaultAiPersonaSetting, normalizeAiPersonaSetting } from '../utils/aiPersona';
import { normalizeAllChaptersSequence } from '../utils/chapter';
import {
  BUILTIN_PROMPT_TEMPLATES,
  loadAppSettings,
  migrateLegacyLocalStorage,
  STORAGE_KEYS,
} from '../utils/storage';
import { BUILTIN_DEFAULT_SCHEME } from '../utils/theme';
import { normalizeWorldBook } from '../utils/worldbook';

const DB_NAME = 'mielle-db';
const DB_VERSION = 9;

// 迁移匹配用的旧版 IndexedDB 名称正则与已知候选库名（仅用于静默迁移，用户界面不可见）
const LEGACY_DB_NAME_PATTERN = /(moge|mo-ge|mook|ink-pavilion|墨阁)/i;
const LEGACY_DB_CANDIDATES = ['moge_novel_db', 'moge-db', 'mo-ge', 'mook', 'ink-pavilion'];

export const STORES = {
  BOOKS: 'books',
  VOLUMES: 'volumes',
  CHAPTERS: 'chapters',
  CHARACTERS: 'characters',
  WORLDBOOKS: 'worldbooks',
  SETTINGS: 'settings',
  STYLES: 'styles',
  APPEARANCE_SCHEMES: 'appearanceSchemes',
  COVERS: 'covers',
  IMAGES: 'images',
  FONTS: 'fonts',
  HIGHLIGHTS: 'highlights',
  DRAFTS: 'drafts',
  MUSIC_TRACKS: 'musicTracks',
  MUSIC_PLAYLISTS: 'musicPlaylists',
  AUDIO_CACHE: 'audioCache',
  STATS: 'stats',
  BOOK_PROGRESS: 'bookProgress',
  SESSIONS: 'readingSessions',
  NOTES: 'notes',
  BOOKMARKS: 'bookmarks',
  SEG_COMMENTS: 'segComments',
  REVIEWS: 'reviews',
  GROUPS: 'bookGroups',
  LISTS: 'bookLists',
  TEMPLATES: 'promptTemplates',
  LOGS: 'generationLogs',
  USAGE: 'usageRecords',
} as const;

type StoreName = (typeof STORES)[keyof typeof STORES];

export class StorageQuotaError extends Error {
  constructor(message = '存储空间不足，请在设置中清理缓存或删掉部分本地图片/音频') {
    super(message);
    this.name = 'StorageQuotaError';
  }
}

export function isQuotaError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof StorageQuotaError) return true;
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    name === 'QuotaExceededError' ||
    /quota|exceeded|storage/i.test(name) ||
    /quotaexceeded|存储空间不足/i.test(msg)
  );
}

function wrapDbError(err: unknown): Error {
  if (isQuotaError(err)) {
    return new StorageQuotaError();
  }
  return err instanceof Error ? err : new Error(String(err || '数据库读写失败'));
}

function applyIndexedDbUpgrade(db: IDBDatabase) {
  const storeNames: StoreName[] = Object.values(STORES);
  for (const name of storeNames) {
    if (!db.objectStoreNames.contains(name)) {
      const keyPath = name === STORES.BOOK_PROGRESS ? 'bookId' : 'id';
      const store = db.createObjectStore(name, { keyPath });
      if (name === STORES.CHAPTERS || name === STORES.VOLUMES) {
        store.createIndex('bookId', 'bookId', { unique: false });
      }
      if (name === STORES.SESSIONS) {
        store.createIndex('date', 'date', { unique: false });
        store.createIndex('bookId', 'bookId', { unique: false });
      }
      if (name === STORES.STATS) {
        store.createIndex('date', 'date', { unique: false });
      }
      if (name === STORES.NOTES || name === STORES.BOOKMARKS || name === STORES.REVIEWS || name === STORES.HIGHLIGHTS) {
        store.createIndex('bookId', 'bookId', { unique: false });
      }
      if (name === STORES.SEG_COMMENTS) {
        store.createIndex('bookId', 'bookId', { unique: false });
        store.createIndex('chapterId', 'chapterId', { unique: false });
      }
      if (name === STORES.USAGE) {
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('configId', 'configId', { unique: false });
      }
      if (name === STORES.DRAFTS) {
        store.createIndex('bookId', 'bookId', { unique: false });
      }
      if (name === STORES.IMAGES) {
        store.createIndex('usage', 'usage', { unique: false });
      }
      if (name === STORES.AUDIO_CACHE) {
        store.createIndex('trackId', 'trackId', { unique: false });
        store.createIndex('lastPlayedAt', 'lastPlayedAt', { unique: false });
      }
    }
  }
}

function openDbAtVersion(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req =
      typeof version === 'number'
        ? indexedDB.open(DB_NAME, version)
        : indexedDB.open(DB_NAME);
    req.onupgradeneeded = () => {
      applyIndexedDbUpgrade(req.result);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function openDb(): Promise<IDBDatabase> {
  try {
    return await openDbAtVersion(DB_VERSION);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'VersionError') {
      const existing = await openDbAtVersion();
      const missingAny = Object.values(STORES).some(
        (name) => !existing.objectStoreNames.contains(name)
      );
      if (missingAny) {
        const nextVer = existing.version + 1;
        existing.close();
        try {
          return await openDbAtVersion(nextVer);
        } catch (upgradeErr) {
          throw wrapDbError(upgradeErr);
        }
      }
      return existing;
    }
    throw wrapDbError(err);
  }
}

function openExistingDbReadonly(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let existed = true;
    try {
      const req = indexedDB.open(name);
      req.onupgradeneeded = () => {
        existed = false;
        req.transaction?.abort();
      };
      req.onsuccess = () => {
        if (!existed) {
          req.result.close();
          resolve(null);
        } else {
          resolve(req.result);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readAllFromRawStore(db: IDBDatabase, storeName: string): Promise<any[]> {
  return new Promise((resolve) => {
    if (!db.objectStoreNames.contains(storeName)) {
      resolve([]);
      return;
    }
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function getAll<T>(storeName: StoreName): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result || []) as T[]);
    req.onerror = () => reject(wrapDbError(req.error));
  });
}

async function getOne<T>(storeName: StoreName, id: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve((req.result || undefined) as T | undefined);
    req.onerror = () => reject(wrapDbError(req.error));
  });
}

async function putItem<T>(storeName: StoreName, item: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(wrapDbError(tx.error));
    tx.onabort = () => reject(wrapDbError(tx.error));
  });
}

async function deleteItem(storeName: StoreName, id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(wrapDbError(tx.error));
  });
}

async function clearStore(storeName: StoreName): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(wrapDbError(tx.error));
  });
}

async function bulkPut<T>(storeName: StoreName, items: T[]): Promise<void> {
  if (items.length === 0) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(wrapDbError(tx.error));
    tx.onabort = () => reject(wrapDbError(tx.error));
  });
}

export const DEFAULT_DETAIL_FIELD_LABELS = [
  '性格关键词',
  '外貌特征',
  '核心动机',
  '背景故事',
  '语言风格',
  '秘密伏笔',
];

export function createDefaultDetailFields(initialValues?: Partial<Record<string, string>>): CharacterDetailField[] {
  return DEFAULT_DETAIL_FIELD_LABELS.map((label, idx) => ({
    id: `fld_${idx}_${label}`,
    label,
    value: initialValues?.[label] || '',
    order: idx,
  }));
}

export function computeSummaryCache(fields: CharacterDetailField[]): string {
  return [...fields]
    .sort((a, b) => a.order - b.order)
    .filter((f) => f.label.trim() && f.value.trim())
    .map((f) => `${f.label.trim()}：${f.value.trim()}`)
    .join('\n');
}

export function normalizeCharacter(raw: any): CharacterCard {
  const roleName = raw.roleName || raw.name || '未命名角色';
  const positionMap: Record<string, CharacterCard['position']> = {
    主角: '主角',
    配角: '配角',
    反派: '反派',
    路人: '路人',
  };

  const traits: string[] = Array.isArray(raw.traits)
    ? raw.traits
    : typeof raw.traits === 'string'
    ? raw.traits
        .split(/[,，、\s]+/)
        .map((s: string) => s.trim())
        .filter(Boolean)
    : [];

  const linkedBookIds: string[] = Array.isArray(raw.linkedBookIds)
    ? Array.from(new Set(raw.linkedBookIds.filter((x: any) => typeof x === 'string' && x.trim())))
    : raw.bookId
    ? [String(raw.bookId)]
    : [];

  let detailFields: CharacterDetailField[];
  if (Array.isArray(raw.detailFields) && raw.detailFields.length > 0) {
    detailFields = raw.detailFields.map((f: any, idx: number) => ({
      id: String(f.id || `fld_${idx}`),
      label: String(f.label || `字段 ${idx + 1}`),
      value: String(f.value || ''),
      order: typeof f.order === 'number' ? f.order : idx,
    }));
  } else {
    detailFields = createDefaultDetailFields({
      性格关键词: traits.join('、'),
      外貌特征: raw.appearance || '',
      核心动机: raw.motivation || '',
      背景故事: raw.background || raw.bio || '',
      语言风格: raw.speechStyle || '',
      秘密伏笔: raw.secret || '',
    });
  }

  const traitField = detailFields.find((f) => f.label.includes('性格'));
  const syncedTraits =
    traitField && traitField.value.trim()
      ? traitField.value
          .split(/[,，、\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : traits;

  const summaryCache = computeSummaryCache(detailFields);

  return {
    id: raw.id,
    linkedBookIds,
    profileMode: raw.profileMode === 'free' ? 'free' : 'detail',
    detailFields,
    freeText: typeof raw.freeText === 'string' ? raw.freeText : '',
    tags: Array.isArray(raw.tags) ? raw.tags.filter((x: any) => typeof x === 'string') : [],
    includeInContext: raw.includeInContext !== undefined ? Boolean(raw.includeInContext) : true,
    summaryCache,
    roleName,
    realName: raw.realName || raw.name || '',
    aliases: Array.isArray(raw.aliases) ? raw.aliases : [],
    avatarImageId: raw.avatarImageId,
    avatar: raw.avatar,
    position: positionMap[raw.position] || positionMap[raw.role] || '配角',
    gender: raw.gender || '',
    age: raw.age || '',
    identity: raw.identity || raw.role || '',
    traits: syncedTraits,
    appearance: raw.appearance || '',
    motivation: raw.motivation || '',
    background: raw.background || raw.bio || '',
    speechStyle: raw.speechStyle || '',
    secret: raw.secret || '',
    relations: Array.isArray(raw.relations) ? raw.relations : [],
    createdAt: raw.createdAt || Date.now(),
    updatedAt: raw.updatedAt || Date.now(),
  };
}

let migrationPromise: Promise<void> | null = null;

export function runStartupMigration(): Promise<void> {
  if (migrationPromise) return migrationPromise;
  migrationPromise = (async () => {
    try {
      migrateLegacyLocalStorage();
      if (localStorage.getItem(STORAGE_KEYS.MIGRATED_FLAG) === 'true') {
        return;
      }

      const dbNames = new Set<string>(LEGACY_DB_CANDIDATES);
      if (typeof indexedDB.databases === 'function') {
        try {
          const infos = await indexedDB.databases();
          for (const info of infos) {
            if (info.name && info.name !== DB_NAME && LEGACY_DB_NAME_PATTERN.test(info.name)) {
              dbNames.add(info.name);
            }
          }
        } catch {
          // ignore
        }
      }

      const legacyNamesToCheck = Array.from(dbNames).filter(
        (n) => n !== DB_NAME && LEGACY_DB_NAME_PATTERN.test(n)
      );

      for (const oldName of legacyNamesToCheck) {
        const oldDb = await openExistingDbReadonly(oldName);
        if (!oldDb) continue;

        try {
          const storeKeys = Object.values(STORES);
          const collected: Partial<Record<StoreName, any[]>> = {};
          let hasAnyRecord = false;

          for (const s of storeKeys) {
            const items = await readAllFromRawStore(oldDb, s);
            if (items.length > 0) hasAnyRecord = true;
            collected[s] = items;
          }

          if (hasAnyRecord) {
            const targetDb = await openDb();
            await new Promise<void>((resolve, reject) => {
              const writableStores = storeKeys.filter((s) => targetDb.objectStoreNames.contains(s));
              const tx = targetDb.transaction(writableStores, 'readwrite');
              for (const s of writableStores) {
                const items = collected[s] || [];
                const store = tx.objectStore(s);
                for (const item of items) {
                  const normalized = s === STORES.CHARACTERS ? normalizeCharacter(item) : item;
                  store.put(normalized);
                }
              }
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
              tx.onabort = () => reject(tx.error);
            });
          }
        } finally {
          oldDb.close();
        }
      }

      localStorage.setItem(STORAGE_KEYS.MIGRATED_FLAG, 'true');
    } catch {
      // ignore
    }
  })();

  return migrationPromise;
}

export const BUILTIN_PRESET_COVERS: CoverItem[] = [
  {
    id: 'preset_cover_0',
    name: '素笺 · 细线',
    sourceType: 'preset',
    presetIndex: 0,
    isPreset: true,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: 'preset_cover_1',
    name: '墨印 · 方框',
    sourceType: 'preset',
    presetIndex: 1,
    isPreset: true,
    createdAt: 1700000001000,
    updatedAt: 1700000001000,
  },
  {
    id: 'preset_cover_2',
    name: '石碑 · 渐层',
    sourceType: 'preset',
    presetIndex: 2,
    isPreset: true,
    createdAt: 1700000002000,
    updatedAt: 1700000002000,
  },
  {
    id: 'preset_cover_3',
    name: '线装 · 竖栏',
    sourceType: 'preset',
    presetIndex: 3,
    isPreset: true,
    createdAt: 1700000003000,
    updatedAt: 1700000003000,
  },
  {
    id: 'preset_cover_4',
    name: '雾霭 · 同心',
    sourceType: 'preset',
    presetIndex: 4,
    isPreset: true,
    createdAt: 1700000004000,
    updatedAt: 1700000004000,
  },
  {
    id: 'preset_cover_5',
    name: '夜读 · 极简',
    sourceType: 'preset',
    presetIndex: 5,
    isPreset: true,
    createdAt: 1700000005000,
    updatedAt: 1700000005000,
  },
];

export function normalizeBook(raw: any): Book {
  const settings = raw?.settings || {};
  return {
    ...raw,
    groupIds: Array.isArray(raw?.groupIds) ? raw.groupIds : [],
    tags: Array.isArray(raw?.tags) ? raw.tags : [],
    customSettings: Array.isArray(raw?.customSettings) ? raw.customSettings : [],
    linkedWorldBookIds: Array.isArray(raw?.linkedWorldBookIds)
      ? Array.from(
          new Set(raw.linkedWorldBookIds.filter((x: unknown) => typeof x === 'string' && x.trim()))
        )
      : [],
    chapterWordCount:
      raw?.chapterWordCount === undefined ? null : raw.chapterWordCount,
    styleId: raw?.styleId ?? raw?.lastStyleId,
    settings: {
      worldview: settings.worldview || '',
      style: settings.style || '',
      forbiddenWords: settings.forbiddenWords || '',
      perspective: settings.perspective || '第三人称',
      recentContextChars:
        typeof settings.recentContextChars === 'number' ? settings.recentContextChars : 2000,
      tokenBudget:
        settings.tokenBudget === undefined || settings.tokenBudget === null
          ? null
          : Number(settings.tokenBudget) > 0
          ? Number(settings.tokenBudget)
          : null,
      targetChapterWords: settings.targetChapterWords,
    },
  };
}

export function normalizeStyle(raw: any): WritingStyle {
  const now = Date.now();
  return {
    id: String(raw?.id || `style_${now}`),
    name: String(raw?.name || '未命名文风'),
    content:
      typeof raw?.content === 'string'
        ? raw.content
        : typeof raw?.description === 'string'
          ? raw.description
          : '',
    example:
      typeof raw?.example === 'string'
        ? raw.example
        : typeof raw?.sample === 'string'
          ? raw.sample
          : undefined,
    isDefault: Boolean(raw?.isDefault),
    createdAt: typeof raw?.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : now,
  };
}

export async function ensureTemplatesInitialized(): Promise<PromptTemplate[]> {
  const existing = await getAll<PromptTemplate>(STORES.TEMPLATES);
  if (existing.length > 0) return existing;
  await bulkPut(STORES.TEMPLATES, BUILTIN_PROMPT_TEMPLATES);
  return BUILTIN_PROMPT_TEMPLATES;
}

export async function ensureAppearanceSchemesInitialized(): Promise<AppearanceScheme[]> {
  const existing = await getAll<AppearanceScheme>(STORES.APPEARANCE_SCHEMES);
  const hasDefault = existing.some((s) => s.id === BUILTIN_DEFAULT_SCHEME.id);
  if (!hasDefault) {
    await putItem(STORES.APPEARANCE_SCHEMES, BUILTIN_DEFAULT_SCHEME);
    return [BUILTIN_DEFAULT_SCHEME, ...existing];
  }
  return existing;
}

export async function ensureCoversInitialized(): Promise<CoverItem[]> {
  const existing = await getAll<CoverItem>(STORES.COVERS);
  const existingIds = new Set(existing.map((c) => c.id));
  const missing = BUILTIN_PRESET_COVERS.filter((p) => !existingIds.has(p.id));
  if (missing.length > 0) {
    await bulkPut(STORES.COVERS, missing);
    return [...missing, ...existing];
  }
  return existing;
}

export const dbApi = {
  // Books
  getBooks: async () => {
    const raw = await getAll<any>(STORES.BOOKS);
    return raw.map(normalizeBook);
  },
  saveBook: (book: Book) => putItem(STORES.BOOKS, normalizeBook(book)),
  deleteBookCascade: async (bookId: string) => {
    const books = await getAll<Book>(STORES.BOOKS);
    const targetBook = books.find((b) => b.id === bookId);
    await deleteItem(STORES.BOOKS, bookId);
    if (targetBook?.coverImageId) {
      await dbApi.deleteImageIfUnreferenced(targetBook.coverImageId);
    }
    const [chapters, volumes, chars, notes, highlights, bookmarks, segComments, reviews, drafts, sessions, dailyStats] =
      await Promise.all([
        getAll<Chapter>(STORES.CHAPTERS),
        getAll<Volume>(STORES.VOLUMES),
        getAll<any>(STORES.CHARACTERS),
        getAll<ReadingNote>(STORES.NOTES),
        getAll<ReaderHighlight>(STORES.HIGHLIGHTS),
        getAll<Bookmark>(STORES.BOOKMARKS),
        getAll<ChapterSegComments>(STORES.SEG_COMMENTS),
        getAll<BookReview>(STORES.REVIEWS),
        getAll<GenerationDraft>(STORES.DRAFTS),
        getAll<ReadingSession>(STORES.SESSIONS),
        getAll<DailyStatRecord>(STORES.STATS),
      ]);
    const charsToUpdate = chars
      .map(normalizeCharacter)
      .filter((c) => c.linkedBookIds.includes(bookId))
      .map((c) => ({
        ...c,
        linkedBookIds: c.linkedBookIds.filter((id) => id !== bookId),
      }));

    const statTasks: Promise<void>[] = [];
    for (const ds of dailyStats) {
      if (!ds || !Array.isArray(ds.books)) continue;
      if (ds.books.some((b) => b.bookId === bookId)) {
        const nextBooks = ds.books.filter((b) => b.bookId !== bookId);
        if (nextBooks.length === 0) {
          statTasks.push(deleteItem(STORES.STATS, ds.id));
        } else {
          const seconds = nextBooks.reduce((acc, b) => acc + (b.seconds || 0), 0);
          const words = nextBooks.reduce((acc, b) => acc + (b.words || 0), 0);
          statTasks.push(putItem(STORES.STATS, { ...ds, books: nextBooks, seconds, words }));
        }
      }
    }

    await Promise.all([
      deleteItem(STORES.BOOK_PROGRESS, bookId),
      ...chapters.filter((c) => c.bookId === bookId).map((c) => deleteItem(STORES.CHAPTERS, c.id)),
      ...volumes.filter((v) => v.bookId === bookId).map((v) => deleteItem(STORES.VOLUMES, v.id)),
      ...charsToUpdate.map((c) => putItem(STORES.CHARACTERS, c)),
      ...notes.filter((n) => n.bookId === bookId).map((n) => deleteItem(STORES.NOTES, n.id)),
      ...highlights.filter((h) => h.bookId === bookId).map((h) => deleteItem(STORES.HIGHLIGHTS, h.id)),
      ...bookmarks.filter((b) => b.bookId === bookId).map((b) => deleteItem(STORES.BOOKMARKS, b.id)),
      ...segComments.filter((sc) => sc.bookId === bookId).map((sc) => deleteItem(STORES.SEG_COMMENTS, sc.id)),
      ...reviews.filter((r) => r.bookId === bookId).map((r) => deleteItem(STORES.REVIEWS, r.id)),
      ...drafts.filter((d) => d.bookId === bookId).map((d) => deleteItem(STORES.DRAFTS, d.id)),
      ...sessions.filter((s) => s.bookId === bookId).map((s) => deleteItem(STORES.SESSIONS, s.id)),
      ...statTasks,
    ]);
  },

  // Volumes
  getVolumes: () => getAll<Volume>(STORES.VOLUMES),
  saveVolume: (volume: Volume) => putItem(STORES.VOLUMES, volume),
  deleteVolume: (id: string) => deleteItem(STORES.VOLUMES, id),

  // Chapters
  getChapters: () => getAll<Chapter>(STORES.CHAPTERS),
  saveChapter: (chapter: Chapter) => putItem(STORES.CHAPTERS, chapter),
  bulkSaveChapters: (chapters: Chapter[]) => bulkPut(STORES.CHAPTERS, chapters),
  deleteChapter: (id: string) => deleteItem(STORES.CHAPTERS, id),

  // Characters
  getCharacters: async () => {
    const list = await getAll<any>(STORES.CHARACTERS);
    return list.map(normalizeCharacter);
  },
  saveCharacter: (char: CharacterCard) => putItem(STORES.CHARACTERS, normalizeCharacter(char)),
  deleteCharacter: async (id: string) => {
    const existing = await getOne<CharacterCard>(STORES.CHARACTERS, id);
    await deleteItem(STORES.CHARACTERS, id);
    if (existing?.avatarImageId) {
      await dbApi.deleteImageIfUnreferenced(existing.avatarImageId);
    }
  },

  // WorldBooks
  getWorldBooks: async () => {
    const list = await getAll<any>(STORES.WORLDBOOKS);
    return list.map(normalizeWorldBook);
  },
  saveWorldBook: (wb: WorldBook) => putItem(STORES.WORLDBOOKS, normalizeWorldBook(wb)),
  deleteWorldBook: async (id: string) => {
    await deleteItem(STORES.WORLDBOOKS, id);
  },

  // AI Persona Setting (stored in STORES.SETTINGS under id: 'aiPersona')
  getAiPersona: async (): Promise<AiPersonaSetting> => {
    const existing = await getOne<AiPersonaSetting>(STORES.SETTINGS, 'aiPersona');
    if (!existing) {
      const def = createDefaultAiPersonaSetting();
      await putItem(STORES.SETTINGS, def);
      return def;
    }
    return normalizeAiPersonaSetting(existing);
  },
  saveAiPersona: (setting: AiPersonaSetting) =>
    putItem(STORES.SETTINGS, normalizeAiPersonaSetting(setting)),

  // Writing Styles
  getStyles: async () => {
    const raw = await getAll<any>(STORES.STYLES);
    return raw.map(normalizeStyle);
  },
  saveStyle: (style: WritingStyle) => putItem(STORES.STYLES, normalizeStyle(style)),
  deleteStyle: (id: string) => deleteItem(STORES.STYLES, id),
  setDefaultStyle: async (id: string | null) => {
    const all = await getAll<any>(STORES.STYLES);
    const updated = all.map((s) => ({
      ...normalizeStyle(s),
      isDefault: id !== null && s.id === id,
    }));
    await bulkPut(STORES.STYLES, updated);
  },

  // Cover Gallery
  getCovers: ensureCoversInitialized,
  saveCover: (cover: CoverItem) => putItem(STORES.COVERS, cover),
  deleteCover: async (id: string) => {
    if (BUILTIN_PRESET_COVERS.some((p) => p.id === id)) return;
    const existing = await getOne<CoverItem>(STORES.COVERS, id);
    await deleteItem(STORES.COVERS, id);
    if (existing?.imageId) {
      await dbApi.deleteImageIfUnreferenced(existing.imageId);
    }
  },

  // Images Blob Store
  getImage: (id: string) => getOne<StoredImage>(STORES.IMAGES, id),
  getAllImages: () => getAll<StoredImage>(STORES.IMAGES),
  saveImage: (img: StoredImage) => putItem(STORES.IMAGES, img),
  deleteImage: (id: string) => deleteItem(STORES.IMAGES, id),
  deleteImageIfUnreferenced: async (imageId: string): Promise<boolean> => {
    if (!imageId) return false;
    const [books, covers, chars, schemes, tracks, playlists] = await Promise.all([
      getAll<Book>(STORES.BOOKS),
      getAll<CoverItem>(STORES.COVERS),
      getAll<CharacterCard>(STORES.CHARACTERS),
      getAll<AppearanceScheme>(STORES.APPEARANCE_SCHEMES),
      getAll<MusicTrack>(STORES.MUSIC_TRACKS),
      getAll<MusicPlaylist>(STORES.MUSIC_PLAYLISTS),
    ]);
    const settings = loadAppSettings();
    const stillUsed =
      books.some((b) => b.coverImageId === imageId) ||
      covers.some((c) => c.imageId === imageId) ||
      chars.some((c) => c.avatarImageId === imageId) ||
      schemes.some(
        (s) =>
          s.background?.imageId === imageId ||
          s.topbar?.imageId === imageId ||
          s.tabbar?.imageId === imageId
      ) ||
      tracks.some((t) => t.coverImageId === imageId) ||
      playlists.some((p) => p.coverImageId === imageId) ||
      settings.avatarImageId === imageId ||
      settings.readerCustomBg?.imageId === imageId;

    if (stillUsed) return false;
    await deleteItem(STORES.IMAGES, imageId);
    return true;
  },

  // Music Tracks & Playlists & Audio Cache
  getMusicTracks: () => getAll<MusicTrack>(STORES.MUSIC_TRACKS),
  saveMusicTrack: (track: MusicTrack) => putItem(STORES.MUSIC_TRACKS, track),
  saveMusicTracks: (tracks: MusicTrack[]) => bulkPut(STORES.MUSIC_TRACKS, tracks),
  deleteMusicTrack: async (id: string) => {
    const existing = await getOne<MusicTrack>(STORES.MUSIC_TRACKS, id);
    await deleteItem(STORES.MUSIC_TRACKS, id);
    if (existing?.coverImageId) {
      await dbApi.deleteImageIfUnreferenced(existing.coverImageId);
    }
    const caches = await getAll<CachedAudioItem>(STORES.AUDIO_CACHE);
    for (const c of caches) {
      if (c.trackId === id) {
        await deleteItem(STORES.AUDIO_CACHE, c.id);
      }
    }
  },
  getMusicPlaylists: () => getAll<MusicPlaylist>(STORES.MUSIC_PLAYLISTS),
  saveMusicPlaylist: (pl: MusicPlaylist) => putItem(STORES.MUSIC_PLAYLISTS, pl),
  deleteMusicPlaylist: async (id: string) => {
    const existing = await getOne<MusicPlaylist>(STORES.MUSIC_PLAYLISTS, id);
    await deleteItem(STORES.MUSIC_PLAYLISTS, id);
    if (existing?.coverImageId) {
      await dbApi.deleteImageIfUnreferenced(existing.coverImageId);
    }
  },
  getCachedAudioByTrackId: async (trackId: string): Promise<CachedAudioItem | undefined> => {
    const all = await getAll<CachedAudioItem>(STORES.AUDIO_CACHE);
    return all.find((x) => x.trackId === trackId);
  },
  saveCachedAudio: async (item: CachedAudioItem, maxBytes = 500 * 1024 * 1024): Promise<void> => {
    const existing = await getAll<CachedAudioItem>(STORES.AUDIO_CACHE);
    const filtered = existing.filter((x) => x.trackId !== item.trackId && x.id !== item.id);
    filtered.sort((a, b) => (a.lastPlayedAt || a.createdAt) - (b.lastPlayedAt || b.createdAt));
    let totalBytes = filtered.reduce((sum, x) => sum + (x.bytes || x.blob.size || 0), 0) + item.bytes;
    while (totalBytes > maxBytes && filtered.length > 0) {
      const oldest = filtered.shift();
      if (oldest) {
        totalBytes -= oldest.bytes || oldest.blob.size || 0;
        await deleteItem(STORES.AUDIO_CACHE, oldest.id);
      }
    }
    await putItem(STORES.AUDIO_CACHE, item);
  },
  clearMusicData: async (): Promise<void> => {
    await Promise.all([
      clearStore(STORES.MUSIC_TRACKS),
      clearStore(STORES.MUSIC_PLAYLISTS),
      clearStore(STORES.AUDIO_CACHE),
    ]);
  },

  // Generation Drafts
  getDrafts: () => getAll<GenerationDraft>(STORES.DRAFTS),
  saveDraft: (draft: GenerationDraft) => putItem(STORES.DRAFTS, draft),
  deleteDraft: (id: string) => deleteItem(STORES.DRAFTS, id),
  clearDrafts: () => clearStore(STORES.DRAFTS),

  // Appearance Schemes
  getAppearanceSchemes: ensureAppearanceSchemesInitialized,
  saveAppearanceScheme: (scheme: AppearanceScheme) => putItem(STORES.APPEARANCE_SCHEMES, scheme),
  deleteAppearanceScheme: async (id: string) => {
    if (id === BUILTIN_DEFAULT_SCHEME.id) return;
    const existing = await getOne<AppearanceScheme>(STORES.APPEARANCE_SCHEMES, id);
    await deleteItem(STORES.APPEARANCE_SCHEMES, id);
    if (existing?.background?.imageId) await dbApi.deleteImageIfUnreferenced(existing.background.imageId);
    if (existing?.topbar?.imageId) await dbApi.deleteImageIfUnreferenced(existing.topbar.imageId);
    if (existing?.tabbar?.imageId) await dbApi.deleteImageIfUnreferenced(existing.tabbar.imageId);
  },

  // Sessions & BookProgress & DailyStats
  getSessions: () => getAll<ReadingSession>(STORES.SESSIONS),
  saveSession: (session: ReadingSession) => putItem(STORES.SESSIONS, session),
  deleteSession: (id: string) => deleteItem(STORES.SESSIONS, id),
  getBookProgresses: () => getAll<BookProgress>(STORES.BOOK_PROGRESS),
  saveBookProgress: (progress: BookProgress) => putItem(STORES.BOOK_PROGRESS, progress),
  deleteBookProgress: (bookId: string) => deleteItem(STORES.BOOK_PROGRESS, bookId),
  getDailyStats: () => getAll<DailyStatRecord>(STORES.STATS),
  saveDailyStat: (stat: DailyStatRecord) => putItem(STORES.STATS, stat),
  deleteDailyStat: (dateId: string) => deleteItem(STORES.STATS, dateId),

  // Fonts (Custom Reader Fonts)
  getFonts: () => getAll<ReaderFontItem>(STORES.FONTS),
  saveFont: (font: ReaderFontItem) => putItem(STORES.FONTS, font),
  deleteFont: (id: string) => deleteItem(STORES.FONTS, id),

  // Notes & Highlights
  getNotes: () => getAll<ReadingNote>(STORES.NOTES),
  saveNote: (note: ReadingNote) => putItem(STORES.NOTES, note),
  deleteNote: (id: string) => deleteItem(STORES.NOTES, id),
  getHighlights: () => getAll<ReaderHighlight>(STORES.HIGHLIGHTS),
  saveHighlight: (h: ReaderHighlight) => putItem(STORES.HIGHLIGHTS, h),
  deleteHighlight: (id: string) => deleteItem(STORES.HIGHLIGHTS, id),

  // Bookmarks
  getBookmarks: () => getAll<Bookmark>(STORES.BOOKMARKS),
  saveBookmark: (bm: Bookmark) => putItem(STORES.BOOKMARKS, bm),
  deleteBookmark: (id: string) => deleteItem(STORES.BOOKMARKS, id),

  // Segment Comments (段评)
  ensureReady: async () => {
    await openDb();
  },
  getSegComments: () => getAll<ChapterSegComments>(STORES.SEG_COMMENTS),
  saveSegComments: (record: ChapterSegComments) => putItem(STORES.SEG_COMMENTS, record),
  deleteSegComments: (id: string) => deleteItem(STORES.SEG_COMMENTS, id),
  deleteSegCommentsByChapter: async (chapterId: string) => {
    const all = await getAll<ChapterSegComments>(STORES.SEG_COMMENTS);
    await Promise.all(all.filter((x) => x.chapterId === chapterId).map((x) => deleteItem(STORES.SEG_COMMENTS, x.id)));
  },

  // Reviews
  getReviews: () => getAll<BookReview>(STORES.REVIEWS),
  saveReview: (review: BookReview) => putItem(STORES.REVIEWS, review),
  deleteReview: (id: string) => deleteItem(STORES.REVIEWS, id),

  // Groups
  getGroups: () => getAll<BookGroup>(STORES.GROUPS),
  saveGroup: (g: BookGroup) => putItem(STORES.GROUPS, g),
  deleteGroup: (id: string) => deleteItem(STORES.GROUPS, id),

  // Lists
  getLists: () => getAll<BookList>(STORES.LISTS),
  saveList: (l: BookList) => putItem(STORES.LISTS, l),
  deleteList: (id: string) => deleteItem(STORES.LISTS, id),

  // Templates
  getTemplates: ensureTemplatesInitialized,
  saveTemplate: (t: PromptTemplate) => putItem(STORES.TEMPLATES, t),
  deleteTemplate: (id: string) => deleteItem(STORES.TEMPLATES, id),

  // Generation Logs
  getLogs: () => getAll<GenerationLog>(STORES.LOGS),
  saveLog: (log: GenerationLog) => putItem(STORES.LOGS, log),
  deleteLog: (id: string) => deleteItem(STORES.LOGS, id),

  // Usage Records
  getUsageRecords: () => getAll<UsageRecord>(STORES.USAGE),
  saveUsageRecord: (record: UsageRecord) => putItem(STORES.USAGE, record),
  clearUsageRecords: () => clearStore(STORES.USAGE),

  clearCacheOnly: async (): Promise<void> => {
    await Promise.all([clearStore(STORES.LOGS), clearStore(STORES.AUDIO_CACHE)]);
  },

  // 全量导出（不含 API Key、GitHub Token 与二进制 Blob  stores）
  exportAllBackup: async (): Promise<FullBackupPayload> => {
    const [
      books,
      volumes,
      chapters,
      characters,
      worldBooks,
      aiPersona,
      styles,
      appearanceSchemes,
      covers,
      drafts,
      readingSessions,
      bookProgress,
      dailyStats,
      notes,
      highlights,
      bookmarks,
      segComments,
      reviews,
      bookGroups,
      bookLists,
      promptTemplates,
      generationLogs,
      usageRecords,
    ] = await Promise.all([
      getAll<any>(STORES.BOOKS),
      getAll<Volume>(STORES.VOLUMES),
      getAll<Chapter>(STORES.CHAPTERS),
      getAll<any>(STORES.CHARACTERS),
      getAll<any>(STORES.WORLDBOOKS),
      dbApi.getAiPersona(),
      getAll<WritingStyle>(STORES.STYLES),
      getAll<AppearanceScheme>(STORES.APPEARANCE_SCHEMES),
      ensureCoversInitialized(),
      getAll<GenerationDraft>(STORES.DRAFTS),
      getAll<ReadingSession>(STORES.SESSIONS),
      getAll<BookProgress>(STORES.BOOK_PROGRESS),
      getAll<DailyStatRecord>(STORES.STATS),
      getAll<ReadingNote>(STORES.NOTES),
      getAll<ReaderHighlight>(STORES.HIGHLIGHTS),
      getAll<Bookmark>(STORES.BOOKMARKS),
      getAll<ChapterSegComments>(STORES.SEG_COMMENTS),
      getAll<BookReview>(STORES.REVIEWS),
      getAll<BookGroup>(STORES.GROUPS),
      getAll<BookList>(STORES.LISTS),
      getAll<PromptTemplate>(STORES.TEMPLATES),
      getAll<GenerationLog>(STORES.LOGS),
      getAll<UsageRecord>(STORES.USAGE),
    ]);
    const settings = loadAppSettings();
    const { githubSync: _gh, ...safeSettings } = settings;
    return {
      version: 9,
      exportedAt: Date.now(),
      app: 'Mielle',
      data: {
        books: books.map(normalizeBook),
        volumes,
        chapters,
        characters: characters.map(normalizeCharacter),
        worldBooks: worldBooks.map(normalizeWorldBook),
        aiPersona,
        styles: styles.map(normalizeStyle),
        appearanceSchemes,
        covers,
        drafts,
        readingSessions,
        bookProgress,
        dailyStats,
        notes,
        highlights,
        bookmarks,
        segComments,
        reviews,
        bookGroups,
        bookLists,
        promptTemplates,
        generationLogs,
        usageRecords,
      },
      settings: safeSettings,
    };
  },

  importBackup: async (payload: FullBackupPayload, mode: 'merge' | 'overwrite'): Promise<void> => {
    if (mode === 'overwrite') {
      await Promise.all(Object.values(STORES).map((s) => clearStore(s)));
    }
    const d = payload.data;
    const { normalized: normalizedChapters } = normalizeAllChaptersSequence(d.chapters || []);
    const tasks: Promise<void>[] = [
      bulkPut(STORES.BOOKS, (d.books || []).map(normalizeBook)),
      bulkPut(STORES.VOLUMES, d.volumes || []),
      bulkPut(STORES.CHAPTERS, normalizedChapters),
      bulkPut(STORES.CHARACTERS, (d.characters || []).map(normalizeCharacter)),
      bulkPut(STORES.WORLDBOOKS, (d.worldBooks || []).map(normalizeWorldBook)),
      bulkPut(STORES.STYLES, (d.styles || []).map(normalizeStyle)),
      bulkPut(STORES.APPEARANCE_SCHEMES, d.appearanceSchemes || []),
      bulkPut(STORES.COVERS, d.covers || []),
      bulkPut(STORES.DRAFTS, d.drafts || []),
      bulkPut(STORES.SESSIONS, d.readingSessions || []),
      bulkPut(STORES.BOOK_PROGRESS, d.bookProgress || []),
      bulkPut(STORES.STATS, d.dailyStats || []),
      bulkPut(STORES.NOTES, d.notes || []),
      bulkPut(STORES.HIGHLIGHTS, d.highlights || []),
      bulkPut(STORES.BOOKMARKS, d.bookmarks || []),
      bulkPut(STORES.SEG_COMMENTS, d.segComments || []),
      bulkPut(STORES.REVIEWS, d.reviews || []),
      bulkPut(STORES.GROUPS, d.bookGroups || []),
      bulkPut(STORES.LISTS, d.bookLists || []),
      bulkPut(STORES.TEMPLATES, d.promptTemplates || []),
      bulkPut(STORES.LOGS, d.generationLogs || []),
      bulkPut(STORES.USAGE, d.usageRecords || []),
    ];
    if (d.aiPersona) {
      tasks.push(putItem(STORES.SETTINGS, normalizeAiPersonaSetting(d.aiPersona)));
    } else if (mode === 'overwrite') {
      tasks.push(putItem(STORES.SETTINGS, createDefaultAiPersonaSetting()));
    }
    await Promise.all(tasks);
    await ensureAppearanceSchemesInitialized();
    await ensureCoversInitialized();
    if (mode === 'overwrite') {
      await ensureTemplatesInitialized();
    }
  },

  clearAllData: async (): Promise<void> => {
    await Promise.all(Object.values(STORES).map((s) => clearStore(s)));
    await putItem(STORES.SETTINGS, createDefaultAiPersonaSetting());
    await ensureTemplatesInitialized();
    await ensureAppearanceSchemesInitialized();
    await ensureCoversInitialized();
  },
};
