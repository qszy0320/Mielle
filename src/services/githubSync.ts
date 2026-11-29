import { dbApi } from '../db/indexedDb';
import {
  Book,
  Chapter,
  CharacterCard,
  FullBackupPayload,
  GitHubSyncConfig,
  Volume,
} from '../types/models';
import { countWords } from '../utils/format';
import { loadAppSettings } from '../utils/storage';

// UTF-8 安全 Base64 编解码
function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const cleaned = b64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

// 简单 FNV-1a 哈希（用于增量比对未变更分片）
export function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

// Web Crypto PBKDF2 + AES-GCM 加解密
async function deriveAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMat = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function encryptJson(plainJson: string, passphrase: string, saltB64: string): Promise<string> {
  const salt = base64ToBytes(saltB64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plainJson)
  );
  return JSON.stringify({
    encrypted: true,
    algorithm: 'AES-GCM',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipher)),
  });
}

async function decryptJson(wrappedJson: string, passphrase: string, saltB64: string): Promise<string> {
  const parsed = JSON.parse(wrappedJson);
  if (!parsed?.encrypted) return wrappedJson;
  if (!passphrase) throw new Error('远端数据已加密，请先在设置中填写同步密码');
  const salt = base64ToBytes(saltB64);
  const iv = base64ToBytes(parsed.iv);
  const ciphertext = base64ToBytes(parsed.ciphertext);
  const key = await deriveAesKey(passphrase, salt);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    return new TextDecoder('utf-8').decode(plainBuf);
  } catch {
    throw new Error('解密失败：同步密码不正确或远端文件已损坏');
  }
}

export interface SyncMeta {
  version: number;
  exportedAt: number;
  updatedAt: number;
  app: 'Mielle' | string;
  encryption?: {
    enabled: boolean;
    algorithm: 'AES-GCM';
    pbkdf2Iterations: number;
    salt: string;
  };
  books: {
    id: string;
    title: string;
    author: string;
    updatedAt: number;
    chapterCount: number;
    wordCount: number;
  }[];
  shardUpdatedAt: Record<string, number>;
}

export interface BookShard {
  book: Book;
  volumes: Volume[];
  chapters: Chapter[];
}

export interface RemoteFileEntry {
  name: string;
  path: string;
  size: number;
  sha: string;
  type: 'file' | 'dir';
}

export interface SyncConflictItem {
  key: string; // e.g. 'books/xxx.json' or 'characters.json'
  label: string;
  localUpdatedAt: number;
  remoteUpdatedAt: number;
  localWords?: number;
  remoteWords?: number;
  localData: any;
  remoteData: any;
  isBookShard?: boolean;
}

function cleanDir(dir: string): string {
  const trimmed = (dir || 'mielle-data/').trim().replace(/^\/+|\/+$/g, '');
  return trimmed || 'mielle-data';
}

function ghHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function explainGitHubStatus(status: number, fallback: string): string {
  if (status === 401) return '401 Token 无效或已过期，请重新填写';
  if (status === 403) return '403 权限不足（请确认 Token 具备该仓库 Contents 读写权限）或触发速率限制';
  if (status === 404) return '404 仓库或分支不存在';
  if (status === 409 || status === 422) return `${status} 远端文件 SHA 冲突`;
  if (status >= 500) return `${status} GitHub 服务暂时不可用`;
  return fallback;
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  signal?: AbortSignal
): Promise<Response> {
  let attempt = 0;
  while (true) {
    try {
      const res = await fetch(url, { ...init, signal });
      if (res.status >= 500 && attempt < 2) {
        attempt++;
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      return res;
    } catch (err) {
      if (signal?.aborted) throw new Error('已取消同步');
      if (attempt < 2) {
        attempt++;
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      throw new Error('网络异常，无法连接 api.github.com');
    }
  }
}

// 验证仓库与分支连接性
export async function verifyGitHubRepo(config: GitHubSyncConfig): Promise<{ ok: boolean; message: string }> {
  const repo = config.repo.trim();
  const branch = config.branch.trim() || 'main';
  if (!repo || !repo.includes('/')) {
    return { ok: false, message: '✕ 仓库格式应为 用户名/仓库名' };
  }
  if (!config.token.trim()) {
    return { ok: false, message: '✕ 请填写 GitHub Token' };
  }
  try {
    const repoRes = await fetchWithRetry(`https://api.github.com/repos/${repo}`, {
      headers: ghHeaders(config.token),
    });
    if (!repoRes.ok) {
      return { ok: false, message: `✕ ${explainGitHubStatus(repoRes.status, '仓库访问失败')}` };
    }
    const repoJson = await repoRes.json();
    if (repoJson.permissions && repoJson.permissions.push === false) {
      return { ok: false, message: '✕ 403 Token 缺少写入权限（push=false）' };
    }

    const branchRes = await fetchWithRetry(
      `https://api.github.com/repos/${repo}/branches/${encodeURIComponent(branch)}`,
      { headers: ghHeaders(config.token) }
    );
    if (!branchRes.ok) {
      return { ok: false, message: `✕ ${explainGitHubStatus(branchRes.status, '分支不存在')}` };
    }
    return { ok: true, message: '✓ 已连接，可写' };
  } catch (err) {
    return { ok: false, message: `✕ ${err instanceof Error ? err.message : '网络异常'}` };
  }
}

async function getRemoteContent(
  repo: string,
  branch: string,
  path: string,
  token: string,
  signal?: AbortSignal
): Promise<{ text: string; sha: string } | null> {
  const url = `https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`;
  const res = await fetchWithRetry(url, { headers: ghHeaders(token) }, signal);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(explainGitHubStatus(res.status, `读取 ${path} 失败（${res.status}）`));
  }
  const json = await res.json();
  return {
    text: base64ToUtf8(json.content || ''),
    sha: json.sha,
  };
}

async function putRemoteContent(
  repo: string,
  branch: string,
  path: string,
  token: string,
  text: string,
  message: string,
  knownSha?: string,
  signal?: AbortSignal
): Promise<string> {
  const url = `https://api.github.com/repos/${repo}/contents/${path}`;
  const sendPut = async (sha?: string) => {
    return fetchWithRetry(
      url,
      {
        method: 'PUT',
        headers: {
          ...ghHeaders(token),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message,
          content: utf8ToBase64(text),
          branch,
          ...(sha ? { sha } : {}),
        }),
      },
      signal
    );
  };

  let shaToUse = knownSha;
  if (!shaToUse) {
    const existing = await getRemoteContent(repo, branch, path, token, signal);
    shaToUse = existing?.sha;
  }

  let res = await sendPut(shaToUse);
  // 409/422 SHA 冲突自动重取 SHA 重试一次
  if (res.status === 409 || res.status === 422) {
    const latest = await getRemoteContent(repo, branch, path, token, signal);
    res = await sendPut(latest?.sha);
  }

  if (!res.ok) {
    throw new Error(explainGitHubStatus(res.status, `写入 ${path} 失败（${res.status}）`));
  }
  const out = await res.json();
  return out.content?.sha || '';
}

export async function listRemoteFiles(config: GitHubSyncConfig): Promise<RemoteFileEntry[]> {
  const repo = config.repo.trim();
  const branch = config.branch.trim() || 'main';
  const dir = cleanDir(config.dir);

  const readDir = async (subPath: string): Promise<RemoteFileEntry[]> => {
    const url = `https://api.github.com/repos/${repo}/contents/${subPath}?ref=${encodeURIComponent(branch)}`;
    const res = await fetchWithRetry(url, { headers: ghHeaders(config.token) });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(explainGitHubStatus(res.status, `列出目录 ${subPath} 失败`));
    const items = await res.json();
    if (!Array.isArray(items)) return [];
    const results: RemoteFileEntry[] = [];
    for (const item of items) {
      if (item.type === 'dir') {
        const sub = await readDir(item.path);
        results.push(...sub);
      } else {
        results.push({
          name: item.name,
          path: item.path,
          size: item.size || 0,
          sha: item.sha,
          type: 'file',
        });
      }
    }
    return results;
  };

  return readDir(dir);
}

