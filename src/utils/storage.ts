import { ApiProfile, AppSettings, BackgroundGenSettings, EndpointProbeLog, PromptTemplate, SegCommentSettings } from '../types/models';
import { BUILTIN_DEFAULT_SCHEME_ID } from './theme';

export const STORAGE_KEYS = {
  API_PROFILES: 'mielle:api_profiles',
  PROXY_PREFIX: 'mielle:proxy_prefix',
  APP_SETTINGS: 'mielle:app_settings',
  LAST_SELECTED_CHARS: 'mielle:last_selected_chars',
  MIGRATED_FLAG: 'mielle:migrated',
  GEN_LOCK: 'mielle:gen_lock',
  PROBE_LOGS: 'mielle:probe_logs',
  READER_LOCK: 'mielle:reader_lock',
  BG_HEARTBEAT: 'mielle:bg_heartbeat',
  BG_AUDIO_HINT_SHOWN: 'mielle:bg_audio_hint_shown',
  SEG_COMMENT_SETTINGS: 'mielle:seg_comment_settings',
};

export const CURRENT_TAB_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

export interface StorageEstimateInfo {
  usage: number;
  quota: number;
  ratio: number;
  persisted: boolean;
  supported: boolean;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

export async function checkStoragePersisted(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      return await navigator.storage.persisted();
    }
  } catch {
    // ignore
  }
  return false;
}

export async function getStorageEstimate(): Promise<StorageEstimateInfo> {
  try {
    const persisted = await checkStoragePersisted();
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const usage = est.usage || 0;
      const quota = est.quota || 0;
      const ratio = quota > 0 ? usage / quota : 0;
      return { usage, quota, ratio, persisted, supported: true };
    }
    return { usage: 0, quota: 0, ratio: 0, persisted, supported: false };
  } catch {
    return { usage: 0, quota: 0, ratio: 0, persisted: false, supported: false };
  }
}

export interface GenLockPayload {
  tabId: string;
  label: string;
  updatedAt: number;
}

const GEN_LOCK_TTL_MS = 20000;

export function getActiveGenLock(): GenLockPayload | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.GEN_LOCK);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GenLockPayload;
    if (!parsed || !parsed.tabId || Date.now() - parsed.updatedAt > GEN_LOCK_TTL_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function acquireGenLock(label: string): { ok: boolean; holder?: GenLockPayload } {
  const active = getActiveGenLock();
  if (active && active.tabId !== CURRENT_TAB_ID) {
    return { ok: false, holder: active };
  }
  const payload: GenLockPayload = {
    tabId: CURRENT_TAB_ID,
    label,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(STORAGE_KEYS.GEN_LOCK, JSON.stringify(payload));
  } catch {
    // ignore
  }
  return { ok: true };
}

export function renewGenLock(label: string): void {
  const active = getActiveGenLock();
  if (active && active.tabId !== CURRENT_TAB_ID) return;
  try {
    localStorage.setItem(
      STORAGE_KEYS.GEN_LOCK,
      JSON.stringify({ tabId: CURRENT_TAB_ID, label, updatedAt: Date.now() })
    );
  } catch {
    // ignore
  }
}

export function releaseGenLock(): void {
  try {
    const active = getActiveGenLock();
    if (!active || active.tabId === CURRENT_TAB_ID) {
      localStorage.removeItem(STORAGE_KEYS.GEN_LOCK);
    }
  } catch {
    // ignore
  }
}

export interface ReaderLockPayload {
  tabId: string;
  bookId: string;
  updatedAt: number;
}

const READER_LOCK_TTL_MS = 6000;

export function getActiveReaderLock(bookId?: string): ReaderLockPayload | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.READER_LOCK);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ReaderLockPayload;
    if (!parsed || !parsed.tabId || Date.now() - parsed.updatedAt > READER_LOCK_TTL_MS) {
      return null;
    }
    if (bookId && parsed.bookId !== bookId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isReaderLockOwner(bookId: string): boolean {
  const active = getActiveReaderLock(bookId);
  return !active || active.tabId === CURRENT_TAB_ID;
}

export function acquireOrRenewReaderLock(bookId: string): boolean {
  const active = getActiveReaderLock(bookId);
  if (active && active.tabId !== CURRENT_TAB_ID) {
    return false;
  }
  try {
    localStorage.setItem(
      STORAGE_KEYS.READER_LOCK,
      JSON.stringify({ tabId: CURRENT_TAB_ID, bookId, updatedAt: Date.now() })
    );
  } catch {
    // ignore
  }
  return true;
}

export function releaseReaderLock(bookId?: string): void {
  try {
    const active = getActiveReaderLock(bookId);
    if (!active || active.tabId === CURRENT_TAB_ID) {
      localStorage.removeItem(STORAGE_KEYS.READER_LOCK);
    }
  } catch {
    // ignore
  }
}

export function broadcastSyncEvent(event: {
  type: 'db-updated' | 'settings-updated';
  store?: string;
  id?: string;
}): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('mielle-sync');
      ch.postMessage({ ...event, senderTabId: CURRENT_TAB_ID, ts: Date.now() });
      ch.close();
    }
  } catch {
    // ignore
  }
}

