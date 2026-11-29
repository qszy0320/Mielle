// 核心领域模型定义（变量名统一英文，关键字段附中文注释）

export type BookStatus = 'unread' | 'reading' | 'finished';
export type ChapterStatus = 'draft' | 'generated' | 'final';
export type ApiProtocol = 'openai' | 'anthropic' | 'gemini' | 'custom';
export type ReaderThemeId = 'pure' | 'soft' | 'warm-gray' | 'mist' | 'night';
export type ReaderFontFamily = 'song' | 'hei' | 'system';
export type ReaderFontSize = 'sm' | 'md' | 'lg' | 'xl';
export type StatsRangeType = 'day' | 'week' | 'month' | 'year' | 'total';
export type MainTab = 'home' | 'bookshelf' | 'stats' | 'me';
export type CharacterPosition = '主角' | '配角' | '反派' | '路人';
export type CharacterProfileMode = 'detail' | 'free';
export type CharacterInjectMode = 'detailed' | 'summary';
export type SyncConflictPolicy = 'remote' | 'local' | 'ask';
export type BookCoverType = 'local' | 'url' | 'gallery' | 'none' | 'preset';
export type BookLengthType = 'short' | 'medium' | 'long';
export type WorldBookDepth = 'high' | 'mid' | 'low';
export type WorldBookTrigger = 'always' | 'keyword';
export type AiPersonaMode = '自定义' | '默认' | '关闭';

export interface WorldBookEntry {
  id: string;
  title: string;
  content: string;
  depth: WorldBookDepth;
  trigger: WorldBookTrigger;
  keywords: string[];
  order: number;
}