// 构造分片数据集
async function buildLocalShards(): Promise<{
  meta: Omit<SyncMeta, 'encryption'>;
  shards: Record<string, string>;
}> {
  const payload = await dbApi.exportAllBackup();
  const {
    books,
    volumes,
    chapters,
    characters,
    worldBooks,
    aiPersona,
    readingSessions,
    notes,
    bookmarks,
    reviews,
    bookGroups,
    bookLists,
    promptTemplates,
    generationLogs,
    styles,
    appearanceSchemes,
  } = payload.data;

  const settings = loadAppSettings();
  const { githubSync: _omitGh, ...safeSettings } = settings;

  const shards: Record<string, string> = {};
  const shardUpdatedAt: Record<string, number> = {};
  const now = Date.now();

  const bookSummaries = books.map((bk) => {
    const bkVols = volumes.filter((v) => v.bookId === bk.id);
    const bkChaps = chapters.filter((c) => c.bookId === bk.id);
    const key = `books/${bk.id}.json`;
    const shardObj: BookShard = { book: bk, volumes: bkVols, chapters: bkChaps };
    shards[key] = JSON.stringify(shardObj, null, 2);
    shardUpdatedAt[key] = bk.updatedAt || now;
    return {
      id: bk.id,
      title: bk.title,
      author: bk.author,
      updatedAt: bk.updatedAt || now,
      chapterCount: bkChaps.length,
      wordCount: bkChaps.reduce((s, c) => s + (c.wordCount || countWords(c.content)), 0),
    };
  });

  shards['characters.json'] = JSON.stringify(characters, null, 2);
  shardUpdatedAt['characters.json'] = Math.max(now, ...characters.map((c) => c.updatedAt || 0));

  shards['progress.json'] = JSON.stringify(
    {
      bookProgress: books.map((b) => ({
        bookId: b.id,
        status: b.status,
        currentChapterId: b.currentChapterId,
        currentPage: b.currentPage,
        currentProgressRatio: b.currentProgressRatio,
        totalReadSeconds: b.totalReadSeconds,
        lastReadAt: b.lastReadAt,
      })),
      bookmarks,
    },
    null,
    2
  );
  shardUpdatedAt['progress.json'] = now;

  shards['stats.json'] = JSON.stringify({ readingSessions, notes, reviews }, null, 2);
  shardUpdatedAt['stats.json'] = now;

  shards['templates.json'] = JSON.stringify(
    { promptTemplates, bookGroups, bookLists, generationLogs, styles, appearanceSchemes },
    null,
    2
  );
  shardUpdatedAt['templates.json'] = now;

  shards['worldbooks.json'] = JSON.stringify(
    { worldBooks: worldBooks || [], aiPersona },
    null,
    2
  );
  shardUpdatedAt['worldbooks.json'] = now;

  shards['settings.json'] = JSON.stringify(safeSettings, null, 2);
  shardUpdatedAt['settings.json'] = now;

  return {
    meta: {
      version: 2,
      exportedAt: now,
      updatedAt: now,
      app: 'Mielle',
      books: bookSummaries,
      shardUpdatedAt,
    },
    shards,
  };
}

// 增量上传到 GitHub（先写 meta.json 再写变更分片；支持加密与取消）
export async function uploadToGitHub(params: {
  config: GitHubSyncConfig;
  onProgress: (done: number, total: number, label: string) => void;
  signal?: AbortSignal;
}): Promise<{ nextHashes: Record<string, string>; fileCount: number; syncedAt: number }> {
  const { config, onProgress, signal } = params;
  const repo = config.repo.trim();
  const branch = config.branch.trim() || 'main';
  const dir = cleanDir(config.dir);

  if (!repo || !config.token.trim()) {
    throw new Error('请先填写 GitHub 仓库地址与访问令牌');
  }
  if (config.encryptionEnabled && !config.encryptionPassphrase.trim()) {
    throw new Error('已开启内容加密，请先填写同步密码');
  }

  const { meta, shards } = await buildLocalShards();
  const saltB64 = config.encryptionEnabled ? bytesToBase64(crypto.getRandomValues(new Uint8Array(16))) : '';

  const fullMeta: SyncMeta = {
    ...meta,
    ...(config.encryptionEnabled
      ? {
          encryption: {
            enabled: true,
            algorithm: 'AES-GCM',
            pbkdf2Iterations: 100000,
            salt: saltB64,
          },
        }
      : {}),
  };

  const prevHashes = config.lastSyncedHashes || {};
  const nextHashes: Record<string, string> = {};

  // 计算哪些分片发生变化（若开启加密，由于每次随机 salt，所有分片都会重传以保持一致解密）
  const shardEntries = Object.entries(shards);
  const changedEntries: [string, string, string][] = [];
  for (const [relPath, plainJson] of shardEntries) {
    const h = hashString(plainJson);
    nextHashes[relPath] = h;
    if (config.encryptionEnabled || prevHashes[relPath] !== h) {
      changedEntries.push([relPath, plainJson, h]);
    }
  }

  const totalSteps = 1 + changedEntries.length;
  let doneSteps = 0;

  onProgress(doneSteps, totalSteps, `正在上传 meta.json (1/${totalSteps})`);
  await putRemoteContent(
    repo,
    branch,
    `${dir}/meta.json`,
    config.token,
    JSON.stringify(fullMeta, null, 2),
    `Mielle 同步: 更新 meta.json`,
    undefined,
    signal
  );
  doneSteps++;

  for (const [relPath, plainJson] of changedEntries) {
    if (signal?.aborted) throw new Error('同步已取消');
    const targetRel = config.encryptionEnabled ? relPath.replace(/\.json$/, '.enc.json') : relPath;
    onProgress(doneSteps, totalSteps, `正在上传 ${targetRel} (${doneSteps + 1}/${totalSteps})`);
    const bodyText = config.encryptionEnabled
      ? await encryptJson(plainJson, config.encryptionPassphrase, saltB64)
      : plainJson;
    await putRemoteContent(
      repo,
      branch,
      `${dir}/${targetRel}`,
      config.token,
      bodyText,
      `Mielle 同步: 更新 ${targetRel}`,
      undefined,
      signal
    );
    doneSteps++;
  }

  onProgress(totalSteps, totalSteps, '同步完成');
  return {
    nextHashes,
    fileCount: 1 + shardEntries.length,
    syncedAt: Date.now(),
  };
}

