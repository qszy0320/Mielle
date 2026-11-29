export type MainTab = 'bookshelf' | 'create' | 'library' | 'me';

export type CoverType = 'local' | 'url' | 'gallery' | 'none';

export interface CoverItem {
  id: string;
  name: string;
  group: 'preset' | 'mine';
  dataUrl: string;
  presetPattern?: 'lines' | 'frame' | 'gradient' | 'grid' | 'split' | 'circle';
  isPreset: boolean;
  createdAt: number;
}

export interface CodexCustomEntry {
  id: string;
  title: string;
  content: string;
  priority: number; // higher = kept longer; lower = dropped first
}

export interface BookCodex {
  worldviewCore: string;
  volumeOutline: string;
  customEntries: CodexCustomEntry[];
  contextBudget: number | null; // null = 不限
}

export interface Book {
  id: string;
  title: string;
  storyContent: string;
  coverType: CoverType;
  coverDataUrl?: string;
  coverUrl?: string;
  coverRef?: string;
  characterIds: string[];
  styleId: string | null;
  chapterWordCount: number | null;
  codex: BookCodex;
  createdAt: number;
  updatedAt: number;
  isConflictCopy?: boolean;
}

export interface Chapter {
  id: string;
  bookId: string;
  order: number;
  title: string;
  content: string;
  wordCount: number;
  status: 'draft' | 'completed';
  createdAt: number;
  updatedAt: number;
}

export interface Character {
  id: string;
  name: string;
  role: string;
  description: string;
  traits: string;
  createdAt: number;
  updatedAt: number;
}

export interface WritingStyle {
  id: string;
  name: string;
  description: string;
  sample: string;
  wordCount: number;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TemplateItem {
  id: string;
  name: string;
  category: string;
  content: string;
  createdAt: number;
}

export interface AppearanceScheme {
  id: string;
  name: string;
  mode: 'light' | 'dark';
  isBuiltIn: boolean;
  createdAt: number;
}

export interface DraftRecord {
  id: string;
  bookId: string;
  chapterId: string;
  chapterOrder: number;
  title: string;
  content: string;
  targetWords: number | null;
  status: 'generating' | 'aborted' | 'failed';
  errorMessage?: string;
  updatedAt: number;
}

export interface UsageRecord {
  id: string;
  bookId: string;
  bookTitle: string;
  operationType: '首章生成' | '续写章节' | '章节润色';
  wordsGenerated: number;
  model: string;
  createdAt: number;
}

export interface DailyStat {
  id: string; // YYYY-MM-DD
  date: string;
  wordsWritten: number;
  wordsRead: number;
  chaptersGenerated: number;
  minutesActive: number;
}

export interface MusicTrack {
  id: string;
  source: 'local' | 'netease' | 'qq';
  title: string;
  artist: string;
  album: string;
  duration: number;
  coverUrl: string;
  fileBlob?: Blob;
  lyricText: string;
  playlistId: string | null;
  remoteTrackId?: string;
  addedAt: number;
  sizeBytes?: number;
}

export interface MusicPlaylist {
  id: string;
  platform: 'netease' | 'qq';
  remoteId: string;
  name: string;
  coverUrl: string;
  trackCount: number;
  boundAt: number;
}

export interface AudioCacheEntry {
  id: string;
  trackId: string;
  blob: Blob;
  sizeBytes: number;
  cachedAt: number;
}

export interface ReadingPosition {
  bookId: string;
  chapterId: string;
  scrollTop: number;
}

export interface LocalPreferences {
  activeTab: MainTab;
  activeSchemeId: string;
  lastBookId: string | null;
  readingPosition: ReadingPosition | null;
  lastCharacterIds: string[];
  lastStyleId: string | null;
  grayscaleCovers: boolean;
  showReaderPlayer: boolean;
  saveLyricsLocal: boolean;
  cacheAudio: boolean;
  autoGenerateChapter1: boolean;
  musicServiceUrl: string;
  selectedModel: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
  readerFontSize: number;
  readerLineHeight: number;
}

export type SaveStatusState = 'idle' | 'saving' | 'saved' | 'error';

export type MusicPlayMode = 'sequence' | 'single' | 'shuffle';
