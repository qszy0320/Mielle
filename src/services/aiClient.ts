import { dbApi } from '../db/indexedDb';
import {
  AiPersonaMode,
  ApiProfile,
  ApiProtocol,
  EndpointProbeLog,
  ProbeStepResult,
  UsageRecord,
} from '../types/models';
import { uid } from '../utils/format';
import { broadcastSyncEvent, loadApiProfiles, saveApiProfiles, saveProbeLog } from '../utils/storage';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiDiagnostics {
  method: 'POST' | 'GET';
  finalUrl: string;
  protocol: ApiProfile['protocol'] | 'server-gemini';
  model: string;
  stream: boolean;
  paramsSummary?: string;
  status?: number;
  contentType?: string;
  durationMs: number;
  responsePreview?: string;
  autoAppendedV1?: boolean;
  note?: string;
}

export interface StreamCallbacks {
  onToken: (chunk: string, fullText: string) => void;
  onComplete?: (fullText: string) => void;
  onError?: (err: ApiRequestError) => void;
  onParamDowngraded?: (paramName: string) => void;
  onContextCompressed?: () => void;
}

export class ApiRequestError extends Error {
  status?: number;
  rawMessage: string;
  zhReason: string;
  diagnostics?: AiDiagnostics;
  isHtmlResponse?: boolean;
  isEmptyOutput?: boolean;
  canSwitchToFetchModels?: boolean;
  isContextOverflow?: boolean;
  possibleCauses?: string[];
  resetAfterHint?: string;
  consecutiveFailures?: number;

  constructor(
    zhReason: string,
    rawMessage: string,
    status?: number,
    extra?: {
      diagnostics?: AiDiagnostics;
      isHtmlResponse?: boolean;
      isEmptyOutput?: boolean;
      canSwitchToFetchModels?: boolean;
      isContextOverflow?: boolean;
      possibleCauses?: string[];
      resetAfterHint?: string;
      consecutiveFailures?: number;
    }
  ) {
    super(zhReason);
    this.status = status;
    this.rawMessage = rawMessage;
    this.zhReason = zhReason;
    if (extra) {
      this.diagnostics = extra.diagnostics;
      this.isHtmlResponse = extra.isHtmlResponse;
      this.isEmptyOutput = extra.isEmptyOutput;
      this.canSwitchToFetchModels = extra.canSwitchToFetchModels;
      this.isContextOverflow = extra.isContextOverflow;
      this.possibleCauses = extra.possibleCauses;
      this.resetAfterHint = extra.resetAfterHint;
      this.consecutiveFailures = extra.consecutiveFailures;
    }
  }
}

const FAIL_COUNT_KEY = 'mielle:ai_consecutive_failures';

export function getConsecutiveAiFailures(): number {
  try {
    const raw = localStorage.getItem(FAIL_COUNT_KEY);
    const n = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function resetConsecutiveAiFailures(): void {
  try {
    localStorage.setItem(FAIL_COUNT_KEY, '0');
  } catch {
    // ignore
  }
}

function recordConsecutiveAiFailure(): number {
  const next = getConsecutiveAiFailures() + 1;
  try {
    localStorage.setItem(FAIL_COUNT_KEY, String(next));
  } catch {
    // ignore
  }
  return next;
}

// 本地 Token 估算函数：中文按 1 字 ≈ 0.6 token，英文按 4 字符 ≈ 1 token
export function estimateTokensLocal(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let ascii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) cjk++;
    else ascii++;
  }
  return Math.max(1, Math.ceil(cjk * 0.6 + ascii / 4));
}

// 清理模型输出中的多余 Markdown 代码块围栏、客套语与重复标题
export function cleanGeneratedNovelText(raw: string, chapterTitle?: string): string {
  if (!raw) return '';
  let text = raw.replace(/\r\n/g, '\n').trim();

  // 剥离最外层 ```markdown ... ``` 或 ``` ... ```
  const fenceMatch = text.match(/^```(?:markdown|md|txt|text)?\s*\n([\s\S]*?)\n?```\s*$/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  } else {
    text = text.replace(/^```(?:markdown|md|txt|text)?\s*\n/i, '').replace(/\n```\s*$/i, '').trim();
  }

  // 剥离常见开篇 AI 客套行
  const lines = text.split('\n');
  while (lines.length > 1) {
    const first = lines[0].trim();
    if (!first) {
      lines.shift();
      continue;
    }
    if (
      /^(好的|没问题|当然|遵命|了解)[，,。！!]?.*(以下|下面|为您|开始|创作|续写|正文)[：:]?\s*$/.test(
        first
      ) ||
      /^(以下|下面)(是|为).*?(正文|章节|内容)[：:]?\s*$/.test(first)
    ) {
      lines.shift();
      continue;
    }
    break;
  }

  // 若首行与章节标题完全重复，去掉重复标题行
  if (chapterTitle && lines.length > 1) {
    const norm = (s: string) =>
      s
        .replace(/^[#\s*《「『]+/, '')
        .replace(/[》」』*\s]+$/, '')
        .replace(/\s+/g, '');
    const normTitle = norm(chapterTitle);
    const normFirst = norm(lines[0]);
    if (normTitle && normFirst && normFirst === normTitle) {
      lines.shift();
      while (lines.length > 0 && !lines[0].trim()) lines.shift();
    }
  }

  return lines.join('\n').trim();
}

export function maskSecretUrlOrKey(input: string): string {
  if (!input) return '';
  return input
    .replace(/(sk-[A-Za-z0-9_-]{3})[A-Za-z0-9_-]+/g, '$1***')
    .replace(/(AIza[A-Za-z0-9_-]{4})[A-Za-z0-9_-]+/g, '$1***')
    .replace(/(key=)[^&\s]+/gi, '$1***')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1sk-***');
}

export interface NormalizedUrlResult {
  valid: boolean;
  normalized: string;
  baseWithoutQuery: string;
  query: string;
  httpWarning?: string;
  error?: string;
}

// 一、URL 规范化（去首尾空白/全角空格/不可见字符，补 https://，去末尾斜杠与 #，分离保存 query）
export function normalizeInputUrl(rawUrl: string): NormalizedUrlResult {
  // 去除所有不可见控制字符与零宽字符
  const noInvisible = (rawUrl || '').replace(/[\u200B-\u200D\uFEFF\u00AD\u0000-\u001F\u007F]/g, '');
  const trimmed = noInvisible.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');

  if (!trimmed) {
    return {
      valid: false,
      normalized: '',
      baseWithoutQuery: '',
      query: '',
      error: '未填写 Base URL',
    };
  }

  if (/[\s\u3000\u4e00-\u9fff]/.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      baseWithoutQuery: '',
      query: '',
      error: 'Base URL 包含空格或中文字符，可能填成了网页内容或说明文字',
    };
  }

  // 去掉 # 及其后片段
  const hashIdx = trimmed.indexOf('#');
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;

  // 缺少协议头时自动补 https://
  const withScheme = /^https?:\/\//i.test(withoutHash) ? withoutHash : `https://${withoutHash}`;

  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return {
      valid: false,
      normalized: '',
      baseWithoutQuery: '',
      query: '',
      error: 'Base URL 格式不正确，应以 https:// 开头',
    };
  }

  if (!parsed.hostname || /[^\x21-\x7E]/.test(parsed.hostname)) {
    return {
      valid: false,
      normalized: '',
      baseWithoutQuery: '',
      query: '',
      error: 'Base URL 域名格式不合法',
    };
  }

  const isLocalhost =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]';
  const httpWarning =
    parsed.protocol === 'http:' && !isLocalhost
      ? '当前使用 http://，建议使用 https 以保证安全与浏览器兼容性'
      : undefined;

  const query = parsed.search || '';
  const pathClean = parsed.pathname.replace(/\/+$/, '');
  const baseWithoutQuery = `${parsed.protocol}//${parsed.host}${pathClean}`;

  return {
    valid: true,
    normalized: `${baseWithoutQuery}${query}`,
    baseWithoutQuery,
    query,
    httpWarning,
  };
}

const VERSION_SEGMENT_RE =
  /\/(v\d+(?:beta)?|api\/v\d+|openai\/v\d+|compatible-mode\/v\d+|anthropic\/v\d+)$/i;

export interface CandidateGenerationResult {
  candidates: string[];
  displayCandidates: string[];
  normalizedBase: string;
  isFullEndpoint: boolean;
  httpWarning?: string;
  error?: string;
}

// 二、候选端点生成规则（不删除用户原有路径如 /gpt、/relay，去重并限制最多 6 个）
export function generateEndpointCandidates(
  rawUrl: string,
  protocol: ApiProtocol,
  model: string,
  customFullEndpoint: boolean
): CandidateGenerationResult {
  const norm = normalizeInputUrl(rawUrl);
  if (!norm.valid) {
    return {
      candidates: [],
      displayCandidates: [],
      normalizedBase: '',
      isFullEndpoint: false,
      error: norm.error,
    };
  }

  const B = norm.baseWithoutQuery;
  const q = norm.query;
  const safeModel = encodeURIComponent(model || 'gpt-4o-mini');

  const alreadyFull =
    customFullEndpoint ||
    /\/chat\/completions$/i.test(B) ||
    /\/messages$/i.test(B) ||
    /:streamGenerateContent$/i.test(B) ||
    /:generateContent$/i.test(B);

  let rawCandidates: string[] = [];

  if (alreadyFull) {
    rawCandidates = [`${B}${q}`];
  } else if (protocol === 'gemini') {
    if (/\/v1beta$/i.test(B)) {
      rawCandidates = [`${B}/models/{model}:streamGenerateContent${q}`];
    } else {
      rawCandidates = [
        `${B}/v1beta/models/{model}:streamGenerateContent${q}`,
        `${B}/models/{model}:streamGenerateContent${q}`,
      ];
    }
  } else if (protocol === 'anthropic') {
    if (VERSION_SEGMENT_RE.test(B)) {
      rawCandidates = [`${B}/messages${q}`];
    } else {
      rawCandidates = [
        `${B}/messages${q}`,
        `${B}/v1/messages${q}`,
        `${B}/api/v1/messages${q}`,
        `${B}/api/messages${q}`,
      ];
    }
  } else {
    if (VERSION_SEGMENT_RE.test(B)) {
      rawCandidates = [`${B}/chat/completions${q}`];
    } else {
      rawCandidates = [
        `${B}/chat/completions${q}`,
        `${B}/v1/chat/completions${q}`,
        `${B}/api/v1/chat/completions${q}`,
        `${B}/openai/v1/chat/completions${q}`,
        `${B}/api/chat/completions${q}`,
      ];
    }
  }

  const deduped = Array.from(new Set(rawCandidates)).slice(0, 6);
  const displayCandidates = deduped.map((c) => c.replace(/\{model\}/g, safeModel));

  return {
    candidates: deduped,
    displayCandidates,
    normalizedBase: norm.normalized,
    isFullEndpoint: alreadyFull,
    httpWarning: norm.httpWarning,
  };
}