export interface WorldBook {
  id: string;
  name: string;
  description?: string;
  isGlobal: boolean;
  entries: WorldBookEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface AiPersonaSetting {
  id: 'aiPersona';
  text: string;
  enabled: boolean;
  isDefault: boolean;
  updatedAt: number;
}

export interface BackgroundGenSettings {
  enabled: boolean;
  keepAliveMode: 'silent-audio' | 'off';
  notifyOnComplete: boolean;
}

export type ImageUsage =
  | 'book-cover'
  | 'cover-gallery'
  | 'avatar'
  | 'app-bg'
  | 'reader-bg'
  | 'topbar'
  | 'tabbar'
  | 'music-cover';

export interface StoredImage {
  id: string;
  usage: ImageUsage;
  fullBlob: Blob;
  thumbBlob?: Blob;
  width: number;
  height: number;
  bytes: number;
  createdAt: number;
}

export interface CustomBookSetting {
  id: string;
  title: string;
  content: string;
  priority?: number; // 数值越大优先级越高，截断时从最低优先级开始舍弃
}

export interface BookSettings {
  worldview: string; // 世界观设定
  style: string; // 文风要求
  forbiddenWords: string; // 禁忌词（逗号分隔）
  perspective: string; // 叙事人称
  recentContextChars: number; // 近期原文截取字数，默认 2000
  tokenBudget: number | null; // 上下文预算（字），null 表示不限制
  targetChapterWords?: number; // 单章参考字数
}

export interface Book {
  id: string;
  title: string;
  author: string;
  description: string;
  coverType?: BookCoverType;
  coverImageId?: string; // images store 中的图片 ID（Blob）
  coverDataUrl?: string; // 兼容旧版 base64（启动空闲迁移后将清理）
  coverUrl?: string;
  coverRef?: string; // 封面图集中的图片 ID
  coverPresetIndex?: number;
  storyCore?: string; // 故事核心内容（新建书籍必填）
  lengthType?: BookLengthType; // 预计篇幅：短篇 / 中篇 / 长篇
  chapterWordCount?: number | null; // 每章目标字数，null 表示不限制
  styleId?: string; // 本书默认文风 ID
  lastStyleId?: string; // 上次选用的文风设定 ID
  customSettings?: CustomBookSetting[]; // 作品自由设定（自定义设定）
  linkedWorldBookIds?: string[]; // 关联的世界书 ID
  volumeOutline?: string; // 分卷大纲
  status: BookStatus;
  groupIds: string[];
  tags: string[];
  settings: BookSettings;
  rollingSummary: string; // 前文滚动摘要（长期记忆）
  currentChapterId?: string;
  currentPage?: number; // 章节内页码（1-indexed）
  currentProgressRatio?: number; // 整本书阅读比例 0~1
  totalReadSeconds: number;
  lastReadAt?: number;
  finishedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface CoverItem {
  id: string;
  name: string;
  sourceType: 'preset' | 'local' | 'url';
  imageId?: string; // images store 中的图片 ID（Blob）
  dataUrl?: string; // 兼容旧版 base64
  url?: string;
  presetIndex?: number;
  isPreset: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface GenerationDraft {
  id: string;
  bookId: string;
  bookTitle: string;
  chapterId?: string;
  chapterNumber: number;
  targetOrder?: number;
  chapterTitle?: string;
  content: string;
  prompt: string;
  targetWords?: number | null;
  status: 'generating' | 'aborted' | 'error';
  errorStatus?: number;
  errorMessage?: string;
  updatedAt: number;
  createdAt: number;
}

export type MusicSourcePlatform = 'local' | 'netease' | 'qq';
export type MusicPlayMode = 'order' | 'loop-one' | 'shuffle';

export interface MusicTrack {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  source: MusicSourcePlatform;
  remoteId?: string;
  url?: string;
  audioBlob?: Blob;
  mimeType?: string;
  bytes?: number;
  duration?: number;
  coverImageId?: string;
  coverUrl?: string;
  lyrics?: string;
  createdAt: number;
  updatedAt?: number;
}

export interface MusicPlaylist {
  id: string;
  name: string;
  platform: MusicSourcePlatform;
  remoteId?: string;
  coverImageId?: string;
  coverUrl?: string;
  trackIds: string[];
  createdAt: number;
  updatedAt?: number;
}

export interface CachedAudioItem {
  id: string;
  trackId: string;
  blob: Blob;
  bytes: number;
  lastPlayedAt: number;
  createdAt: number;
}

export interface MusicSettings {
  serviceUrl: string;
  cacheAudio: boolean;
  maxCacheMb: number;
  playMode: MusicPlayMode;
  volume: number;
}

export interface DailyStat {
  id: string;
  date: string;
  durationSeconds: number;
  wordsRead: number;
  wordsGenerated: number;
}

export interface BookProgress {
  bookId: string;
  currentChapterId?: string;
  currentOffset: number; // 当前阅读位置字符偏移（整本书累计）
  currentPage?: number; // 当前页码兜底
  percent: number; // 0 ~ 100（保留 1 位小数）
  wordsReadMax: number; // 单调递增已读最远字数
  totalWords: number; // 书籍总字数快照
  totalSeconds: number; // 本书累计阅读秒数
  lastReadAt: number;
  finishedAt?: number;
}

export interface DailyBookBreakdown {
  bookId: string;
  seconds: number;
  words: number;
}

export interface DailyStatRecord {
  id: string; // YYYY-MM-DD
  date: string; // YYYY-MM-DD
  seconds: number;
  words: number;
  books: DailyBookBreakdown[];
}

export interface ReadingSpeedInfo {
  value: number | null; // 样本不足且非手动时为 null
  effectiveWpm: number; // value ?? 400（用于预计剩余时间兜底）
  isEstimated: boolean;
  source: '30d' | 'history' | 'manual' | 'insufficient';
  sampleHours: number;
  sampleSeconds: number;
  sampleWords: number;
}

export interface Volume {
  id: string;
  bookId: string;
  title: string;
  order: number;
  createdAt: number;
}

export interface Chapter {
  id: string;
  bookId: string;
  volumeId?: string;
  title: string;
  content: string;
  outline?: string;
  summary?: string;
  featuredCharacterIds?: string[]; // 本章标记出场角色 ID
  order: number;
  status: ChapterStatus;
  wordCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface CharacterRelation {
  targetId: string;
  relation: string;
}

export interface CharacterDetailField {
  id: string;
  label: string;
  value: string;
  order: number;
}

export interface CharacterCard {
  id: string;
  linkedBookIds: string[]; // 可选关联书籍（仅用于分类提示，不强校验）
  profileMode: CharacterProfileMode; // 'detail' 详细 | 'free' 笼统
  detailFields: CharacterDetailField[]; // 详细模式动态可排序字段
  freeText: string; // 笼统模式整段文本
  tags: string[]; // 筛选分组标签（如 都市/古风/主角团）
  includeInContext: boolean; // 「参与 AI 生成」总开关
  summaryCache: string; // 由详细字段自动拼接的缓存文本
  roleName: string; // 角色名（正文与 AI 生成代称）
  realName: string; // 姓名（全名）
  aliases: string[]; // 别名
  avatarImageId?: string; // images store 中的图片 ID（Blob）
  avatar?: string; // 内置 SVG data URL 或兼容旧版 base64
  position: CharacterPosition; // 角色定位
  gender: string;
  age: string;
  identity: string; // 身份/职业
  traits: string[]; // 兼容保留的性格关键词数组
  appearance: string;
  motivation: string;
  background: string;
  speechStyle: string;
  secret: string;
  relations: CharacterRelation[]; // 人物关系
  createdAt: number;
  updatedAt: number;
  bookId?: string; // 仅用于兼容迁移旧记录
}

// 文风设定
export interface WritingStyle {
  id: string;
  name: string;
  content: string;
  example?: string;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
}

// 外观配色方案
export interface AppearanceColors {
  bg: string; // --bg
  surface: string; // --surface
  surface2: string; // --surface-2
  border: string; // --border
  divider: string; // --divider
  text1: string; // --text-1
  text2: string; // --text-2
  text3: string; // --text-3
  text4: string; // --text-4
  ink: string; // --ink
  onInk: string; // --on-ink
}

export interface AppearanceBgConfig {
  mode: 'follow' | 'solid' | 'image';
  solidColor: string;
  imageId?: string;
  imageData?: string;
  imageUrl?: string;
  fit: 'cover' | 'contain' | 'repeat';
  blur: number; // 0-20
  overlayColor: 'black' | 'white';
  overlayOpacity: number; // 0-70 (%)
}

export interface AppearanceBarConfig {
  mode: 'follow' | 'solid' | 'image' | 'blur';
  solidColor: string;
  imageId?: string;
  imageData?: string;
  blur: number; // 8-24
  opacity: number; // 0-40 (%)
  textMode: 'auto' | 'custom';
  textColor: string;
  borderOpacity?: number; // 0-100 (%) 仅底栏使用
  shadowOpacity?: number; // 0-100 (%) 仅底栏使用
}

export interface AppearanceScheme {
  id: string;
  name: string;
  isBuiltin?: boolean;
  autoDerive: boolean;
  colors: AppearanceColors;
  background: AppearanceBgConfig;
  topbar: AppearanceBarConfig;
  tabbar: AppearanceBarConfig;
  createdAt: number;
  updatedAt: number;
}

export type NotebookPageStyle = 'solid' | 'ruled' | 'grid' | 'dot';
export type NotebookLineStyle = 'solid' | 'dashed' | 'dotted';
export type TextDecorationMode = 'none' | 'solid' | 'dashed' | 'wavy';

export interface ReaderFontItem {
  id: string;
  name: string;
  familyName: string;
  sourceType: 'local' | 'url';
  blob?: Blob;
  url?: string;
  isCssStylesheet?: boolean;
  bytes?: number;
  scale?: number; // 0.85 - 1.25 字号微调系数
  createdAt: number;
}

export interface ReaderHighlight {
  id: string;
  bookId: string;
  chapterId: string;
  paragraphIndex: number;
  quote: string;
  note?: string;
  createdAt: number;
}

export interface ReaderCustomBg {
  enabled: boolean;
  sourceType: 'local' | 'url';
  imageId?: string;
  imageData?: string;
  imageUrl?: string;
  fit: 'cover' | 'contain' | 'repeat';
  blur: number; // 0-20
  overlayColor: 'black' | 'white';
  overlayOpacity: number; // 0-70 (%)
}

export interface ReadingSession {
  id: string;
  bookId: string;
  chapterId?: string;
  date: string; // YYYY-MM-DD
  startedAt: number;
  startAt?: number;
  endAt?: number;
  durationSeconds: number;
  seconds?: number;
  wordsRead: number;
  wordsDelta?: number;
  startPercent?: number;
  endPercent?: number;
}

export interface ReadingNote {
  id: string;
  bookId: string;
  chapterId?: string;
  quote?: string;
  content: string;
  createdAt: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  chapterId: string;
  label: string;
  page: number;
  createdAt: number;
}

export interface SegCommentItem {
  id?: string;
  nick: string;
  content: string;
  likes: number;
  likedByMe?: boolean;
  createdAt: number;
}

export interface SegCommentThread {
  paragraph: number; // 1-indexed 段落编号
  comments: SegCommentItem[];
}

export interface ChapterSegComments {
  id: string;
  bookId: string;
  chapterId: string;
  contentHash: string;
  generatedAt: number;
  items: SegCommentThread[];
}

export interface SegCommentSettings {
  enabled: boolean;
  perChapter: number;
  perThread: number;
  freeform: string;
  useWorldbook: boolean;
  showLikes: boolean;
  silent: boolean;
}

export interface BookReview {
  id: string;
  bookId: string;
  rating: number;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export interface BookGroup {
  id: string;
  name: string;
  order: number;
}

export interface BookList {
  id: string;
  name: string;
  description: string;
  bookIds: string[];
  createdAt: number;
}

export interface PromptTemplate {
  id: string;
  name: string;
  category: string;
  content: string;
  isDefault: boolean;
  createdAt: number;
}

export interface InjectedCharacterSnapshot {
  id: string;
  roleName: string;
  mode: CharacterProfileMode;
  text: string;
}

export interface WorldBookInjectedEntryInfo {
  worldBookId: string;
  worldBookName: string;
  entryId: string;
  entryTitle: string;
  depth: WorldBookDepth;
  trigger: WorldBookTrigger;
  matchedKeywords: string[];
}

export interface WorldBookInjectionSummary {
  worldBookCount: number;
  entryCount: number;
  highCount: number;
  midCount: number;
  lowCount: number;
  items: WorldBookInjectedEntryInfo[];
  droppedLowTitles?: string[];
  trimmedMidTitles?: string[];
}

export interface GenerationLog {
  id: string;
  bookId: string;
  bookTitle: string;
  chapterId?: string;
  chapterTitle?: string;
  prompt: string;
  model: string;
  profileName: string;
  styleName?: string; // 本次使用的文风名称
  personaMode?: AiPersonaMode; // AI 基础设定模式
  worldBookInjection?: WorldBookInjectionSummary; // 本次注入的世界书详情
  settingConflicts?: string[]; // 设定冲突告警记录
  outputPreview: string;
  wordsGenerated: number;
  injectedCharacters?: InjectedCharacterSnapshot[]; // 本次实际注入的角色与文本
  injectedContextText?: string; // 实际注入上下文快照
  createdAt: number;
}

export interface ApiModelParams {
  temperature?: number; // 留空即 undefined -> 请求体不含该字段
  topP?: number;
  maxTokens?: number;
  contextLengthChars?: number; // 上下文注入长度（字）
  historyMessageLimit?: number; // 历史消息条数
  frequencyPenalty?: number;
  presencePenalty?: number;
}

export interface ApiParamPreset {
  id: string;
  name: string;
  model: string;
  params: ApiModelParams;
}

export interface ApiProfile {
  id: string;
  name: string;
  providerId?: string; // 服务商预设 ID
  providerLabel?: string; // 服务商展示名
  protocol: ApiProtocol;
  baseUrl: string;
  customFullEndpoint: boolean;
  apiKey: string;
  models: string[]; // modelPresets
  defaultModel: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  contextLengthChars?: number;
  historyMessageLimit?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  presets?: ApiParamPreset[];
  inputPricePer1k?: number; // 元 / 千 token
  outputPricePer1k?: number; // 元 / 千 token
  stream: boolean;
  timeoutMs: number;
  maxRetries: number;
  customHeaders: Record<string, string>;
  enabled: boolean;
  isDefault: boolean;
  autoResolve?: boolean; // 默认 true，允许自适应探测补全路径
  resolvedEndpoint?: string; // 已解析出的对话接口地址
  resolvedAt?: number;
  resolvedBy?: 'auto' | 'manual';
  resolvedSignature?: string; // 生成该缓存时的输入签名（baseUrl + protocol + customFullEndpoint）
  consecutiveEndpointFailures?: number; // 连续 404/HTML 失败次数
}

export type ProbeCandidateStatus = 'pending' | 'probing' | 'matched' | 'failed';

export interface ProbeStepResult {
  candidate: string;
  displayUrl: string;
  status: ProbeCandidateStatus;
  httpStatus?: number;
  durationMs?: number;
  reason?: string;
  isHtml?: boolean;
  isKeyError?: boolean;
  isModelError?: boolean;
  matchedType?: '2xx' | 'auth' | 'param' | 'rate_limit';
}

export interface EndpointProbeLog {
  id: string;
  timestamp: number;
  profileId: string;
  profileName: string;
  inputUrl: string;
  resolvedEndpoint?: string;
  success: boolean;
  steps: ProbeStepResult[];
  durationMs: number;
}

export interface UsageRecord {
  id: string;
  timestamp: number;
  actionType: string;
  configId: string;
  configName: string;
  presetName?: string;
  protocol: ApiProtocol;
  model: string;
  promptTokens: number;
  completionTokens: number;
  tokensEstimated: boolean;
  durationMs: number;
  status: 'success' | 'failed';
  errorCode?: string;
  errorMessage?: string;
  stream: boolean;
  temperature?: number;
  maxTokens?: number;
  injectedChars?: number;
  personaMode?: AiPersonaMode;
  retryMessages?: { role: 'system' | 'user' | 'assistant'; content: string }[];
}

export interface GitHubSyncConfig {
  repo: string; // owner/repo
  branch: string; // 默认 main
  dir: string; // 默认 mielle-data/
  token: string; // fine-grained token（仅本地保存，不上传）
  autoSync: boolean;
  intervalMinutes: number; // 15 / 30 / 60 / 360 / 1440
  triggerOnEdit: boolean; // 内容变更后防抖3分钟上传
  triggerOnOpen: boolean; // 打开应用时检查
  promptOnClose: boolean; // 关闭页面前提示
  autoPullOnStart: boolean; // 启动时自动拉取
  conflictPolicy: SyncConflictPolicy; // remote / local / ask
  encryptionEnabled: boolean; // AES-GCM 加密开关
  encryptionPassphrase: string; // 加密口令（仅本地保存）
  lastStatus: 'never' | 'syncing' | 'ok' | 'error';
  lastError?: string;
  lastSyncedAt?: number;
  lastSyncedHashes: Record<string, string>; // 增量哈希记录
  lastFileCount?: number;
}

export interface AppSettings {
  nickname: string;
  avatarImageId?: string;
  avatarDataUrl?: string;
  dailyGoalMinutes: number;
  readingSpeedWpm: number;
  readingSpeedSource?: 'auto' | 'manual';
  statsAvgMode?: 'active' | 'calendar';
  readerFontSize: ReaderFontSize;
  readerLineHeight: number;
  readerFontFamily: ReaderFontFamily;
  readerTextIndent: boolean;
  readerContentWidth: 'narrow' | 'standard' | 'wide';
  readerTheme: ReaderThemeId;
  readerCustomBg?: ReaderCustomBg;
  readerShowMusicCapsule?: boolean;
  coverGrayscale?: boolean;
  appAppearance: 'light' | 'paper';
  themeShade: 'pure' | 'soft';
  activeSchemeId: string; // 当前启用的外观方案 ID
  characterInjectMode: CharacterInjectMode; // 'detailed' 分条注入 | 'summary' 打包总览
  backgroundGen?: BackgroundGenSettings;
  lastSyncAt?: number;
  githubSync: GitHubSyncConfig;
}

export interface FullBackupPayload {
  version: number;
  exportedAt: number;
  app: 'Mielle' | string;
  data: {
    books: Book[];
    volumes: Volume[];
    chapters: Chapter[];
    characters: CharacterCard[];
    worldBooks?: WorldBook[];
    aiPersona?: AiPersonaSetting;
    styles?: WritingStyle[];
    appearanceSchemes?: AppearanceScheme[];
    covers?: CoverItem[];
    drafts?: GenerationDraft[];
    readingSessions: ReadingSession[];
    bookProgress?: BookProgress[];
    dailyStats?: DailyStatRecord[];
    notes: ReadingNote[];
    highlights?: ReaderHighlight[];
    bookmarks: Bookmark[];
    segComments?: ChapterSegComments[];
    reviews: BookReview[];
    bookGroups: BookGroup[];
    bookLists: BookList[];
    promptTemplates: PromptTemplate[];
    generationLogs: GenerationLog[];
    usageRecords?: UsageRecord[];
  };
  settings?: Omit<AppSettings, 'githubSync'>;
}