// 从 GitHub 拉取并检测冲突
export async function downloadFromGitHub(params: {
  config: GitHubSyncConfig;
  onProgress: (done: number, total: number, label: string) => void;
  signal?: AbortSignal;
}): Promise<{
  meta: SyncMeta;
  remotePayload: FullBackupPayload;
  conflicts: SyncConflictItem[];
}> {
  const { config, onProgress, signal } = params;
  const repo = config.repo.trim();
  const branch = config.branch.trim() || 'main';
  const dir = cleanDir(config.dir);

  onProgress(0, 1, '正在读取远端 meta.json...');
  const metaFile = await getRemoteContent(repo, branch, `${dir}/meta.json`, config.token, signal);
  if (!metaFile) {
    throw new Error('远端目录中未找到 meta.json，请先执行一次上传');
  }
  const meta = JSON.parse(metaFile.text) as SyncMeta;
  const isEncrypted = Boolean(meta.encryption?.enabled);
  const saltB64 = meta.encryption?.salt || '';

  const shardKeys = [
    ...meta.books.map((b) => `books/${b.id}.json`),
    'characters.json',
    'progress.json',
    'stats.json',
    'templates.json',
    'worldbooks.json',
    'settings.json',
  ];

  const totalSteps = shardKeys.length;
  const decodedMap: Record<string, any> = {};

  for (let i = 0; i < shardKeys.length; i++) {
    if (signal?.aborted) throw new Error('下载已取消');
    const rel = shardKeys[i];
    const targetRel = isEncrypted ? rel.replace(/\.json$/, '.enc.json') : rel;
    onProgress(i, totalSteps, `正在下载 ${targetRel} (${i + 1}/${totalSteps})`);
    const remote = await getRemoteContent(repo, branch, `${dir}/${targetRel}`, config.token, signal);
    if (remote) {
      const plain = isEncrypted
        ? await decryptJson(remote.text, config.encryptionPassphrase, saltB64)
        : remote.text;
      decodedMap[rel] = JSON.parse(plain);
    }
  }

  // 组装远端 FullBackupPayload 并检测与本地差异冲突
  const local = await dbApi.exportAllBackup();
  const remoteBooks: Book[] = [];
  const remoteVolumes: Volume[] = [];
  const remoteChapters: Chapter[] = [];
  const conflicts: SyncConflictItem[] = [];

  for (const bMeta of meta.books) {
    const key = `books/${bMeta.id}.json`;
    const shard = decodedMap[key] as BookShard | undefined;
    if (!shard) continue;
    remoteBooks.push(shard.book);
    remoteVolumes.push(...(shard.volumes || []));
    remoteChapters.push(...(shard.chapters || []));

    const localBook = local.data.books.find((x) => x.id === bMeta.id);
    if (localBook) {
      const localChaps = local.data.chapters.filter((c) => c.bookId === bMeta.id);
      const localWords = localChaps.reduce((s, c) => s + (c.wordCount || countWords(c.content)), 0);
      const remoteWords = (shard.chapters || []).reduce(
        (s, c) => s + (c.wordCount || countWords(c.content)),
        0
      );
      if (
        localBook.updatedAt !== shard.book.updatedAt &&
        (localWords !== remoteWords || localChaps.length !== (shard.chapters || []).length)
      ) {
        conflicts.push({
          key,
          label: `书籍《${bMeta.title}》`,
          localUpdatedAt: localBook.updatedAt,
          remoteUpdatedAt: shard.book.updatedAt,
          localWords,
          remoteWords,
          localData: {
            book: localBook,
            volumes: local.data.volumes.filter((v) => v.bookId === bMeta.id),
            chapters: localChaps,
          },
          remoteData: shard,
          isBookShard: true,
        });
      }
    }
  }

  const remoteChars: CharacterCard[] = decodedMap['characters.json'] || [];
  if (local.data.characters.length > 0 && remoteChars.length > 0) {
    const localCharHash = hashString(JSON.stringify(local.data.characters));
    const remoteCharHash = hashString(JSON.stringify(remoteChars));
    if (localCharHash !== remoteCharHash) {
      conflicts.push({
        key: 'characters.json',
        label: `角色档案（${remoteChars.length} 位）`,
        localUpdatedAt: Math.max(0, ...local.data.characters.map((c) => c.updatedAt)),
        remoteUpdatedAt: meta.shardUpdatedAt?.['characters.json'] || meta.updatedAt,
        localData: local.data.characters,
        remoteData: remoteChars,
      });
    }
  }

  const progObj = decodedMap['progress.json'] || {};
  // 将进度合并进 remoteBooks
  if (Array.isArray(progObj.bookProgress)) {
    for (const bp of progObj.bookProgress) {
      const target = remoteBooks.find((b) => b.id === bp.bookId);
      if (target) {
        target.status = bp.status || target.status;
        target.currentChapterId = bp.currentChapterId;
        target.currentPage = bp.currentPage;
        target.currentProgressRatio = bp.currentProgressRatio;
        target.totalReadSeconds = bp.totalReadSeconds || target.totalReadSeconds;
        target.lastReadAt = bp.lastReadAt;
      }
    }
  }

  const statsObj = decodedMap['stats.json'] || {};
  const tplObj = decodedMap['templates.json'] || {};
  const wbObj = decodedMap['worldbooks.json'] || {};

  const remotePayload: FullBackupPayload = {
    version: 3,
    exportedAt: meta.exportedAt,
    app: 'Mielle',
    data: {
      books: remoteBooks,
      volumes: remoteVolumes,
      chapters: remoteChapters,
      characters: remoteChars,
      worldBooks: wbObj.worldBooks || [],
      aiPersona: wbObj.aiPersona,
      readingSessions: statsObj.readingSessions || [],
      notes: statsObj.notes || [],
      bookmarks: progObj.bookmarks || [],
      reviews: statsObj.reviews || [],
      bookGroups: tplObj.bookGroups || [],
      bookLists: tplObj.bookLists || [],
      promptTemplates: tplObj.promptTemplates || [],
      generationLogs: tplObj.generationLogs || [],
      styles: tplObj.styles || [],
      appearanceSchemes: tplObj.appearanceSchemes || [],
    },
    settings: decodedMap['settings.json'],
  };

  onProgress(totalSteps, totalSteps, '下载完成');
  return { meta, remotePayload, conflicts };
}