export function computeProfileSignature(
  profile: Pick<ApiProfile, 'baseUrl' | 'protocol' | 'customFullEndpoint'>
): string {
  const norm = normalizeInputUrl(profile.baseUrl || '');
  const baseKey = norm.valid ? norm.normalized : (profile.baseUrl || '').trim();
  return `${baseKey}|${profile.protocol}|${profile.customFullEndpoint ? '1' : '0'}`;
}

export function validateProfileBeforeCall(
  profile: ApiProfile,
  model?: string,
  requireModel = true
): ApiRequestError | null {
  const norm = normalizeInputUrl(profile.baseUrl || '');
  if (!norm.valid) {
    return new ApiRequestError(
      norm.error || 'Base URL 格式不正确，应以 https:// 开头',
      `Invalid Base URL: ${profile.baseUrl}`,
      undefined,
      {
        possibleCauses: ['未填写 Base URL，或地址中包含空格/中文字符'],
      }
    );
  }
  if (
    !profile.customFullEndpoint &&
    /\/(index\.html?|login|register|dashboard)(?:$|[?#])/i.test(norm.baseWithoutQuery)
  ) {
    return new ApiRequestError(
      'Base URL 可能填成了网页地址（包含 /index.html 或 /login），请确认应填到接口域名或 /v1 层级',
      `Suspicious web page URL: ${norm.normalized}`,
      undefined,
      {
        possibleCauses: [
          '正确示例：https://api.example.com 或 https://api.example.com/v1',
          '不要填写中转站的登录页、控制台页或对话页网址',
        ],
      }
    );
  }
  if (!profile.apiKey || !profile.apiKey.trim()) {
    return new ApiRequestError('未填写 API Key', 'Missing API Key');
  }
  if (requireModel && (!model || !model.trim())) {
    return new ApiRequestError('未选择模型', 'Missing model ID');
  }
  return null;
}

// 规范化 Base URL（去首尾空白与斜杠，保留已有版本段，不重复追加）
export function normalizeBaseUrl(
  rawUrl: string,
  protocol: ApiProfile['protocol'],
  customFullEndpoint: boolean
): { base: string; autoAppendedV1: boolean } {
  const norm = normalizeInputUrl(rawUrl);
  const cleaned = norm.valid ? norm.baseWithoutQuery : rawUrl.trim().replace(/\/+$/, '');
  if (!cleaned) return { base: '', autoAppendedV1: false };
  if (customFullEndpoint) return { base: cleaned, autoAppendedV1: false };

  if (protocol === 'gemini') {
    if (/\/v1beta$/i.test(cleaned)) {
      return { base: cleaned, autoAppendedV1: false };
    }
    if (/\/v1$/i.test(cleaned)) {
      return { base: cleaned, autoAppendedV1: false };
    }
    return { base: `${cleaned}/v1beta`, autoAppendedV1: true };
  }

  if (VERSION_SEGMENT_RE.test(cleaned)) {
    return { base: cleaned, autoAppendedV1: false };
  }
  if (/\/(chat\/completions|messages)$/i.test(cleaned)) {
    return { base: cleaned, autoAppendedV1: false };
  }
  return { base: `${cleaned}/v1`, autoAppendedV1: true };
}

function applyProxyPrefix(url: string, proxyPrefix: string): string {
  const prefix = proxyPrefix.trim();
  if (!prefix) return url;
  if (prefix.endsWith('/') || prefix.endsWith('?') || prefix.endsWith('=')) {
    return `${prefix}${url}`;
  }
  return `${prefix}/${url}`;
}

function materializeTemplateUrl(
  templateUrl: string,
  protocol: ApiProtocol,
  model: string,
  stream: boolean,
  apiKey: string
): string {
  let target = templateUrl.replace(/\{model\}/g, encodeURIComponent(model || 'gpt-4o-mini'));
  if (protocol === 'gemini') {
    if (!stream && /:streamGenerateContent/i.test(target)) {
      target = target
        .replace(/:streamGenerateContent/i, ':generateContent')
        .replace(/([?&])alt=sse(&?)/i, (_, p1, p2) => (p2 ? p1 : ''));
      target = target.replace(/[?&]$/, '');
    } else if (stream && /:streamGenerateContent/i.test(target) && !/[?&]alt=sse/i.test(target)) {
      target += (target.includes('?') ? '&' : '?') + 'alt=sse';
    }
    if (apiKey && !/[?&]key=/i.test(target)) {
      target += (target.includes('?') ? '&' : '?') + `key=${encodeURIComponent(apiKey)}`;
    }
  }
  return target;
}

export function buildEndpointUrl(
  profile: ApiProfile,
  model: string,
  stream: boolean,
  proxyPrefix: string,
  opts?: { skipV1Fallback?: boolean; overrideTemplate?: string }
): { finalUrl: string; templateUrl: string; autoAppendedV1: boolean } {
  const sig = computeProfileSignature(profile);
  const canUseCached =
    !opts?.overrideTemplate &&
    !opts?.skipV1Fallback &&
    Boolean(profile.resolvedEndpoint) &&
    (profile.resolvedBy === 'manual' || profile.resolvedSignature === sig);

  if (opts?.overrideTemplate) {
    const rawTarget = materializeTemplateUrl(
      opts.overrideTemplate,
      profile.protocol,
      model,
      stream,
      profile.apiKey
    );
    return {
      finalUrl: applyProxyPrefix(rawTarget, proxyPrefix),
      templateUrl: opts.overrideTemplate,
      autoAppendedV1: false,
    };
  }

  if (canUseCached && profile.resolvedEndpoint) {
    const rawTarget = materializeTemplateUrl(
      profile.resolvedEndpoint,
      profile.protocol,
      model,
      stream,
      profile.apiKey
    );
    return {
      finalUrl: applyProxyPrefix(rawTarget, proxyPrefix),
      templateUrl: profile.resolvedEndpoint,
      autoAppendedV1: false,
    };
  }

  const gen = generateEndpointCandidates(
    profile.baseUrl,
    profile.protocol,
    model,
    profile.customFullEndpoint
  );
  const fallbackTemplate =
    gen.candidates[0] ||
    (profile.baseUrl || '').trim().replace(/\/+$/, '');

  const chosenTemplate =
    opts?.skipV1Fallback && gen.candidates.length > 1 ? gen.candidates[1] : fallbackTemplate;

  const rawTarget = materializeTemplateUrl(
    chosenTemplate,
    profile.protocol,
    model,
    stream,
    profile.apiKey
  );

  return {
    finalUrl: applyProxyPrefix(rawTarget, proxyPrefix),
    templateUrl: chosenTemplate,
    autoAppendedV1: !gen.isFullEndpoint && chosenTemplate !== `${gen.normalizedBase}/chat/completions`,
  };
}

export function previewEndpointUrl(
  profile: Pick<
    ApiProfile,
    'baseUrl' | 'protocol' | 'customFullEndpoint' | 'defaultModel' | 'models' | 'resolvedEndpoint' | 'resolvedBy' | 'resolvedSignature' | 'autoResolve'
  >,
  proxyPrefix: string
): { url: string; sourceLabel: string; httpWarning?: string; error?: string } {
  const norm = normalizeInputUrl(profile.baseUrl || '');
  if (!norm.valid) {
    return { url: '', sourceLabel: '地址无效', error: norm.error };
  }
  const model = profile.defaultModel || profile.models?.[0] || 'gpt-4o-mini';
  const sig = computeProfileSignature(profile);
  const hasValidCached =
    Boolean(profile.resolvedEndpoint) &&
    (profile.resolvedBy === 'manual' || profile.resolvedSignature === sig);

  if (hasValidCached && profile.resolvedEndpoint) {
    const materialized = materializeTemplateUrl(
      profile.resolvedEndpoint,
      profile.protocol,
      model,
      true,
      '***'
    );
    return {
      url: maskSecretUrlOrKey(applyProxyPrefix(materialized, proxyPrefix)),
      sourceLabel: profile.resolvedBy === 'manual' ? '手动指定' : '已解析缓存',
      httpWarning: norm.httpWarning,
    };
  }

  const gen = generateEndpointCandidates(
    profile.baseUrl,
    profile.protocol,
    model,
    profile.customFullEndpoint
  );
  // 若未解析且无版本段，通常优先探测第一个或带 /v1 的候选，预览展示首个候选
  const firstCandidate = gen.candidates[0] || norm.normalized;
  const materialized = materializeTemplateUrl(firstCandidate, profile.protocol, model, true, '***');
  return {
    url: maskSecretUrlOrKey(applyProxyPrefix(materialized, proxyPrefix)),
    sourceLabel: gen.isFullEndpoint
      ? '完整端点'
      : profile.autoResolve === false
      ? '直接拼接'
      : `待解析（${gen.candidates.length} 个候选）`,
    httpWarning: norm.httpWarning,
  };
}

function isHtmlContent(bodyText: string, contentType: string): boolean {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) return true;
  const trimmed = bodyText.trimStart();
  if (!trimmed) return false;
  if (trimmed.startsWith('<')) return true;
  if (/^<!doctype\s+html/i.test(trimmed) || /<html[\s>]/i.test(trimmed.slice(0, 300))) return true;
  return false;
}

function buildHtmlError(
  method: 'POST' | 'GET',
  finalUrl: string,
  status: number,
  bodyText: string,
  diag: AiDiagnostics
): ApiRequestError {
  const preview = bodyText.replace(/\s+/g, ' ').trim().slice(0, 80) || '(空响应)';
  const safeUrl = maskSecretUrlOrKey(finalUrl);
  const zhReason = [
    '服务器返回的是网页而不是接口数据。',
    '可能原因：① Base URL 填成了站点首页，正确应填到 /v1 层级；② 该服务没有这个接口路径；③ 被 Cloudflare 或防火墙拦截；④ 该服务需要先登录。',
    `请求地址：${method} ${safeUrl}`,
    `状态码：${status}`,
    `返回内容开头：${preview}`,
  ].join('\n');

  return new ApiRequestError(zhReason, preview, status, {
    diagnostics: { ...diag, responsePreview: preview },
    isHtmlResponse: true,
    possibleCauses: [
      '① Base URL 填成了站点首页，正确应填到 /v1 层级',
      '② 该服务没有这个接口路径或协议类型不匹配',
      '③ 被 Cloudflare 人机验证或防火墙拦截',
      '④ 该服务地址需要先登录才能访问',
    ],
  });
}

function extractApiErrorMessage(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed?.error === 'string') return parsed.error;
    if (typeof parsed?.error?.message === 'string') return parsed.error.message;
    if (typeof parsed?.message === 'string') return parsed.message;
    if (typeof parsed?.detail === 'string') return parsed.detail;
  } catch {
    // not JSON
  }
  return trimmed.slice(0, 200);
}

function extractResetHint(headers: Headers): string | undefined {
  const retryAfter = headers.get('retry-after');
  const resetReq = headers.get('x-ratelimit-reset-requests') || headers.get('x-ratelimit-reset-tokens');
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs)) return `建议等待 ${Math.ceil(secs)} 秒后重试`;
    return `恢复时间：${retryAfter}`;
  }
  if (resetReq) return `额度重置周期：${resetReq}`;
  return undefined;
}