// 迁移匹配用的旧命名空间关键字（仅用于启动时静默读取旧数据，用户界面不可见）
const LEGACY_STORAGE_PATTERN = /(moge|mo-ge|mook|ink-pavilion|墨阁)/i;

export const DEFAULT_GITHUB_SYNC = {
  repo: '',
  branch: 'main',
  dir: 'mielle-data/',
  token: '',
  autoSync: true,
  intervalMinutes: 30,
  triggerOnEdit: true,
  triggerOnOpen: true,
  promptOnClose: false,
  autoPullOnStart: false,
  conflictPolicy: 'ask' as const,
  encryptionEnabled: false,
  encryptionPassphrase: '',
  lastStatus: 'never' as const,
  lastSyncedHashes: {},
};

export const DEFAULT_BG_GEN_SETTINGS: BackgroundGenSettings = {
  enabled: true,
  keepAliveMode: 'silent-audio',
  notifyOnComplete: true,
};

export const DEFAULT_SEG_COMMENT_SETTINGS: SegCommentSettings = {
  enabled: false,
  perChapter: 4,
  perThread: 3,
  freeform: '',
  useWorldbook: true,
  showLikes: true,
  silent: true,
};

export function loadSegCommentSettings(): SegCommentSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SEG_COMMENT_SETTINGS);
    if (!raw) return DEFAULT_SEG_COMMENT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      enabled: Boolean(parsed?.enabled),
      perChapter: Math.min(10, Math.max(1, Number(parsed?.perChapter) || 4)),
      perThread: Math.min(5, Math.max(1, Number(parsed?.perThread) || 3)),
      freeform: typeof parsed?.freeform === 'string' ? parsed.freeform : '',
      useWorldbook: parsed?.useWorldbook !== undefined ? Boolean(parsed.useWorldbook) : true,
      showLikes: parsed?.showLikes !== undefined ? Boolean(parsed.showLikes) : true,
      silent: parsed?.silent !== undefined ? Boolean(parsed.silent) : true,
    };
  } catch {
    return DEFAULT_SEG_COMMENT_SETTINGS;
  }
}