// 章节级合并（同一章节两边都有改动时保留字数较多一侧，并导出冲突副本文件）
export function mergeBookShardByChapter(localShard: BookShard, remoteShard: BookShard): {
  merged: BookShard;
  conflictCopy?: { filename: string; content: string };
} {
  const chapterMap = new Map<string, Chapter>();
  const conflictChapters: Chapter[] = [];

  for (const ch of localShard.chapters) {
    chapterMap.set(ch.id, ch);
  }
  for (const rCh of remoteShard.chapters) {
    const lCh = chapterMap.get(rCh.id);
    if (!lCh) {
      chapterMap.set(rCh.id, rCh);
    } else if (lCh.content !== rCh.content) {
      const lWords = countWords(lCh.content);
      const rWords = countWords(rCh.content);
      if (rWords > lWords) {
        conflictChapters.push(lCh);
        chapterMap.set(rCh.id, rCh);
      } else {
        conflictChapters.push(rCh);
      }
    }
  }

  const mergedChapters = Array.from(chapterMap.values()).sort((a, b) => a.order - b.order);
  const merged: BookShard = {
    book: remoteShard.book.updatedAt > localShard.book.updatedAt ? remoteShard.book : localShard.book,
    volumes: remoteShard.volumes.length >= localShard.volumes.length ? remoteShard.volumes : localShard.volumes,
    chapters: mergedChapters,
  };

  const conflictCopy =
    conflictChapters.length > 0
      ? {
          filename: `${localShard.book.title}(冲突副本).json`,
          content: JSON.stringify({ book: localShard.book.title, conflictChapters }, null, 2),
        }
      : undefined;

  return { merged, conflictCopy };
}