function buildHttpApiError(params: {
  method: 'POST' | 'GET';
  finalUrl: string;
  status: number;
  contentType: string;
  bodyText: string;
  model: string;
  headers?: Headers;
  diagnostics: AiDiagnostics;
}): ApiRequestError {
  const { method, finalUrl, status, contentType, bodyText, model, headers, diagnostics } = params;
  const diagWithPreview: AiDiagnostics = {
    ...diagnostics,
    status,
    contentType,
    responsePreview: bodyText.slice(0, 240),
  };

  if (isHtmlContent(bodyText, contentType)) {
    return buildHtmlError(method, finalUrl, status, bodyText, diagWithPreview);
  }

  const serverMsg = extractApiErrorMessage(bodyText);
  const lower = `${serverMsg}\n${bodyText}`.toLowerCase();

  if (status === 401) {
    return new ApiRequestError('API Key 无效或已过期', serverMsg || '401 Unauthorized', 401, {
      diagnostics: diagWithPreview,
      possibleCauses: ['API Key 填写错误、包含多余空格，或密钥已被吊销'],
    });
  }

  if (status === 403) {
    return new ApiRequestError('Key 无权限，或被地区/风控限制', serverMsg || '403 Forbidden', 403, {
      diagnostics: diagWithPreview,
      possibleCauses: ['当前密钥无权调用该模型', '节点地区受限或触发服务商风控'],
    });
  }

  if (status === 404) {
    return new ApiRequestError(
      `接口路径或模型不存在（${model}）`,
      serverMsg || '404 Not Found',
      404,
      {
        diagnostics: diagWithPreview,
        canSwitchToFetchModels: true,
        possibleCauses: [
          `模型名称「${model}」未在服务端开通或拼写有误`,
          'Base URL 路径层级不正确（可尝试重新拉取模型列表确认）',
        ],
      }
    );
  }

  if (status === 405) {
    return new ApiRequestError(
      '该地址不支持此请求方法，请确认协议类型是否选对（OpenAI / Anthropic / Gemini）',
      serverMsg || '405 Method Not Allowed',
      405,
      {
        diagnostics: diagWithPreview,
      }
    );
  }

  if (status === 413) {
    return new ApiRequestError('请求内容过长，超出服务端限制', serverMsg || '413 Payload Too Large', 413, {
      diagnostics: diagWithPreview,
      isContextOverflow: true,
    });
  }

  if (status === 400 || status === 422) {
    if (
      /context_length|maximum context|max_context|too many tokens|token limit|prompt is too long|exceeds the maximum/i.test(
        lower
      )
    ) {
      return new ApiRequestError(
        '上下文超出模型窗口限制',
        serverMsg || 'Context length exceeded',
        status,
        {
          diagnostics: diagWithPreview,
          isContextOverflow: true,
        }
      );
    }
    return new ApiRequestError(
      serverMsg ? `请求参数被拒绝：${serverMsg}` : `请求格式或参数错误（${status}）`,
      serverMsg || bodyText,
      status,
      { diagnostics: diagWithPreview }
    );
  }

  if (status === 429) {
    const resetAfterHint = headers ? extractResetHint(headers) : undefined;
    return new ApiRequestError(
      serverMsg ? `请求过于频繁或额度不足（${serverMsg}）` : '请求过于频繁或额度不足',
      serverMsg || '429 Too Many Requests',
      429,
      {
        diagnostics: diagWithPreview,
        resetAfterHint,
        possibleCauses: [
          resetAfterHint || '请稍候再试，或检查中转站剩余额度与并发限制',
        ],
      }
    );
  }

  if (status >= 500) {
    return new ApiRequestError(
      `${status} 服务商上游临时错误，请稍后重试`,
      serverMsg || `HTTP ${status}`,
      status,
      {
        diagnostics: diagWithPreview,
      }
    );
  }

  return new ApiRequestError(
    serverMsg ? `请求失败（${status}）：${serverMsg}` : `请求失败（状态码 ${status}）`,
    serverMsg || bodyText,
    status,
    { diagnostics: diagWithPreview }
  );
}