export function saveSegCommentSettings(next: SegCommentSettings): void {
  try {
    localStorage.setItem(STORAGE_KEYS.SEG_COMMENT_SETTINGS, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  nickname: 'Mielle 作者',
  dailyGoalMinutes: 10,
  readingSpeedWpm: 400,
  readingSpeedSource: 'auto',
  statsAvgMode: 'active',
  readerFontSize: 'md',
  readerLineHeight: 1.9,
  readerFontFamily: 'hei',
  readerTextIndent: false,
  readerContentWidth: 'standard',
  readerTheme: 'pure',
  readerShowMusicCapsule: true,
  appAppearance: 'light',
  themeShade: 'pure',
  activeSchemeId: BUILTIN_DEFAULT_SCHEME_ID,
  characterInjectMode: 'detailed',
  backgroundGen: DEFAULT_BG_GEN_SETTINGS,
  githubSync: DEFAULT_GITHUB_SYNC,
};

// 将旧版 localStorage 中的数据静默复制到 mielle: 命名空间（保留旧 key 不删除）
export function migrateLegacyLocalStorage(): void {
  try {
    if (localStorage.getItem(STORAGE_KEYS.MIGRATED_FLAG) === 'true') return;

    const allKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) allKeys.push(k);
    }

    const findLegacyValue = (suffixPattern: RegExp): string | null => {
      for (const k of allKeys) {
        if (!k.startsWith('mielle:') && LEGACY_STORAGE_PATTERN.test(k) && suffixPattern.test(k)) {
          const val = localStorage.getItem(k);
          if (val !== null) return val;
        }
      }
      return null;
    };

    if (!localStorage.getItem(STORAGE_KEYS.API_PROFILES)) {
      const legacyProfiles = findLegacyValue(/api_profiles/i);
      if (legacyProfiles) {
        localStorage.setItem(STORAGE_KEYS.API_PROFILES, legacyProfiles);
      }
    }

    if (!localStorage.getItem(STORAGE_KEYS.PROXY_PREFIX)) {
      const legacyProxy = findLegacyValue(/proxy_prefix/i);
      if (legacyProxy) {
        localStorage.setItem(STORAGE_KEYS.PROXY_PREFIX, legacyProxy);
      }
    }

    if (!localStorage.getItem(STORAGE_KEYS.APP_SETTINGS)) {
      const legacySettings = findLegacyValue(/app_settings/i);
      if (legacySettings) {
        try {
          const parsed = JSON.parse(legacySettings);
          if (parsed && typeof parsed === 'object') {
            if (parsed.nickname === '墨阁作者') parsed.nickname = 'Mielle 作者';
            if (parsed.githubSync?.dir === 'moge-data/' || parsed.githubSync?.dir === 'moge-data') {
              parsed.githubSync.dir = 'mielle-data/';
            }
            localStorage.setItem(STORAGE_KEYS.APP_SETTINGS, JSON.stringify(parsed));
          }
        } catch {
          localStorage.setItem(STORAGE_KEYS.APP_SETTINGS, legacySettings);
        }
      }
    }
  } catch {
    // 迁移异常时静默保留旧数据，不中断启动
  }
}

export function loadAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.APP_SETTINGS);
    if (!raw) return DEFAULT_APP_SETTINGS;
    const parsed = JSON.parse(raw);
    const ghDir = parsed.githubSync?.dir;
    const normalizedDir =
      ghDir === 'moge-data/' || ghDir === 'moge-data' ? 'mielle-data/' : ghDir || 'mielle-data/';
    return {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      nickname: parsed.nickname === '墨阁作者' ? 'Mielle 作者' : parsed.nickname || DEFAULT_APP_SETTINGS.nickname,
      readingSpeedSource: parsed.readingSpeedSource === 'manual' ? 'manual' : 'auto',
      statsAvgMode: parsed.statsAvgMode === 'calendar' ? 'calendar' : 'active',
      activeSchemeId: parsed.activeSchemeId || BUILTIN_DEFAULT_SCHEME_ID,
      characterInjectMode: parsed.characterInjectMode === 'summary' ? 'summary' : 'detailed',
      backgroundGen: {
        enabled: parsed.backgroundGen?.enabled ?? DEFAULT_BG_GEN_SETTINGS.enabled,
        keepAliveMode:
          parsed.backgroundGen?.keepAliveMode === 'off' ? 'off' : DEFAULT_BG_GEN_SETTINGS.keepAliveMode,
        notifyOnComplete: parsed.backgroundGen?.notifyOnComplete ?? DEFAULT_BG_GEN_SETTINGS.notifyOnComplete,
      },
      githubSync: {
        ...DEFAULT_GITHUB_SYNC,
        ...(parsed.githubSync || {}),
        dir: normalizedDir,
        lastSyncedHashes: parsed.githubSync?.lastSyncedHashes || {},
      },
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export function saveAppSettings(settings: AppSettings): void {
  localStorage.setItem(STORAGE_KEYS.APP_SETTINGS, JSON.stringify(settings));
}

export function loadApiProfiles(): ApiProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.API_PROFILES);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveApiProfiles(profiles: ApiProfile[]): void {
  localStorage.setItem(STORAGE_KEYS.API_PROFILES, JSON.stringify(profiles));
}

export function loadProxyPrefix(): string {
  return localStorage.getItem(STORAGE_KEYS.PROXY_PREFIX) || '';
}

export function saveProxyPrefix(prefix: string): void {
  localStorage.setItem(STORAGE_KEYS.PROXY_PREFIX, prefix.trim());
}

export function loadProbeLogs(): EndpointProbeLog[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PROBE_LOGS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveProbeLog(log: EndpointProbeLog): EndpointProbeLog[] {
  const existing = loadProbeLogs();
  const next = [log, ...existing].slice(0, 40);
  try {
    localStorage.setItem(STORAGE_KEYS.PROBE_LOGS, JSON.stringify(next));
  } catch {
    // ignore storage limit
  }
  return next;
}

export function clearProbeLogs(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.PROBE_LOGS);
  } catch {
    // ignore
  }
}

