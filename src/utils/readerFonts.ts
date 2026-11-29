import { dbApi } from '../db/indexedDb';
import { ReaderFontItem } from '../types/models';
import { uid } from './format';

const MAX_FONT_FILE_BYTES = 5 * 1024 * 1024; // 5MB
const loadedFamilySet = new Set<string>();
const loadedCssUrlSet = new Set<string>();
const fontWeightSupportCache = new Map<string, { w400: boolean; w500: boolean; w700: boolean }>();

export function buildFontFamilyName(id: string): string {
  return `mielle_font_${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export function validateFontFile(file: File): void {
  const name = (file.name || '').toLowerCase();
  if (!/\.(ttf|otf|woff2?)$/i.test(name)) {
    throw new Error('仅支持 .ttf / .otf / .woff / .woff2 字体文件');
  }
  if (file.size > MAX_FONT_FILE_BYTES) {
    throw new Error('字体文件不能超过 5MB');
  }
  if (file.size === 0) {
    throw new Error('字体文件为空，无法解析');
  }
}

export function inferFontNameFromFile(fileName: string): string {
  return fileName.replace(/\.(ttf|otf|woff2?)$/i, '').trim() || '自定义字体';
}

export function formatFontSizeBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '在线字体';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 将自定义字体注入 document.fonts，确保刷新后也能立即生效
 */
export async function registerReaderFont(item: ReaderFontItem): Promise<void> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;
  if (loadedFamilySet.has(item.familyName)) return;

  if (item.sourceType === 'local' && item.blob) {
    try {
      const buffer = await item.blob.arrayBuffer();
      const face = new FontFace(item.familyName, buffer);
      const loaded = await face.load();
      document.fonts.add(loaded);
      loadedFamilySet.add(item.familyName);
      return;
    } catch {
      throw new Error('字体文件无法解析或已损坏，请更换');
    }
  }

  if (item.sourceType === 'url' && item.url) {
    const cleanUrl = item.url.trim();
    const isCssLink =
      item.isCssStylesheet ||
      /fonts\.googleapis\.com|fonts\.bunny\.net|cdn\.|css2?\?/i.test(cleanUrl) ||
      /\.css(\?|#|$)/i.test(cleanUrl);

    if (isCssLink) {
      await loadExternalFontCss(cleanUrl);
      loadedFamilySet.add(item.familyName);
      return;
    }

    try {
      const face = new FontFace(item.familyName, `url("${cleanUrl}")`);
      const timeoutPromise = new Promise<never>((_, reject) =>
        window.setTimeout(() => reject(new Error('加载超时')), 12000)
      );
      const loaded = await Promise.race([face.load(), timeoutPromise]);
      document.fonts.add(loaded);
      loadedFamilySet.add(item.familyName);
    } catch {
      throw new Error('字体文件无法解析或链接失效，请更换');
    }
  }
}

async function loadExternalFontCss(cssUrl: string): Promise<string | null> {
  if (loadedCssUrlSet.has(cssUrl)) return null;
  return new Promise<string | null>((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssUrl;
    const timer = window.setTimeout(() => {
      link.remove();
      reject(new Error('字体文件无法解析或链接失效，请更换'));
    }, 10000);
    link.onload = () => {
      window.clearTimeout(timer);
      loadedCssUrlSet.add(cssUrl);
      let detectedFamily: string | null = null;
      try {
        for (const sheet of Array.from(document.styleSheets)) {
          if (sheet.href === cssUrl || sheet.ownerNode === link) {
            try {
              const rules = Array.from(sheet.cssRules || []);
              for (const rule of rules) {
                if (rule instanceof CSSFontFaceRule) {
                  const rawFam = rule.style.getPropertyValue('font-family');
                  if (rawFam) {
                    detectedFamily = rawFam.replace(/["']/g, '').trim();
                    break;
                  }
                }
              }
            } catch {
              // cross-origin stylesheet cannot read cssRules; rely on URL or fallback
            }
          }
          if (detectedFamily) break;
        }
      } catch {
        // ignore
      }
      resolve(detectedFamily);
    };
    link.onerror = () => {
      window.clearTimeout(timer);
      link.remove();
      reject(new Error('字体文件无法解析或链接失效，请更换'));
    };
    document.head.appendChild(link);
  });
}

export async function preloadStoredReaderFonts(): Promise<ReaderFontItem[]> {
  try {
    const fonts = await dbApi.getFonts();
    await Promise.all(
      fonts.map(async (f) => {
        try {
          await registerReaderFont(f);
        } catch {
          // 启动预加载单个失效字体时静默跳过，不阻断页面启动
        }
      })
    );
    return fonts;
  } catch {
    return [];
  }
}

export async function importLocalFontFile(file: File): Promise<ReaderFontItem> {
  validateFontFile(file);
  const id = uid('font');
  const familyName = buildFontFamilyName(id);
  const item: ReaderFontItem = {
    id,
    name: inferFontNameFromFile(file.name),
    familyName,
    sourceType: 'local',
    blob: file,
    bytes: file.size,
    scale: 1,
    createdAt: Date.now(),
  };
  await registerReaderFont(item);
  return item;
}

export async function importRemoteFontUrl(
  rawUrl: string,
  customName?: string
): Promise<ReaderFontItem> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('字体文件无法解析或链接失效，请更换');
  }

  const isCss =
    /fonts\.googleapis\.com|fonts\.bunny\.net|css2?\?/i.test(url) || /\.css(\?|#|$)/i.test(url);

  let familyName = '';
  let inferredName = customName?.trim() || '';

  if (isCss) {
    try {
      const parsed = new URL(url);
      const fam = parsed.searchParams.get('family');
      if (fam) {
        const cleanFam = fam.split(':')[0].replace(/\+/g, ' ').trim();
        if (cleanFam) {
          familyName = cleanFam;
          if (!inferredName) inferredName = cleanFam;
        }
      }
    } catch {
      // ignore
    }
    if (!familyName) {
      const extracted = await loadExternalFontCss(url);
      if (extracted) {
        familyName = extracted;
        if (!inferredName) inferredName = extracted;
      }
    }
  }

  const id = uid('font');
  if (!familyName) {
    familyName = buildFontFamilyName(id);
  }
  if (!inferredName) {
    try {
      const pathPart = new URL(url).pathname.split('/').pop() || '';
      inferredName = pathPart.replace(/\.(ttf|otf|woff2?|css)$/i, '') || '网络字体';
    } catch {
      inferredName = '网络字体';
    }
  }

  const item: ReaderFontItem = {
    id,
    name: inferredName,
    familyName,
    sourceType: 'url',
    url,
    isCssStylesheet: isCss,
    scale: 1,
    createdAt: Date.now(),
  };

  await registerReaderFont(item);
  return item;
}

/**
 * 检测某个字族在当前环境中是否支持 400 / 500 / 700 多字重
 */
export function detectFontWeightSupport(
  fontKey: string,
  customFont?: ReaderFontItem
): {
  w400: boolean;
  w500: boolean;
  w700: boolean;
} {
  if (!fontKey || fontKey === 'song' || fontKey === 'hei' || fontKey === 'system') {
    return { w400: true, w500: true, w700: true };
  }
  const cacheKey = customFont?.familyName || fontKey;
  const cached = fontWeightSupportCache.get(cacheKey);
  if (cached) return cached;

  const fallback = { w400: true, w500: false, w700: false };
  if (typeof document === 'undefined') return fallback;

  try {
    // 如果是单文件本地/直链 FontFace（仅注册了一个 weight），则不支持真实多字重切换
    if (customFont && !customFont.isCssStylesheet) {
      const faces = Array.from(document.fonts).filter(
        (f) => f.family.replace(/["']/g, '') === customFont.familyName
      );
      const weights = new Set(faces.map((f) => String(f.weight || '400')));
      if (faces.length <= 1) {
        const single = { w400: true, w500: weights.has('500'), w700: weights.has('700') || weights.has('bold') };
        fontWeightSupportCache.set(cacheKey, single);
        return single;
      }
      const multi = {
        w400: true,
        w500: weights.has('500') || weights.has('medium'),
        w700: weights.has('700') || weights.has('bold'),
      };
      fontWeightSupportCache.set(cacheKey, multi);
      return multi;
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return { w400: true, w500: true, w700: true };
    const sample = '永字八法Mielle123';
    const fam = customFont ? `"${customFont.familyName}", sans-serif` : fontKey;
    ctx.font = `400 28px ${fam}`;
    const w400Width = ctx.measureText(sample).width;
    ctx.font = `500 28px ${fam}`;
    const w500Width = ctx.measureText(sample).width;
    ctx.font = `700 28px ${fam}`;
    const w700Width = ctx.measureText(sample).width;
    const result = {
      w400: true,
      w500: Math.abs(w500Width - w400Width) > 0.2,
      w700: Math.abs(w700Width - w400Width) > 0.2,
    };
    fontWeightSupportCache.set(cacheKey, result);
    return result;
  } catch {
    return fallback;
  }
}