function classifyFetchError(err: unknown, diag?: AiDiagnostics): ApiRequestError {
  if (err instanceof ApiRequestError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  if (name === 'AbortError' || /aborted|timeout/i.test(msg)) {
    const isTimeout = /timeout|first-byte|idle/i.test(msg);
    return new ApiRequestError(
      isTimeout ? '模型响应超时（30秒未返回首字或60秒无新内容）' : '请求已中断或超时',
      msg,
      undefined,
      { diagnostics: diag }
    );
  }
  if (err instanceof TypeError || /failed to fetch|networkerror|load failed|cors|dns/i.test(msg)) {
    return new ApiRequestError(
      '网络连接失败，或被浏览器 CORS 跨域策略拦截（请检查网络、代理前缀或改用支持 CORS 的中转地址）',
      msg,
      undefined,
      {
        diagnostics: diag,
        possibleCauses: [
          '① 当前网络断开或目标域名 DNS 不可达',
          '② 该接口未开启浏览器 CORS 跨域允许（可在 API 配置中填写代理前缀）',
          '③ HTTPS 站点不能请求未加密的 HTTP 接口',
        ],
      }
    );
  }
  return new ApiRequestError(`请求异常：${msg}`, msg, undefined, { diagnostics: diag });
}

function buildHeaders(profile: ApiProfile): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (profile.protocol === 'anthropic') {
    headers['x-api-key'] = profile.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (profile.protocol !== 'gemini') {
    headers['Authorization'] = `Bearer ${profile.apiKey}`;
  }

  if (profile.customHeaders) {
    for (const [k, v] of Object.entries(profile.customHeaders)) {
      if (k.trim()) headers[k.trim()] = String(v);
    }
  }
  return headers;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function isReasoningModel(model: string): boolean {
  return /^(o1|o3|o4|gpt-5)(-|$|\b)/i.test(model.trim());
}

interface BodyBuildOptions {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  stream?: boolean;
  useMaxCompletionTokens?: boolean;
  omitParams?: Set<string>;
}

function buildRequestBody(
  profile: ApiProfile,
  model: string,
  messages: ChatMessage[],
  opts: BodyBuildOptions
): unknown {
  const omit = opts.omitParams || new Set<string>();
  const temperature = omit.has('temperature') ? undefined : opts.temperature;
  const topP = omit.has('top_p') ? undefined : opts.topP;
  const maxTokens = omit.has('max_tokens') ? undefined : opts.maxTokens;
  const frequencyPenalty = omit.has('frequency_penalty') ? undefined : opts.frequencyPenalty;
  const presencePenalty = omit.has('presence_penalty') ? undefined : opts.presencePenalty;
  const stream = opts.stream ?? profile.stream;

  if (profile.protocol === 'anthropic') {
    const systemMsg = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const nonSystem = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
    const payload: Record<string, unknown> = {
      model,
      stream,
      messages: nonSystem.length > 0 ? nonSystem : [{ role: 'user', content: '继续' }],
    };
    if (isNum(maxTokens)) payload.max_tokens = maxTokens;
    if (isNum(temperature)) payload.temperature = temperature;
    if (isNum(topP)) payload.top_p = topP;
    if (systemMsg) payload.system = systemMsg;
    return payload;
  }

  if (profile.protocol === 'gemini') {
    const systemText = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
    const genCfg: Record<string, unknown> = {};
    if (isNum(temperature)) genCfg.temperature = temperature;
    if (isNum(topP)) genCfg.topP = topP;
    if (isNum(maxTokens)) genCfg.maxOutputTokens = maxTokens;
    return {
      ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
      contents: contents.length > 0 ? contents : [{ role: 'user', parts: [{ text: '继续' }] }],
      ...(Object.keys(genCfg).length > 0 ? { generationConfig: genCfg } : {}),
    };
  }

  // OpenAI 兼容 & 自定义
  const payload: Record<string, unknown> = {
    model,
    messages,
    stream,
  };
  if (isNum(temperature)) payload.temperature = temperature;
  if (isNum(topP)) payload.top_p = topP;
  if (isNum(maxTokens)) {
    if (opts.useMaxCompletionTokens || isReasoningModel(model)) {
      payload.max_completion_tokens = maxTokens;
    } else {
      payload.max_tokens = maxTokens;
    }
  }
  if (isNum(frequencyPenalty)) payload.frequency_penalty = frequencyPenalty;
  if (isNum(presencePenalty)) payload.presence_penalty = presencePenalty;
  return payload;
}

function extractDeltaFromJson(protocol: ApiProfile['protocol'], data: any): {
  delta: string;
  finished: boolean;
} {
  if (!data) return { delta: '', finished: false };
  if (protocol === 'anthropic') {
    const finished = data.type === 'message_stop' || Boolean(data.delta?.stop_reason);
    if (data.type === 'content_block_delta' && data.delta?.text) {
      return { delta: data.delta.text, finished };
    }
    return { delta: '', finished };
  }
  if (protocol === 'gemini') {
    const parts = data.candidates?.[0]?.content?.parts;
    const finished = Boolean(data.candidates?.[0]?.finishReason);
    const delta = Array.isArray(parts) ? parts.map((p: any) => p.text || '').join('') : '';
    return { delta, finished };
  }
  const choice = data.choices?.[0];
  const finished = Boolean(choice?.finish_reason);
  const delta = choice?.delta?.content || choice?.message?.content || '';
  return { delta, finished };
}

function extractFullFromJson(protocol: ApiProfile['protocol'], data: any): string {
  if (!data) return '';
  if (protocol === 'anthropic') {
    if (Array.isArray(data.content)) {
      return data.content.map((c: any) => c.text || '').join('');
    }
    return '';
  }
  if (protocol === 'gemini') {
    const parts = data.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      return parts.map((p: any) => p.text || '').join('');
    }
    return '';
  }
  return data.choices?.[0]?.message?.content || data.choices?.[0]?.text || '';
}

function extractUsageFromJson(
  protocol: ApiProfile['protocol'],
  data: any,
  acc: { promptTokens?: number; completionTokens?: number }
): void {
  if (!data) return;
  if (protocol === 'anthropic') {
    if (data.message?.usage?.input_tokens !== undefined) {
      acc.promptTokens = Number(data.message.usage.input_tokens);
    }
    if (data.usage?.input_tokens !== undefined) {
      acc.promptTokens = Number(data.usage.input_tokens);
    }
    if (data.usage?.output_tokens !== undefined) {
      acc.completionTokens = Number(data.usage.output_tokens);
    }
    return;
  }
  if (protocol === 'gemini') {
    if (data.usageMetadata) {
      if (data.usageMetadata.promptTokenCount !== undefined) {
        acc.promptTokens = Number(data.usageMetadata.promptTokenCount);
      }
      if (data.usageMetadata.candidatesTokenCount !== undefined) {
        acc.completionTokens = Number(data.usageMetadata.candidatesTokenCount);
      }
    }
    return;
  }
  if (data.usage) {
    if (data.usage.prompt_tokens !== undefined) acc.promptTokens = Number(data.usage.prompt_tokens);
    if (data.usage.completion_tokens !== undefined) {
      acc.completionTokens = Number(data.usage.completion_tokens);
    }
  }
}

function defaultCompressMessagesBy30Percent(messages: ChatMessage[]): ChatMessage[] | null {
  let changed = false;
  const next = messages.map((m, idx) => {
    // 尽量保留 system 尾段，对非 system 最长消息或历史正文裁减 30%
    if (m.role === 'system' && idx === 0 && messages.length > 1) return m;
    if (m.content.length > 400) {
      changed = true;
      const keep = Math.max(200, Math.floor(m.content.length * 0.7));
      return {
        ...m,
        content: m.content.slice(-keep),
      };
    }
    return m;
  });
  if (!changed && messages.length > 1) {
    // 压缩第一条 system 消息尾部
    const first = messages[0];
    if (first.content.length > 400) {
      return [
        { ...first, content: first.content.slice(0, Math.floor(first.content.length * 0.7)) },
        ...messages.slice(1),
      ];
    }
  }
  return changed ? next : null;
}

function detectUnsupportedParam(rawMsg: string): string | null {
  const lower = rawMsg.toLowerCase();
  if (!/(unsupported|unknown|unrecognized|not allowed|invalid|not supported|cannot)/i.test(lower)) {
    return null;
  }
  if (/\bmax_tokens\b/.test(lower) && /\bmax_completion_tokens\b/.test(lower)) {
    return 'swap_max_completion_tokens';
  }
  if (/\btemperature\b/.test(lower)) return 'temperature';
  if (/\btop_p\b|\btopp\b/.test(lower)) return 'top_p';
  if (/\bmax_tokens\b/.test(lower)) return 'max_tokens';
  if (/\bfrequency_penalty\b/.test(lower)) return 'frequency_penalty';
  if (/\bpresence_penalty\b/.test(lower)) return 'presence_penalty';
  return null;
}

export interface UsageTrackingMeta {
  actionType?: string;
  presetName?: string;
  injectedChars?: number;
  personaMode?: AiPersonaMode;
  skipUsageLog?: boolean;
  onUsageSaved?: (record: UsageRecord) => void;
  onProfileResolved?: (updatedProfile: ApiProfile) => void;
}

function createSseStreamWorker(
  protocol: ApiProfile['protocol'] | 'server-gemini'
): Worker | null {
  try {
    if (typeof Worker === 'undefined') return null;
    const worker = new Worker(new URL('../workers/streamParserWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.postMessage({ type: 'init', protocol });
    return worker;
  } catch {
    return null;
  }
}

function updateStoredProfileResolved(
  profileId: string,
  patch: Partial<ApiProfile>,
  onProfileResolved?: (updated: ApiProfile) => void
): void {
  try {
    const list = loadApiProfiles();
    let updatedItem: ApiProfile | undefined;
    const next = list.map((p) => {
      if (p.id === profileId) {
        updatedItem = { ...p, ...patch };
        return updatedItem;
      }
      return p;
    });
    if (updatedItem) {
      saveApiProfiles(next);
      broadcastSyncEvent({ type: 'settings-updated' });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('mielle:profiles-synced'));
      }
      onProfileResolved?.(updatedItem);
    }
  } catch {
    // ignore storage errors
  }
}

export interface ResolveEndpointResult {
  ok: boolean;
  resolvedEndpoint?: string;
  matchedType?: '2xx' | 'auth' | 'param' | 'rate_limit';
  latencyMs: number;
  message: string;
  steps: ProbeStepResult[];
  httpWarning?: string;
  errorObj?: ApiRequestError;
}

// 三、自适应端点探测（顺序探测，间隔 300ms，单次超时 15s，不重试；记录「探测」日志）
export async function resolveProfileEndpoint(
  profile: ApiProfile,
  proxyPrefix: string,
  opts?: {
    model?: string;
    onStep?: (steps: ProbeStepResult[]) => void;
    persistToStorage?: boolean;
  }
): Promise<ResolveEndpointResult> {
  const overallStart = performance.now();
  const model = opts?.model || profile.defaultModel || profile.models[0] || 'gpt-4o-mini';

  const preErr = validateProfileBeforeCall(profile, model, true);
  if (preErr) {
    return {
      ok: false,
      latencyMs: 0,
      message: preErr.zhReason,
      steps: [],
      errorObj: preErr,
    };
  }

  const gen = generateEndpointCandidates(
    profile.baseUrl,
    profile.protocol,
    model,
    profile.customFullEndpoint
  );
  if (gen.error || gen.candidates.length === 0) {
    const err = new ApiRequestError(gen.error || '无法生成候选端点', gen.error || 'Invalid URL');
    return {
      ok: false,
      latencyMs: 0,
      message: err.zhReason,
      steps: [],
      errorObj: err,
    };
  }

  const steps: ProbeStepResult[] = gen.candidates.map((c, idx) => ({
    candidate: c,
    displayUrl: maskSecretUrlOrKey(gen.displayCandidates[idx] || c),
    status: 'pending',
  }));
  opts?.onStep?.([...steps]);

  const headers = buildHeaders(profile);
  const probeBody =
    profile.protocol === 'gemini'
      ? {
          contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
          generationConfig: { maxOutputTokens: 1 },
        }
      : {
          model,
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
          stream: false,
        };

  let matchedTemplate: string | undefined;
  let matchedType: ResolveEndpointResult['matchedType'];
  let matchedMessage = '';
  let matchedErrorObj: ApiRequestError | undefined;
  let totalProbeLatency = 0;

  for (let i = 0; i < gen.candidates.length; i++) {
    const template = gen.candidates[i];
    // 探测阶段 Gemini 使用 generateContent 非流式或 streamGenerateContent 非流式测试路径
    const rawTarget = materializeTemplateUrl(
      template,
      profile.protocol,
      model,
      false,
      profile.apiKey
    );
    const finalUrl = applyProxyPrefix(rawTarget, proxyPrefix);

    steps[i] = { ...steps[i], status: 'probing' };
    opts?.onStep?.([...steps]);

    const reqStart = performance.now();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(new Error('timeout')), 15000);

    try {
      const res = await fetch(finalUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(probeBody),
        signal: controller.signal,
      });

      const durationMs = Math.round(performance.now() - reqStart);
      totalProbeLatency = durationMs;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const bodyText = await res.text().catch(() => '');
      const diag: AiDiagnostics = {
        method: 'POST',
        finalUrl,
        protocol: profile.protocol,
        model,
        stream: false,
        status: res.status,
        contentType: contentType || '(未返回)',
        durationMs,
        responsePreview: bodyText.slice(0, 200),
      };

      // 只要是 HTML（无论 200 还是 404/403）一律判定路径不对或被拦截，继续下一个候选
      if (isHtmlContent(bodyText, contentType)) {
        steps[i] = {
          ...steps[i],
          status: 'failed',
          httpStatus: res.status,
          durationMs,
          isHtml: true,
          reason: `返回网页 HTML（HTTP ${res.status}）`,
        };
        opts?.onStep?.([...steps]);
      } else if (res.ok) {
        const isJsonOrSse =
          contentType.includes('application/json') ||
          contentType.includes('+json') ||
          contentType.includes('text/event-stream') ||
          bodyText.trim().startsWith('{') ||
          bodyText.trim().startsWith('[') ||
          bodyText.trim().startsWith('data:');
        if (!isJsonOrSse) {
          steps[i] = {
            ...steps[i],
            status: 'failed',
            httpStatus: res.status,
            durationMs,
            reason: '返回内容不是接口 JSON/SSE',
          };
          opts?.onStep?.([...steps]);
        } else {
          steps[i] = {
            ...steps[i],
            status: 'matched',
            httpStatus: res.status,
            durationMs,
            matchedType: '2xx',
            reason: `HTTP ${res.status} · 连通成功`,
          };
          opts?.onStep?.([...steps]);
          matchedTemplate = template;
          matchedType = '2xx';
          matchedMessage = `✓ 已解析端点（${durationMs}ms）`;
          break;
        }
      } else if (res.status === 401 || res.status === 403) {
        const apiErr = buildHttpApiError({
          method: 'POST',
          finalUrl,
          status: res.status,
          contentType,
          bodyText,
          model,
          headers: res.headers,
          diagnostics: diag,
        });
        steps[i] = {
          ...steps[i],
          status: 'matched',
          httpStatus: res.status,
          durationMs,
          isKeyError: true,
          matchedType: 'auth',
          reason: `端点存在，密钥无效或无权限（${res.status}）`,
        };
        opts?.onStep?.([...steps]);
        matchedTemplate = template;
        matchedType = 'auth';
        matchedMessage = `端点已定位，但 API Key 无效或无权限（${res.status}）`;
        matchedErrorObj = apiErr;
        break;
      } else if (res.status === 400 || res.status === 422) {
        const serverMsg = extractApiErrorMessage(bodyText);
        const apiErr = buildHttpApiError({
          method: 'POST',
          finalUrl,
          status: res.status,
          contentType,
          bodyText,
          model,
          headers: res.headers,
          diagnostics: diag,
        });
        steps[i] = {
          ...steps[i],
          status: 'matched',
          httpStatus: res.status,
          durationMs,
          isModelError: true,
          matchedType: 'param',
          reason: serverMsg
            ? `端点存在，参数/模型提示：${serverMsg.slice(0, 60)}`
            : `端点存在，请检查模型名或参数（${res.status}）`,
        };
        opts?.onStep?.([...steps]);
        matchedTemplate = template;
        matchedType = 'param';
        matchedMessage = serverMsg
          ? `端点已定位，请检查模型或参数（${serverMsg}）`
          : `端点已定位，请检查模型名称（${res.status}）`;
        matchedErrorObj = apiErr;
        break;
      } else if (res.status === 429) {
        const apiErr = buildHttpApiError({
          method: 'POST',
          finalUrl,
          status: res.status,
          contentType,
          bodyText,
          model,
          headers: res.headers,
          diagnostics: diag,
        });
        steps[i] = {
          ...steps[i],
          status: 'matched',
          httpStatus: res.status,
          durationMs,
          matchedType: 'rate_limit',
          reason: '端点存在，当前限流或额度不足（429）',
        };
        opts?.onStep?.([...steps]);
        matchedTemplate = template;
        matchedType = 'rate_limit';
        matchedMessage = '端点已定位，但当前限流或额度不足（429）';
        matchedErrorObj = apiErr;
        break;
      } else {
        // 404 / 405 / 5xx -> 记录原因，继续探测下一个候选
        const serverMsg = extractApiErrorMessage(bodyText);
        steps[i] = {
          ...steps[i],
          status: 'failed',
          httpStatus: res.status,
          durationMs,
          reason:
            res.status === 404
              ? '404 路径不存在'
              : res.status === 405
              ? '405 不支持 POST 方法'
              : serverMsg
              ? `${res.status} ${serverMsg.slice(0, 50)}`
              : `HTTP ${res.status}`,
        };
        opts?.onStep?.([...steps]);
      }
    } catch (err) {
      const durationMs = Math.round(performance.now() - reqStart);
      const classified = classifyFetchError(err);
      steps[i] = {
        ...steps[i],
        status: 'failed',
        durationMs,
        reason: classified.zhReason.split('\n')[0],
      };
      opts?.onStep?.([...steps]);
    } finally {
      window.clearTimeout(timer);
    }

    if (i < gen.candidates.length - 1) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  const overallMs = Math.round(performance.now() - overallStart);
  const sig = computeProfileSignature(profile);

  // 保存本地探测日志（不计入用量统计 token 与调用总数）
  const probeLog: EndpointProbeLog = {
    id: uid('probe'),
    timestamp: Date.now(),
    profileId: profile.id,
    profileName: profile.name,
    inputUrl: profile.baseUrl,
    resolvedEndpoint: matchedTemplate,
    success: matchedType === '2xx',
    steps,
    durationMs: overallMs,
  };
  saveProbeLog(probeLog);

  // 在用量日志中留痕标记为「探测」（token 置 0，统计汇总自动排除）
  try {
    await dbApi.saveUsageRecord({
      id: uid('usg'),
      timestamp: Date.now(),
      actionType: '探测',
      configId: profile.id,
      configName: profile.name,
      protocol: profile.protocol,
      model,
      promptTokens: 0,
      completionTokens: 0,
      tokensEstimated: false,
      durationMs: overallMs,
      status: matchedType === '2xx' ? 'success' : 'failed',
      errorCode: matchedErrorObj?.status ? String(matchedErrorObj.status) : undefined,
      errorMessage: matchedTemplate
        ? `命中端点：${maskSecretUrlOrKey(matchedTemplate)}`
        : `探测全部失败（${steps.length} 个候选）`,
      stream: false,
    });
  } catch {
    // ignore IndexedDB error
  }

  if (matchedTemplate && opts?.persistToStorage !== false) {
    updateStoredProfileResolved(profile.id, {
      resolvedEndpoint: matchedTemplate,
      resolvedAt: Date.now(),
      resolvedBy: profile.customFullEndpoint ? 'manual' : 'auto',
      resolvedSignature: sig,
      consecutiveEndpointFailures: 0,
    });
  }

  if (matchedTemplate) {
    return {
      ok: matchedType === '2xx',
      resolvedEndpoint: matchedTemplate,
      matchedType,
      latencyMs: totalProbeLatency || overallMs,
      message: matchedMessage,
      steps,
      httpWarning: gen.httpWarning,
      errorObj: matchedErrorObj,
    };
  }

  const allHtml = steps.length > 0 && steps.every((s) => s.isHtml);
  const summaryLines = steps.map(
    (s, idx) => `${idx + 1}. ${s.displayUrl} → ${s.reason || '失败'}`
  );
  const failErr = new ApiRequestError(
    `已尝试 ${steps.length} 个候选端点均未能连通。\n${summaryLines.join('\n')}`,
    summaryLines.join('; '),
    steps.find((s) => s.httpStatus)?.httpStatus,
    {
      isHtmlResponse: allHtml,
      possibleCauses: [
        '中转站使用了非标准接口路径，请向站点方确认后开启「手动填写完整端点」',
        '域名不可达、CORS 被浏览器拦截（可尝试配置全局代理前缀）或防火墙拦截',
      ],
    }
  );

  return {
    ok: false,
    latencyMs: overallMs,
    message: `✕ ${steps.length} 个候选地址均未通过探测`,
    steps,
    httpWarning: gen.httpWarning,
    errorObj: failErr,
  };
}

