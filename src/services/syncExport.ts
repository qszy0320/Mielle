import { Book, Chapter, CharacterCard, FullBackupPayload, Volume } from '../types/models';
import { formatChapterDisplayTitle } from '../utils/chapter';

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// 替换正文中的 {{角色:角色名}} 占位符为真实角色名
export function resolveCharacterPlaceholders(text: string, characters: CharacterCard[]): string {
  if (!text) return '';
  return text.replace(/\{\{角色:([^}]+)\}\}/g, (_full, rawName: string) => {
    const key = rawName.trim();
    const matched = characters.find(
      (c) => c.roleName === key || c.realName === key || c.aliases.includes(key)
    );
    return matched ? matched.roleName : key;
  });
}

export function formatBackupFilename(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `mielle-backup-${y}${m}${d}-${hh}${mm}.json`;
}

export function exportChapterTxt(book: Book, chapter: Chapter, characters: CharacterCard[] = []): void {
  const displayTitle = formatChapterDisplayTitle(chapter.order, chapter.title);
  const resolved = resolveCharacterPlaceholders(chapter.content, characters);
  const body = `${book.title}\n${displayTitle}\n\n${resolved}`;
  downloadTextFile(`mielle-${book.title}-${displayTitle}.txt`, body);
}

export function exportBookTxt(
  book: Book,
  chapters: Chapter[],
  volumes: Volume[],
  characters: CharacterCard[] = []
): void {
  const sortedVols = [...volumes].sort((a, b) => a.order - b.order);
  const sortedChaps = [...chapters].sort((a, b) => a.order - b.order);
  const lines: string[] = [
    book.title,
    `作者：${book.author || '佚名'}`,
    book.description ? `\n简介：\n${book.description}` : '',
    '\n====================================\n',
  ];

  if (sortedVols.length > 0) {
    for (const vol of sortedVols) {
      lines.push(`\n【${vol.title}】\n`);
      const volChaps = sortedChaps.filter((c) => c.volumeId === vol.id);
      for (const ch of volChaps) {
        const displayTitle = formatChapterDisplayTitle(ch.order, ch.title);
        lines.push(`\n${displayTitle}\n\n${resolveCharacterPlaceholders(ch.content, characters)}\n`);
      }
    }
    const ungrouped = sortedChaps.filter((c) => !c.volumeId);
    for (const ch of ungrouped) {
      const displayTitle = formatChapterDisplayTitle(ch.order, ch.title);
      lines.push(`\n${displayTitle}\n\n${resolveCharacterPlaceholders(ch.content, characters)}\n`);
    }
  } else {
    for (const ch of sortedChaps) {
      const displayTitle = formatChapterDisplayTitle(ch.order, ch.title);
      lines.push(`\n${displayTitle}\n\n${resolveCharacterPlaceholders(ch.content, characters)}\n`);
    }
  }

  downloadTextFile(`mielle-${book.title}.txt`, lines.join('\n'));
}

export function exportBookMarkdown(
  book: Book,
  chapters: Chapter[],
  volumes: Volume[],
  characters: CharacterCard[] = []
): void {
  const sortedVols = [...volumes].sort((a, b) => a.order - b.order);
  const sortedChaps = [...chapters].sort((a, b) => a.order - b.order);
  const lines: string[] = [
    `# ${book.title}`,
    '',
    `- 作者：${book.author || '佚名'}`,
    book.tags.length ? `- 标签：${book.tags.join(' / ')}` : '',
    book.description ? `\n> ${book.description.replace(/\n/g, '\n> ')}\n` : '',
  ];

  if (sortedVols.length > 0) {
    for (const vol of sortedVols) {
      lines.push(`\n## ${vol.title}\n`);
      for (const ch of sortedChaps.filter((c) => c.volumeId === vol.id)) {
        const displayTitle = formatChapterDisplayTitle(ch.order, ch.title);
        lines.push(`### ${displayTitle}\n\n${resolveCharacterPlaceholders(ch.content, characters)}\n`);
      }
    }
    for (const ch of sortedChaps.filter((c) => !c.volumeId)) {
      const displayTitle = formatChapterDisplayTitle(ch.order, ch.title);
      lines.push(`## ${displayTitle}\n\n${resolveCharacterPlaceholders(ch.content, characters)}\n`);
    }
  } else {
    for (const ch of sortedChaps) {
      const displayTitle = formatChapterDisplayTitle(ch.order, ch.title);
      lines.push(`## ${displayTitle}\n\n${resolveCharacterPlaceholders(ch.content, characters)}\n`);
    }
  }

  downloadTextFile(`mielle-${book.title}.md`, lines.filter((l) => l !== undefined).join('\n'), 'text/markdown;charset=utf-8');
}

export function parseBackupFile(jsonText: string): FullBackupPayload {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object' || !parsed.data || !Array.isArray(parsed.data.books)) {
    throw new Error('无效的 Mielle 备份文件格式');
  }
  return parsed as FullBackupPayload;
}
