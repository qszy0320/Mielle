import type { BookCodex, Character } from '../types/mielle';

const MODEL_MAX_WINDOW_CHARS = 48000;

export interface CodexAssemblyResult {
  assembledText: string;
  totalChars: number;
  wasTruncated: boolean;
  droppedCustomCount: number;
  compressedCharacters: boolean;
  truncatedOutline: boolean;
}

/**
 * Assemble codex + characters respecting contextBudget (null = unlimited until model window).
 * Truncation priority when overflowing:
 *  Never truncate: 世界观核心 (worldviewCore) & 本章出场角色 (currentCharacters)
 *  1) Drop lowest-priority items in 自定义设定 (customEntries)
 *  2) Compress 人物卡 (characters) descriptions
 *  3) Truncate far-future sections of 分卷大纲 (volumeOutline)
 */
export function assembleCodexPrompt(
  codex: BookCodex,
  allBookCharacters: Character[],
  activeChapterCharacterIds: string[]
): CodexAssemblyResult {
  const limit =
    codex.contextBudget !== null && codex.contextBudget > 0
      ? Math.min(codex.contextBudget, MODEL_MAX_WINDOW_CHARS)
      : MODEL_MAX_WINDOW_CHARS;

  const activeSet = new Set(activeChapterCharacterIds);
  const currentCharacters = allBookCharacters.filter((c) => activeSet.has(c.id));
  const otherCharacters = allBookCharacters.filter((c) => !activeSet.has(c.id));

  let worldview = codex.worldviewCore.trim();
  let outline = codex.volumeOutline.trim();
  let customEntries = [...codex.customEntries].sort((a, b) => b.priority - a.priority);
  let compressOthers = false;
  let droppedCustomCount = 0;
  let truncatedOutline = false;

  const renderSection = () => {
    const parts: string[] = [];
    if (worldview) {
      parts.push(`【世界观核心】\n${worldview}`);
    }
    if (currentCharacters.length > 0) {
      parts.push(
        `【本章出场角色】\n${currentCharacters
          .map((c) => `- ${c.name}（${c.role || '角色'}）：${c.description}${c.traits ? `｜特征：${c.traits}` : ''}`)
          .join('\n')}`
      );
    }
    if (otherCharacters.length > 0) {
      parts.push(
        `【其他人物卡】\n${otherCharacters
          .map((c) =>
            compressOthers
              ? `- ${c.name}（${c.role || '配角'}）：${c.description.slice(0, 48)}${c.description.length > 48 ? '…' : ''}`
              : `- ${c.name}（${c.role || '配角'}）：${c.description}${c.traits ? `｜特征：${c.traits}` : ''}`
          )
          .join('\n')}`
      );
    }
    if (outline) {
      parts.push(`【分卷大纲】\n${outline}`);
    }
    if (customEntries.length > 0) {
      parts.push(
        `【自定义设定】\n${customEntries
          .map((e) => `- ${e.title || '设定'}：${e.content}`)
          .join('\n')}`
      );
    }
    return parts.join('\n\n');
  };

  let text = renderSection();

  // Step 1: Drop lowest-priority custom entries
  while (text.length > limit && customEntries.length > 0) {
    customEntries.pop();
    droppedCustomCount += 1;
    text = renderSection();
  }

  // Step 2: Compress non-current character descriptions
  if (text.length > limit && otherCharacters.length > 0) {
    compressOthers = true;
    text = renderSection();
  }

  // Step 3: Truncate far-future part of volumeOutline (tail)
  if (text.length > limit && outline.length > 120) {
    const excess = text.length - limit;
    const keepLength = Math.max(80, outline.length - excess - 20);
    outline = `${outline.slice(0, keepLength).trimEnd()}\n…（远期分卷大纲已按预算精简）`;
    truncatedOutline = true;
    text = renderSection();
  }

  return {
    assembledText: text,
    totalChars: text.length,
    wasTruncated: droppedCustomCount > 0 || compressOthers || truncatedOutline,
    droppedCustomCount,
    compressedCharacters: compressOthers,
    truncatedOutline,
  };
}