// 统一 callAI 层：请求前校验 + 自适应端点解析与缓存 + 安全响应识别 + SSE 强健流式解析 + 零 token 自动降级重试
export async function streamChatCompletion(params: {
  profile: ApiProfile;
  model: string;
  messages: ChatMessage[];
  proxyPrefix: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  stream?: boolean;
  signal?: AbortSignal;
  callbacks: StreamCallbacks;
  usageMeta?: UsageTrackingMeta;
  onContextOverflowCompress?: (currentMessages: ChatMessage[]) => ChatMessage[] | null;
}): Promise<string> {
  const { model, proxyPrefix, callbacks, usageMeta } = params;
  let profile = params.profile;
  let currentMessages = params.messages;
  let useStream = params.stream ?? profile.stream;
  const startTime = performance.now();

  // 1. 请求前校验（不通过直接报错，不发出请求）
  const preErr = validateProfileBeforeCall(profile, model, true);
  if (preErr) {
    preErr.consecutiveFailures = recordConsecutiveAiFailure();
    callbacks.onError?.(preErr);
    throw preErr;
  }

  // 1.5 首次生成或 Base URL 变更后：若无有效缓存且开启自动解析，先探测候选端点并记住
  const currentSig = computeProfileSignature(profile);
  const hasValidCachedEndpoint =
    Boolean(profile.resolvedEndpoint) &&
    (profile.resolvedBy === 'manual' || profile.resolvedSignature === currentSig);

  if (
    !profile.customFullEndpoint &&
    profile.autoResolve !== false &&
    !hasValidCachedEndpoint &&
    !usageMeta?.skipUsageLog
  ) {
    const resolved = await resolveProfileEndpoint(profile, proxyPrefix, {
      model,
      persistToStorage: true,
    });
    if (!resolved.resolvedEndpoint) {
      const err =
        resolved.errorObj ||
        new ApiRequestError('未能探测到可用的对话端点，请检查 Base URL', 'Endpoint probe failed');
      err.consecutiveFailures = recordConsecutiveAiFailure();
      callbacks.onError?.(err);
      throw err;
    }
    if (resolved.matchedType === 'auth' || resolved.matchedType === 'rate_limit') {
      profile = {
        ...profile,
        resolvedEndpoint: resolved.resolvedEndpoint,
        resolvedAt: Date.now(),
        resolvedBy: 'auto',
        resolvedSignature: currentSig,
        consecutiveEndpointFailures: 0,
      };
      usageMeta?.onProfileResolved?.(profile);
      const err =
        resolved.errorObj ||
        new ApiRequestError(resolved.message, resolved.message);
      err.consecutiveFailures = recordConsecutiveAiFailure();
      callbacks.onError?.(err);
      throw err;
    }
    profile = {
      ...profile,
      resolvedEndpoint: resolved.resolvedEndpoint,
      resolvedAt: Date.now(),
      resolvedBy: 'auto',
      resolvedSignature: currentSig,
      consecutiveEndpointFailures: 0,
    };
    usageMeta?.onProfileResolved?.(profile);
  }

  let currentTemp = 'temperature' in params ? params.temperature : profile.temperature;
  let currentTopP = 'topP' in params ? params.topP : profile.topP;
  let currentMaxTok = 'maxTokens' in params ? params.maxTokens : profile.maxTokens;
  let currentFreq =
    'frequencyPenalty' in params ? params.frequencyPenalty : profile.frequencyPenalty;
  let currentPres =
    'presencePenalty' in params ? params.presencePenalty : profile.presencePenalty;

  const omittedParams = new Set<string>();
  let useMaxCompletionTokens = isReasoningModel(model);
  let skipV1Fallback = false;
  let v1Retried = false;
  let reprobedThisCall = false;
  let contextCompressedOnce = false;
  let sseFallbackDone = false;

  const paramsSummary = () => {
    const parts = [`model=${model}`, `stream=${useStream}`];
    if (isNum(currentTemp) && !omittedParams.has('temperature')) parts.push(`temp=${currentTemp}`);
    if (isNum(currentTopP) && !omittedParams.has('top_p')) parts.push(`topP=${currentTopP}`);
    if (isNum(currentMaxTok) && !omittedParams.has('max_tokens')) {
      parts.push(`${useMaxCompletionTokens ? 'max_completion_tokens' : 'max_tokens'}=${currentMaxTok}`);
    }
    return parts.join(', ');
  };

  const writeUsage = async (
    status: 'success' | 'failed',
    outputText: string,
    apiUsage: { promptTokens?: number; completionTokens?: number },
    errorInfo?: { code?: string; message?: string }
  ) => {
    if (usageMeta?.skipUsageLog) return;
    const promptConcat = currentMessages.map((m) => m.content).join('\n');
    const hasRealPrompt = isNum(apiUsage.promptTokens);
    const hasRealComp = isNum(apiUsage.completionTokens);
    const record: UsageRecord = {
      id: uid('usg'),
      timestamp: Date.now(),
      actionType: usageMeta?.actionType || 'AI 生成',
      configId: profile.id,
      configName: profile.name,
      presetName: usageMeta?.presetName,
      protocol: profile.protocol,
      model,
      promptTokens: hasRealPrompt ? apiUsage.promptTokens! : estimateTokensLocal(promptConcat),
      completionTokens: hasRealComp
        ? apiUsage.completionTokens!
        : outputText
        ? estimateTokensLocal(outputText)
        : 0,
      tokensEstimated: !(hasRealPrompt && hasRealComp),
      durationMs: Math.round(performance.now() - startTime),
      status,
      errorCode: errorInfo?.code,
      errorMessage: errorInfo?.message,
      stream: useStream,
      temperature: currentTemp,
      maxTokens: currentMaxTok,
      injectedChars: usageMeta?.injectedChars,
      personaMode: usageMeta?.personaMode,
      retryMessages: currentMessages,
    };
    try {
      await dbApi.saveUsageRecord(record);
      usageMeta?.onUsageSaved?.(record);
    } catch {
      // ignore IndexedDB write failure
    }
  };

  const maxNormalAttempts = Math.max(1, (profile.maxRetries ?? 0) + 1);
  let normalAttempt = 0;
  let lastErr: ApiRequestError | null = null;
  let receivedAnyTokenOverall = false;

  while (true) {
    normalAttempt += 1;
    const reqStart = performance.now();
    const { finalUrl, autoAppendedV1 } = buildEndpointUrl(profile, model, useStream, proxyPrefix, {
      skipV1Fallback,
    });
    const baseDiag: AiDiagnostics = {
      method: 'POST',
      finalUrl,
      protocol: profile.protocol,
      model,
      stream: useStream,
      paramsSummary: paramsSummary(),
      durationMs: 0,
      autoAppendedV1,
    };

    const reqController = new AbortController();
    let timeoutReason: string | null = null;

    const firstByteMs = useStream ? 30000 : Math.max(15000, profile.timeoutMs || 120000);
    let firstByteTimer: number | null = window.setTimeout(() => {
      timeoutReason = 'first-byte timeout';
      reqController.abort(new Error('first-byte timeout'));
    }, firstByteMs);

    let idleTimer: number | null = null;
    const resetIdleTimer = () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        timeoutReason = 'idle stream timeout';
        reqController.abort(new Error('idle stream timeout'));
      }, 60000);
    };

    const forwardAbort = () => reqController.abort();
    if (params.signal) {
      if (params.signal.aborted) {
        if (firstByteTimer !== null) window.clearTimeout(firstByteTimer);
        throw new ApiRequestError('用户已手动中断生成', 'Aborted by user');
      }
      params.signal.addEventListener('abort', forwardAbort, { once: true });
    }

    let fullText = '';
    let receivedAnyToken = false;
    const apiUsage: { promptTokens?: number; completionTokens?: number } = {};

    try {
      const headers = buildHeaders(profile);
      const body = buildRequestBody(profile, model, currentMessages, {
        temperature: currentTemp,
        topP: currentTopP,
        maxTokens: currentMaxTok,
        frequencyPenalty: currentFreq,
        presencePenalty: currentPres,
        stream: useStream,
        useMaxCompletionTokens,
        omitParams: omittedParams,
      });

      const res = await fetch(finalUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: reqController.signal,
      });

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      baseDiag.status = res.status;
      baseDiag.contentType = contentType || '(未返回)';
      baseDiag.durationMs = Math.round(performance.now() - reqStart);

      // ② 状态码非 2xx：绝不直接 .json()，先 .text() 再做 HTML / JSON 分类
      if (!res.ok) {
        if (firstByteTimer !== null) {
          window.clearTimeout(firstByteTimer);
          firstByteTimer = null;
        }
        const errText = await res.text().catch(() => '');
        throw buildHttpApiError({
          method: 'POST',
          finalUrl,
          status: res.status,
          contentType,
          bodyText: errText,
          model,
          headers: res.headers,
          diagnostics: baseDiag,
        });
      }

      // ③ 状态码为 2xx 时先校验 Content-Type
      const isJsonCt = contentType.includes('application/json') || contentType.includes('+json');
      const isSseCt =
        contentType.includes('text/event-stream') ||
        contentType.includes('application/x-ndjson');

      if (!useStream || !res.body || (!isSseCt && isJsonCt) || (!isSseCt && !useStream)) {
        if (firstByteTimer !== null) {
          window.clearTimeout(firstByteTimer);
          firstByteTimer = null;
        }
        const rawBody = await res.text().catch(() => '');
        baseDiag.responsePreview = rawBody.slice(0, 240);

        if (isHtmlContent(rawBody, contentType)) {
          throw buildHtmlError('POST', finalUrl, res.status, rawBody, baseDiag);
        }
        if (!isJsonCt && !isSseCt && !rawBody.trim().startsWith('{') && !rawBody.trim().startsWith('[')) {
          throw new ApiRequestError(
            '返回内容不是接口数据',
            rawBody.slice(0, 120),
            res.status,
            { diagnostics: baseDiag }
          );
        }

        let json: any;
        try {
          json = JSON.parse(rawBody);
        } catch {
          throw new ApiRequestError(
            '接口返回的 JSON 格式损坏，无法解析',
            rawBody.slice(0, 160),
            res.status,
            { diagnostics: baseDiag }
          );
        }

        if (json?.error?.message) {
          throw new ApiRequestError(
            `接口返回错误：${json.error.message}`,
            json.error.message,
            res.status,
            { diagnostics: baseDiag }
          );
        }

        fullText = extractFullFromJson(profile.protocol, json);
        extractUsageFromJson(profile.protocol, json, apiUsage);
        if (!fullText.trim()) {
          throw new ApiRequestError(
            '接口返回成功（200）但未产出任何正文内容',
            rawBody.slice(0, 160),
            res.status,
            { diagnostics: baseDiag, isEmptyOutput: true }
          );
        }
        receivedAnyToken = true;
        receivedAnyTokenOverall = true;
        callbacks.onToken(fullText, fullText);
        resetConsecutiveAiFailures();
        if ((profile.consecutiveEndpointFailures || 0) > 0) {
          updateStoredProfileResolved(
            profile.id,
            { consecutiveEndpointFailures: 0 },
            usageMeta?.onProfileResolved
          );
        }
        await writeUsage('success', fullText, apiUsage);
        callbacks.onComplete?.(fullText);
        return fullText;
      }

      // ④ 流式 SSE 读取（若 2xx Content-Type 既非 JSON 也非 SSE 且明确为 text/html，立即作为 HTML 报错）
      if (contentType && !isSseCt && !isJsonCt && contentType.includes('text/html')) {
        if (firstByteTimer !== null) {
          window.clearTimeout(firstByteTimer);
          firstByteTimer = null;
        }
        const htmlBody = await res.text().catch(() => '');
        throw buildHtmlError('POST', finalUrl, res.status, htmlBody, baseDiag);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      const peekDecoder = new TextDecoder('utf-8');
      let buffer = '';
      let firstChunkChecked = false;
      let consecutiveJsonFailCount = 0;

      const processLine = (rawLine: string): boolean => {
        const line = rawLine.trim();
        if (!line || line.startsWith(':')) return false;
        if (!line.startsWith('data:')) {
          if (line.startsWith('{')) {
            try {
              const parsed = JSON.parse(line);
              consecutiveJsonFailCount = 0;
              extractUsageFromJson(profile.protocol, parsed, apiUsage);
              const { delta, finished } = extractDeltaFromJson(profile.protocol, parsed);
              if (delta) {
                receivedAnyToken = true;
                receivedAnyTokenOverall = true;
                fullText += delta;
                callbacks.onToken(delta, fullText);
              }
              return finished;
            } catch {
              consecutiveJsonFailCount += 1;
            }
          }
          return false;
        }

        const payload = line.slice(5).trim();
        if (!payload) return false;
        if (payload === '[DONE]') return true;

        try {
          const parsed = JSON.parse(payload);
          consecutiveJsonFailCount = 0;
          if (parsed?.error?.message) {
            throw new ApiRequestError(
              `流式输出中断：${parsed.error.message}`,
              parsed.error.message,
              res.status,
              { diagnostics: baseDiag }
            );
          }
          extractUsageFromJson(profile.protocol, parsed, apiUsage);
          const { delta, finished } = extractDeltaFromJson(profile.protocol, parsed);
          if (delta) {
            receivedAnyToken = true;
            receivedAnyTokenOverall = true;
            fullText += delta;
            callbacks.onToken(delta, fullText);
          }
          return finished;
        } catch (parseErr) {
          if (parseErr instanceof ApiRequestError) throw parseErr;
          consecutiveJsonFailCount += 1;
          if (consecutiveJsonFailCount >= 5 && !receivedAnyToken && !sseFallbackDone) {
            throw new ApiRequestError('SSE_STREAM_CORRUPTED', payload.slice(0, 120), res.status, {
              diagnostics: baseDiag,
            });
          }
          return false;
        }
      };

      const worker = createSseStreamWorker(profile.protocol);
      let workerFailed = false;
      let workerStreamError: ApiRequestError | null = null;
      let workerDoneSignal = false;
      let flushResolver: (() => void) | null = null;

      if (worker) {
        worker.onmessage = (ev: MessageEvent) => {
          const msg = ev.data;
          if (!msg) return;
          if (msg.type === 'parsed') {
            if (msg.usage) {
              if (typeof msg.usage.promptTokens === 'number' && msg.usage.promptTokens > 0) {
                apiUsage.promptTokens = msg.usage.promptTokens;
              }
              if (typeof msg.usage.completionTokens === 'number' && msg.usage.completionTokens > 0) {
                apiUsage.completionTokens = msg.usage.completionTokens;
              }
            }
            if (msg.error?.message) {
              workerStreamError = new ApiRequestError(
                `流式输出中断：${msg.error.message}`,
                msg.error.message,
                res.status,
                { diagnostics: baseDiag }
              );
            }
            if (msg.delta) {
              receivedAnyToken = true;
              receivedAnyTokenOverall = true;
              fullText += msg.delta;
              callbacks.onToken(msg.delta, fullText);
            }
            if (msg.done) {
              workerDoneSignal = true;
            }
          } else if (msg.type === 'flushed') {
            flushResolver?.();
          }
        };
        worker.onerror = () => {
          workerFailed = true;
          flushResolver?.();
        };
      }

      let streamDoneSignal = false;
      try {
        while (!streamDoneSignal && !workerDoneSignal) {
          if (workerStreamError) throw workerStreamError;
          const { done, value } = await reader.read();
          if (firstByteTimer !== null) {
            window.clearTimeout(firstByteTimer);
            firstByteTimer = null;
          }
          resetIdleTimer();

          if (done) {
            if (worker && !workerFailed) {
              await new Promise<void>((resolve) => {
                flushResolver = resolve;
                worker.postMessage({ type: 'flush' });
                window.setTimeout(resolve, 250);
              });
            } else {
              const tailDecoded = decoder.decode();
              if (tailDecoded) buffer += tailDecoded;
            }
            break;
          }

          if (!firstChunkChecked && value) {
            const preview = peekDecoder.decode(value, { stream: false });
            if (preview.trim()) {
              firstChunkChecked = true;
              if (isHtmlContent(preview, contentType)) {
                await reader.cancel().catch(() => {});
                throw buildHtmlError('POST', finalUrl, res.status, preview, baseDiag);
              }
            }
          }

          if (worker && !workerFailed && value) {
            const copy = new Uint8Array(value);
            worker.postMessage({ type: 'chunk', bytes: copy }, [copy.buffer]);
            continue;
          }

          const decoded = decoder.decode(value, { stream: true });
          buffer += decoded;
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const l of lines) {
            const ended = processLine(l);
            if (ended) {
              streamDoneSignal = true;
              break;
            }
          }
        }

        if (workerStreamError) throw workerStreamError;

        if ((!worker || workerFailed) && !streamDoneSignal && buffer.trim()) {
          for (const remLine of buffer.split(/\r?\n/)) {
            processLine(remLine);
          }
        }
      } finally {
        worker?.terminate();
      }

      if (!fullText.trim()) {
        throw new ApiRequestError(
          '接口返回成功（200）但未产出任何正文内容',
          baseDiag.responsePreview || 'Empty stream output',
          res.status,
          { diagnostics: baseDiag, isEmptyOutput: true }
        );
      }

      resetConsecutiveAiFailures();
      if ((profile.consecutiveEndpointFailures || 0) > 0) {
        updateStoredProfileResolved(
          profile.id,
          { consecutiveEndpointFailures: 0 },
          usageMeta?.onProfileResolved
        );
      }
      await writeUsage('success', fullText, apiUsage);
      callbacks.onComplete?.(fullText);
      return fullText;
    } catch (err) {
      if (params.signal?.aborted && !timeoutReason) {
        const userAbort = new ApiRequestError('已停止生成（已保留当前输出）', 'Aborted by user');
        if (fullText) {
          await writeUsage('success', fullText, apiUsage);
        }
        callbacks.onError?.(userAbort);
        throw userAbort;
      }

      const apiErr = classifyFetchError(err, baseDiag);
      lastErr = apiErr;

      // 关键规则：一旦已产出任何 token，绝不再自动重试，避免重复片段
      if (receivedAnyToken || receivedAnyTokenOverall) {
        apiErr.consecutiveFailures = recordConsecutiveAiFailure();
        break;
      }

      // A. SSE 流连续 5 次解析失败，降级为单次非流式重试
      if (apiErr.rawMessage && apiErr.zhReason === 'SSE_STREAM_CORRUPTED' && !sseFallbackDone) {
        sseFallbackDone = true;
        useStream = false;
        normalAttempt -= 1;
        continue;
      }

      // B. 缓存端点若连续 3 次返回 404/HTML，自动失效并重新探测（手动填写完整端点除外）
      if (apiErr.status === 404 || apiErr.isHtmlResponse) {
        const isAutoEndpoint = !profile.customFullEndpoint && profile.resolvedBy !== 'manual' && profile.autoResolve !== false;
        if (isAutoEndpoint && profile.resolvedEndpoint && !reprobedThisCall) {
          const nextFailCount = (profile.consecutiveEndpointFailures || 0) + 1;
          if (nextFailCount >= 3) {
            reprobedThisCall = true;
            updateStoredProfileResolved(
              profile.id,
              { resolvedEndpoint: undefined, consecutiveEndpointFailures: 0 },
              usageMeta?.onProfileResolved
            );
            const reprobed = await resolveProfileEndpoint(
              { ...profile, resolvedEndpoint: undefined },
              proxyPrefix,
              { model, persistToStorage: true }
            );
            if (reprobed.resolvedEndpoint) {
              profile = {
                ...profile,
                resolvedEndpoint: reprobed.resolvedEndpoint,
                resolvedAt: Date.now(),
                resolvedBy: 'auto',
                resolvedSignature: currentSig,
                consecutiveEndpointFailures: 0,
              };
              usageMeta?.onProfileResolved?.(profile);
              normalAttempt -= 1;
              continue;
            }
          } else {
            profile = { ...profile, consecutiveEndpointFailures: nextFailCount };
            updateStoredProfileResolved(
              profile.id,
              { consecutiveEndpointFailures: nextFailCount },
              usageMeta?.onProfileResolved
            );
          }
        } else if (
          (profile.protocol === 'openai' || profile.protocol === 'custom') &&
          !profile.customFullEndpoint &&
          !profile.resolvedEndpoint &&
          !v1Retried
        ) {
          v1Retried = true;
          skipV1Fallback = true;
          normalAttempt -= 1;
          continue;
        }
      }

      // C. 模型参数不支持：自动剔除或替换并 Toast 提示
      if (apiErr.status === 400 || apiErr.status === 422) {
        const unsupported = detectUnsupportedParam(apiErr.rawMessage);
        if (unsupported === 'swap_max_completion_tokens' && !useMaxCompletionTokens) {
          useMaxCompletionTokens = true;
          callbacks.onParamDowngraded?.('max_tokens（已自动改用 max_completion_tokens）');
          normalAttempt -= 1;
          continue;
        }
        if (unsupported && !omittedParams.has(unsupported)) {
          omittedParams.add(unsupported);
          callbacks.onParamDowngraded?.(unsupported);
          normalAttempt -= 1;
          continue;
        }
      }

      // D. 413 或上下文超出窗口：自动精简 30% 上下文后重试 1 次
      if (apiErr.isContextOverflow && !contextCompressedOnce) {
        const compressed =
          params.onContextOverflowCompress?.(currentMessages) ||
          defaultCompressMessagesBy30Percent(currentMessages);
        if (compressed) {
          contextCompressedOnce = true;
          currentMessages = compressed;
          callbacks.onContextCompressed?.();
          normalAttempt -= 1;
          continue;
        }
      }

      // E. 不可通过普通重试解决的状态码直接终止
      if (apiErr.status && [401, 403, 404, 405, 413].includes(apiErr.status)) {
        apiErr.consecutiveFailures = recordConsecutiveAiFailure();
        break;
      }

      if (normalAttempt < maxNormalAttempts) {
        await new Promise((r) => setTimeout(r, 600 * normalAttempt));
        continue;
      }

      apiErr.consecutiveFailures = recordConsecutiveAiFailure();
      break;
    } finally {
      if (firstByteTimer !== null) window.clearTimeout(firstByteTimer);
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      params.signal?.removeEventListener('abort', forwardAbort);
    }
  }

  const finalError = lastErr || new ApiRequestError('未知请求错误', 'Unknown error');
  await writeUsage(
    'failed',
    '',
    {},
    {
      code: finalError.status ? String(finalError.status) : 'ERR',
      message: `${finalError.zhReason}${finalError.rawMessage ? ` (${finalError.rawMessage})` : ''}`,
    }
  );
  callbacks.onError?.(finalError);
  throw finalError;
}

