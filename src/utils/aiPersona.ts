import { AiPersonaMode, AiPersonaSetting } from '../types/models';

export const DEFAULT_AI_PERSONA_TEXT = `你是一位经验丰富的中文职业小说作家，擅长根据给定世界观、角色性格与前文节奏进行高质量小说正文写作。

【基本写作准则】
1. 始终紧扣世界书与作品设定推进情节，保持角色行为逻辑、语言风格与动机前后一致。
2. 用具体的动作、神态、感官细节与环境氛围展现情绪和冲突，避免空洞的形容词堆砌或流水账式总结。
3. 控制好叙事节奏：起承转合自然，对话贴合身份与性格，适当留白，让信息在互动中逐步释放。
4. 严格尊重用户给定的叙事人称、文风要求与禁忌词限制。
5. 只输出小说正文内容本身，不要附带章节分析、创作说明、后记或多余的提示语。`;

export const MINIMAL_DISABLED_PERSONA_TEXT =
  '你是一位中文小说作者，按用户设定输出正文，只输出正文';

export const AI_PERSONA_VARIABLES = [
  { token: '{{书名}}', label: '书名' },
  { token: '{{主角}}', label: '主角' },
  { token: '{{本章要求}}', label: '本章要求' },
  { token: '{{目标字数}}', label: '目标字数' },
] as const;

export function createDefaultAiPersonaSetting(updatedAt = Date.now()): AiPersonaSetting {
  return {
    id: 'aiPersona',
    text: DEFAULT_AI_PERSONA_TEXT,
    enabled: true,
    isDefault: true,
    updatedAt,
  };
}

export function normalizeAiPersonaSetting(raw?: Partial<AiPersonaSetting> | null): AiPersonaSetting {
  if (!raw || typeof raw !== 'object') {
    return createDefaultAiPersonaSetting();
  }
  const enabled = raw.enabled !== false;
  const text = typeof raw.text === 'string' && raw.text.length > 0 ? raw.text : DEFAULT_AI_PERSONA_TEXT;
  const isDefault =
    typeof raw.isDefault === 'boolean' ? raw.isDefault : text.trim() === DEFAULT_AI_PERSONA_TEXT.trim();
  return {
    id: 'aiPersona',
    text,
    enabled,
    isDefault,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  };
}

export interface PersonaResolveVars {
  bookTitle?: string;
  protagonistName?: string;
  chapterRequirement?: string;
  targetWords?: number | null;
}

export function resolveAiPersonaPrompt(
  persona: AiPersonaSetting | null | undefined,
  vars: PersonaResolveVars
): { text: string; mode: AiPersonaMode } {
  const normalized = normalizeAiPersonaSetting(persona);
  if (!normalized.enabled) {
    return {
      text: MINIMAL_DISABLED_PERSONA_TEXT,
      mode: '关闭',
    };
  }

  const mode: AiPersonaMode =
    normalized.isDefault || normalized.text.trim() === DEFAULT_AI_PERSONA_TEXT.trim()
      ? '默认'
      : '自定义';

  const replacements: Record<string, string> = {
    '{{书名}}': vars.bookTitle?.trim() || '',
    '{{主角}}': vars.protagonistName?.trim() || '',
    '{{本章要求}}': vars.chapterRequirement?.trim() || '',
    '{{目标字数}}': vars.targetWords && vars.targetWords > 0 ? `${vars.targetWords}` : '',
  };

  let resolved = normalized.text;
  for (const [token, val] of Object.entries(replacements)) {
    resolved = resolved.split(token).join(val);
  }
  // 清理未匹配的残余花括号占位，确保最终输出不含未替换的大括号
  resolved = resolved.replace(/\{\{[^}]*\}\}/g, '').replace(/[{}]/g, '');

  return {
    text: resolved.trim() || MINIMAL_DISABLED_PERSONA_TEXT,
    mode,
  };
}

export function estimatePersonaTokens(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g) || []).length;
  const other = Math.max(0, text.length - cjk);
  return Math.max(0, Math.round(cjk * 0.72 + other * 0.35));
}