export function loadLastSelectedCharIds(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LAST_SELECTED_CHARS);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLastSelectedCharIds(ids: string[]): void {
  localStorage.setItem(STORAGE_KEYS.LAST_SELECTED_CHARS, JSON.stringify(ids));
}

export function getActiveDefaultProfile(profiles: ApiProfile[]): ApiProfile | undefined {
  const enabled = profiles.filter((p) => p.enabled && p.apiKey.trim().length > 0);
  if (enabled.length === 0) return undefined;
  return enabled.find((p) => p.isDefault) || enabled[0];
}

export const BUILTIN_PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: 'tpl_continue',
    name: '沉浸续写下一段',
    category: '续写',
    isDefault: true,
    createdAt: 1700000000000,
    content:
      '请紧接《{{书名}}》前文剧情自然续写，保持文风与叙事视角一致。注重人物心理微动作与环境质感描写，避免总结性套话，目标字数约 {{字数}} 字。\n\n参考大纲：{{大纲}}\n主要人物：{{人物}}',
  },
  {
    id: 'tpl_next_chapter',
    name: '生成完整新章节',
    category: '下一章',
    isDefault: false,
    createdAt: 1700000001000,
    content:
      '为小说《{{书名}}》创作全新的一章。开篇承接前文悬念，中段推进核心冲突，结尾留有余韵或钩子。字数约 {{字数}} 字。\n\n本章纲要：{{大纲}}\n登场人物：{{人物}}',
  },
  {
    id: 'tpl_worldview',
    name: '构建世界观设定',
    category: '世界观',
    isDefault: false,
    createdAt: 1700000002000,
    content:
      '基于小说《{{书名}}》的核心概念，梳理并完善世界观架构，包括：地理与社会秩序、核心规则/力量体系、历史暗线与当代矛盾。要求逻辑自洽、克制留白。',
  },
  {
    id: 'tpl_character',
    name: '生成立体人物卡',
    category: '人物卡',
    isDefault: false,
    createdAt: 1700000003000,
    content:
      '为小说《{{书名}}》设计或深化角色档案。包含：姓名与身份、外在行为习惯、核心欲望与恐惧、人物弧光及与其他人物（{{人物}}）的关系张力。',
  },
  {
    id: 'tpl_volume_outline',
    name: '规划分卷大纲',
    category: '分卷大纲',
    isDefault: false,
    createdAt: 1700000004000,
    content:
      '为《{{书名}}》制定分卷结构大纲（含卷名、核心主线、起承转合节点与高潮事件），确保节奏张弛有度。\n\n已有角色：{{人物}}',
  },
  {
    id: 'tpl_chapter_outline',
    name: '细化章节细纲',
    category: '章节大纲',
    isDefault: false,
    createdAt: 1700000005000,
    content:
      '基于前文脉络（{{前文}}），为《{{书名}}》拆分接下来 3-5 章的章节细纲，每章写明场景、冲突、关键对话意图与信息增量。',
  },
  {
    id: 'tpl_expand',
    name: '细节扩写增厚',
    category: '扩写',
    isDefault: false,
    createdAt: 1700000006000,
    content:
      '对以下段落进行文学性扩写，补充感官细节（光线、声音、触感、气味）和潜台词，不改变原有情节走向，目标扩写至 {{字数}} 字：\n\n{{前文}}',
  },
  {
    id: 'tpl_condense',
    name: '节奏缩写精炼',
    category: '缩写',
    isDefault: false,
    createdAt: 1700000007000,
    content:
      '删去冗余修饰与重复说明，保留核心动作与情绪张力，将片段精炼压缩为 {{字数}} 字左右的紧凑叙事：\n\n{{前文}}',
  },
  {
    id: 'tpl_polish',
    name: '文字润色打磨',
    category: '润色',
    isDefault: false,
    createdAt: 1700000008000,
    content:
      '润色《{{书名}}》当前文本的句式节奏与用词精准度，消除翻译腔与陈词滥调，保留作者原本语调。',
  },
  {
    id: 'tpl_rewrite',
    name: '视角或结构改写',
    category: '改写',
    isDefault: false,
    createdAt: 1700000009000,
    content:
      '在保留关键事实与角色性格的前提下，重新组织本段叙事顺序与切入视角，增强悬疑感或情绪张力。',
  },
];