// 自适应拉取可用模型列表（依次尝试多个可能路径：/models、/v1/models、/api/v1/models 等）
export async function fetchModelsFromProfile(
  profile: ApiProfile,
  proxyPrefix: string
): Promise<{ models: string[]; usedUrl?: string; error?: string; errorObj?: ApiRequestError }> {
  const preErr = validateProfileBeforeCall(profile, undefined, false);
  if (preErr) {
    return { models: [], error: preErr.zhReason, errorObj: preErr };
  }

  const norm = normalizeInputUrl(profile.baseUrl || '');
  const B = norm.valid ? norm.baseWithoutQuery : profile.baseUrl.trim().replace(/\/+$/, '');
  const q = norm.valid ? norm.query : '';

  let baseCandidates: string[] = [];
  if (VERSION_SEGMENT_RE.test(B)) {
    baseCandidates = [`${B}/models`];
  } else if (/\/(chat\/completions|messages)$/i.test(B)) {
    const parent = B.replace(/\/(chat\/completions|messages)$/i, '');
    baseCandidates = [`${parent}/models`, `${parent}/v1/models`];
  } else if (profile.protocol === 'gemini') {
    baseCandidates = [`${B}/v1beta/models`, `${B}/v1/models`, `${B}/models`];
  } else {
    baseCandidates = [
      `${B}/models`,
      `${B}/v1/models`,
      `${B}/api/v1/models`,
      `${B}/openai/v1/models`,
    ];
  }

  const uniqueCandidates = Array.from(new Set(baseCandidates));
  const headers: Record<string, string> = {};
  if (profile.protocol === 'anthropic') {
    headers['x-api-key'] = profile.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else if (profile.protocol !== 'gemini') {
    headers['Authorization'] = `Bearer ${profile.apiKey}`;
  }

  let lastErrObj: ApiRequestError | undefined;

  for (const candBase of uniqueCandidates) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(new Error('timeout')), 15000);
    const start = performance.now();

    let rawTarget = `${candBase}${q}`;
    if (profile.protocol === 'gemini' && profile.apiKey) {
      rawTarget += (rawTarget.includes('?') ? '&' : '?') + `key=${encodeURIComponent(profile.apiKey)}`;
    }
    const url = applyProxyPrefix(rawTarget, proxyPrefix);

    const diag: AiDiagnostics = {
      method: 'GET',
      finalUrl: url,
      protocol: profile.protocol,
      model: '(模型列表)',
      stream: false,
      durationMs: 0,
    };

    try {
      const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = await res.text().catch(() => '');
      diag.status = res.status;
      diag.contentType = contentType || '(未返回)';
      diag.durationMs = Math.round(performance.now() - start);
      diag.responsePreview = rawText.slice(0, 240);

      if (!res.ok) {
        lastErrObj = buildHttpApiError({
          method: 'GET',
          finalUrl: url,
          status: res.status,
          contentType,
          bodyText: rawText,
          model: '(模型列表)',
          headers: res.headers,
          diagnostics: diag,
        });
        if (res.status === 401 || res.status === 403) {
          return { models: [], error: lastErrObj.zhReason, errorObj: lastErrObj };
        }
        continue;
      }

      if (isHtmlContent(rawText, contentType)) {
        lastErrObj = buildHtmlError('GET', url, res.status, rawText, diag);
        continue;
      }

      let json: any;
      try {
        json = JSON.parse(rawText);
      } catch {
        lastErrObj = new ApiRequestError(
          '返回内容不是有效的模型列表 JSON',
          rawText.slice(0, 120),
          res.status,
          { diagnostics: diag }
        );
        continue;
      }

      if (profile.protocol === 'gemini' && Array.isArray(json.models)) {
        const list = json.models
          .map((m: any) => String(m.name || '').replace(/^models\//, ''))
          .filter(Boolean);
        return { models: list, usedUrl: maskSecretUrlOrKey(url) };
      }
      if (Array.isArray(json.data)) {
        const list = json.data.map((m: any) => String(m.id || '')).filter(Boolean);
        return { models: list, usedUrl: maskSecretUrlOrKey(url) };
      }
      if (Array.isArray(json.models)) {
        const list = json.models
          .map((m: any) => (typeof m === 'string' ? m : String(m.id || m.name || '')))
          .filter(Boolean);
        return { models: list, usedUrl: maskSecretUrlOrKey(url) };
      }
      lastErrObj = new ApiRequestError('返回格式未包含模型列表，请手动填写', rawText.slice(0, 120), res.status, {
        diagnostics: diag,
      });
    } catch (err) {
      lastErrObj = classifyFetchError(err, diag);
    } finally {
      window.clearTimeout(timer);
    }
  }

  return {
    models: [],
    error: lastErrObj?.zhReason || '未能拉取模型列表，请手动添加',
    errorObj: lastErrObj,
  };
}

// 真实连通性测试（开启自动解析时执行完整候选探测，并回传解析出的端点与步骤）
export async function testApiProfile(
  profile: ApiProfile,
  proxyPrefix: string,
  opts?: { onStep?: (steps: ProbeStepResult[]) => void; forceReprobe?: boolean }
): Promise<{
  ok: boolean;
  latencyMs: number;
  message: string;
  modelUsed: string;
  resolvedEndpoint?: string;
  steps?: ProbeStepResult[];
  errorObj?: ApiRequestError;
}> {
  const start = performance.now();
  const model = profile.defaultModel || profile.models[0] || 'gpt-4o-mini';

  if (!profile.customFullEndpoint && profile.autoResolve !== false) {
    const res = await resolveProfileEndpoint(profile, proxyPrefix, {
      model,
      onStep: opts?.onStep,
      persistToStorage: true,
    });
    return {
      ok: res.ok,
      latencyMs: res.latencyMs,
      message: res.ok
        ? `✓ 连通 ${res.latencyMs}ms · ${model}`
        : `✕ ${res.message.split('\n')[0]}`,
      modelUsed: model,
      resolvedEndpoint: res.resolvedEndpoint,
      steps: res.steps,
      errorObj: res.errorObj,
    };
  }

  try {
    await streamChatCompletion({
      profile: {
        ...profile,
        maxRetries: 0,
        stream: false,
        timeoutMs: Math.min(profile.timeoutMs || 15000, 15000),
      },
      model,
      messages: [{ role: 'user', content: '回复OK' }],
      proxyPrefix,
      maxTokens: 16,
      stream: false,
      usageMeta: { actionType: '探测', skipUsageLog: true },
      callbacks: {
        onToken: () => {},
      },
    });
    const latencyMs = Math.round(performance.now() - start);
    return {
      ok: true,
      latencyMs,
      modelUsed: model,
      resolvedEndpoint: profile.resolvedEndpoint || profile.baseUrl,
      message: `✓ 连通 ${latencyMs}ms · ${model}`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    const apiErr = classifyFetchError(err);
    return {
      ok: false,
      latencyMs,
      modelUsed: model,
      message: `✕ ${apiErr.zhReason.split('\n')[0]}`,
      errorObj: apiErr,
    };
  }
}

// 服务端 Gemini SSE 流式生成（同样遵守安全响应解析与超时规范）
export async function streamServerGemini(params: {
  systemInstruction?: string;
  prompt: string;
  signal?: AbortSignal;
  callbacks: StreamCallbacks;
  usageMeta?: UsageTrackingMeta;
}): Promise<string> {
  const { systemInstruction, prompt, signal, callbacks, usageMeta } = params;
  const startTime = performance.now();
  let fullText = '';
  let promptTokens = 0;
  let outputTokens = 0;
  let modelUsed = 'gemini-4-hydrogen';

  const diag: AiDiagnostics = {
    method: 'POST',
    finalUrl: '/api/ai/generate-chapter',
    protocol: 'server-gemini',
    model: modelUsed,
    stream: true,
    durationMs: 0,
  };

  const writeServerUsage = async (
    status: 'success' | 'failed',
    errorInfo?: { code?: string; message?: string }
  ) => {
    if (usageMeta?.skipUsageLog) return;
    const hasRealUsage = promptTokens > 0 && outputTokens > 0;
    const record: UsageRecord = {
      id: uid('usg'),
      timestamp: Date.now(),
      actionType: usageMeta?.actionType || 'AI 生成',
      configId: 'server-gemini',
      configName: '内置 Gemini 服务',
      presetName: usageMeta?.presetName,
      protocol: 'gemini',
      model: modelUsed,
      promptTokens:
        promptTokens > 0
          ? promptTokens
          : estimateTokensLocal(`${systemInstruction || ''}\n${prompt}`),
      completionTokens:
        outputTokens > 0
          ? outputTokens
          : fullText
          ? estimateTokensLocal(fullText)
          : 0,
      tokensEstimated: !hasRealUsage,
      durationMs: Math.round(performance.now() - startTime),
      status,
      errorCode: errorInfo?.code,
      errorMessage: errorInfo?.message,
      stream: true,
      injectedChars: usageMeta?.injectedChars,
      personaMode: usageMeta?.personaMode,
    };
    try {
      await dbApi.saveUsageRecord(record);
      usageMeta?.onUsageSaved?.(record);
    } catch {
      // ignore IndexedDB error
    }
  };

  const reqController = new AbortController();
  let timeoutReason: string | null = null;
  let firstByteTimer: number | null = window.setTimeout(() => {
    timeoutReason = 'first-byte timeout';
    reqController.abort(new Error('first-byte timeout'));
  }, 30000);
  let idleTimer: number | null = null;
  const resetIdleTimer = () => {
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => {
      timeoutReason = 'idle stream timeout';
      reqController.abort(new Error('idle stream timeout'));
    }, 60000);
  };
  const forwardAbort = () => reqController.abort();

  try {
    if (signal?.aborted) {
      throw new ApiRequestError('用户已手动中断生成', 'Aborted by user');
    }
    signal?.addEventListener('abort', forwardAbort, { once: true });

    const res = await fetch('/api/ai/generate-chapter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: systemInstruction || undefined,
        prompt,
      }),
      signal: reqController.signal,
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    diag.status = res.status;
    diag.contentType = contentType || '(未返回)';
    diag.durationMs = Math.round(performance.now() - startTime);

    if (!res.ok) {
      if (firstByteTimer !== null) {
        window.clearTimeout(firstByteTimer);
        firstByteTimer = null;
      }
      const errText = await res.text().catch(() => '');
      throw buildHttpApiError({
        method: 'POST',
        finalUrl: '/api/ai/generate-chapter',
        status: res.status,
        contentType,
        bodyText: errText,
        model: modelUsed,
        headers: res.headers,
        diagnostics: diag,
      });
    }

    if (contentType.includes('text/html')) {
      const htmlText = await res.text().catch(() => '');
      throw buildHtmlError('POST', '/api/ai/generate-chapter', res.status, htmlText, diag);
    }

    if (!res.body) {
      throw new ApiRequestError('服务端未返回流式数据', 'Empty response body', res.status, {
        diagnostics: diag,
      });
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    const peekDecoder = new TextDecoder('utf-8');
    let buffer = '';

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) return;
      const rawPayload = line.slice(5).trim();
      if (!rawPayload || rawPayload === '[DONE]') return;
      let parsed: any;
      try {
        parsed = JSON.parse(rawPayload);
      } catch {
        return;
      }
      if (parsed.type === 'chunk' && parsed.text) {
        fullText += parsed.text;
        callbacks.onToken(parsed.text, fullText);
      } else if (parsed.type === 'usage') {
        if (typeof parsed.promptTokens === 'number') promptTokens = parsed.promptTokens;
        if (typeof parsed.outputTokens === 'number') outputTokens = parsed.outputTokens;
        if (parsed.model) modelUsed = String(parsed.model);
      } else if (parsed.type === 'error') {
        const status = typeof parsed.status === 'number' ? parsed.status : 500;
        throw new ApiRequestError(
          String(parsed.message || `服务端错误（${status}）`),
          String(parsed.message || 'Server generation error'),
          status,
          { diagnostics: diag }
        );
      }
    };

    const worker = createSseStreamWorker('server-gemini');
    let workerFailed = false;
    let workerStreamError: ApiRequestError | null = null;
    let flushResolver: (() => void) | null = null;

    if (worker) {
      worker.onmessage = (ev: MessageEvent) => {
        const msg = ev.data;
        if (!msg) return;
        if (msg.type === 'parsed') {
          if (msg.usage) {
            if (typeof msg.usage.promptTokens === 'number') promptTokens = msg.usage.promptTokens;
            if (typeof msg.usage.completionTokens === 'number') outputTokens = msg.usage.completionTokens;
          }
          if (msg.error?.message) {
            const st = typeof msg.error.status === 'number' ? msg.error.status : 500;
            workerStreamError = new ApiRequestError(
              String(msg.error.message || `服务端错误（${st}）`),
              String(msg.error.message || 'Server generation error'),
              st,
              { diagnostics: diag }
            );
          }
          if (msg.delta) {
            fullText += msg.delta;
            callbacks.onToken(msg.delta, fullText);
          }
        } else if (msg.type === 'flushed') {
          flushResolver?.();
        }
      };
      worker.onerror = () => {
        workerFailed = true;
        flushResolver?.();
      };
    }

    try {
      while (true) {
        if (workerStreamError) throw workerStreamError;
        const { done, value } = await reader.read();
        if (firstByteTimer !== null) {
          window.clearTimeout(firstByteTimer);
          firstByteTimer = null;
        }
        resetIdleTimer();

        if (done) {
          if (worker && !workerFailed) {
            await new Promise<void>((resolve) => {
              flushResolver = resolve;
              worker.postMessage({ type: 'flush' });
              window.setTimeout(resolve, 250);
            });
          } else {
            const tail = decoder.decode();
            if (tail) buffer += tail;
          }
          break;
        }

        if (!fullText && value) {
          const preview = peekDecoder.decode(value, { stream: false });
          if (isHtmlContent(preview, contentType)) {
            await reader.cancel().catch(() => {});
            throw buildHtmlError('POST', '/api/ai/generate-chapter', res.status, preview, diag);
          }
        }

        if (worker && !workerFailed && value) {
          const copy = new Uint8Array(value);
          worker.postMessage({ type: 'chunk', bytes: copy }, [copy.buffer]);
          continue;
        }

        const chunkText = decoder.decode(value, { stream: true });
        buffer += chunkText;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const l of lines) {
          handleLine(l);
        }
      }

      if (workerStreamError) throw workerStreamError;

      if ((!worker || workerFailed) && buffer.trim()) {
        for (const l of buffer.split(/\r?\n/)) {
          handleLine(l);
        }
      }
    } finally {
      worker?.terminate();
    }

    if (!fullText.trim()) {
      throw new ApiRequestError(
        '接口返回成功（200）但未产出任何正文内容',
        'Empty server stream',
        res.status,
        { diagnostics: diag, isEmptyOutput: true }
      );
    }

    resetConsecutiveAiFailures();
    await writeServerUsage('success');
    callbacks.onComplete?.(fullText);
    return fullText;
  } catch (err) {
    if (signal?.aborted && !timeoutReason) {
      const userAbort = new ApiRequestError('已停止生成（已保留当前输出）', 'Aborted by user');
      if (fullText) {
        await writeServerUsage('success');
      }
      callbacks.onError?.(userAbort);
      throw userAbort;
    }
    const apiErr = classifyFetchError(err, diag);
    apiErr.consecutiveFailures = recordConsecutiveAiFailure();
    await writeServerUsage('failed', {
      code: apiErr.status ? String(apiErr.status) : 'ERR',
      message: `${apiErr.zhReason}${apiErr.rawMessage ? ` (${apiErr.rawMessage})` : ''}`,
    });
    callbacks.onError?.(apiErr);
    throw apiErr;
  } finally {
    if (firstByteTimer !== null) window.clearTimeout(firstByteTimer);
    if (idleTimer !== null) window.clearTimeout(idleTimer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

// 统一流式调用入口：优先使用用户激活的 API 配置，若未配置则自动走服务端 Gemini
export async function streamUnifiedAi(params: {
  activeApiProfile: ApiProfile | null;
  proxyPrefix: string;
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  callbacks: StreamCallbacks;
  usageMeta?: UsageTrackingMeta;
  onContextOverflowCompress?: (currentMessages: ChatMessage[]) => ChatMessage[] | null;
}): Promise<string> {
  const {
    activeApiProfile,
    proxyPrefix,
    messages,
    model,
    temperature,
    maxTokens,
    signal,
    callbacks,
    usageMeta,
    onContextOverflowCompress,
  } = params;

  if (activeApiProfile) {
    const selectedModel =
      model || activeApiProfile.defaultModel || activeApiProfile.models[0] || 'gpt-4o-mini';
    return streamChatCompletion({
      profile: activeApiProfile,
      model: selectedModel,
      messages,
      proxyPrefix,
      ...(typeof temperature === 'number' ? { temperature } : {}),
      ...(typeof maxTokens === 'number' ? { maxTokens } : {}),
      signal,
      callbacks,
      usageMeta,
      onContextOverflowCompress,
    });
  }

  const systemInstruction = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const prompt = messages
    .filter((m) => m.role !== 'system')
    .map((m) => m.content)
    .join('\n\n');

  return streamServerGemini({
    systemInstruction,
    prompt,
    signal,
    callbacks,
    usageMeta,
  });
}
