import {
  AppearanceBarConfig,
  AppearanceBgConfig,
  AppearanceColors,
  AppearanceScheme,
} from '../types/models';

export const DEFAULT_APPEARANCE_COLORS: AppearanceColors = {
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surface2: '#F2F2F3',
  border: '#EFEFF1',
  divider: '#F0F0F1',
  text1: '#111113',
  text2: '#2A2A2E',
  text3: '#8A8A92',
  text4: '#B0B0B6',
  ink: '#111113',
  onInk: '#FFFFFF',
};

export const DEFAULT_APPEARANCE_BG: AppearanceBgConfig = {
  mode: 'follow',
  solidColor: '#FFFFFF',
  fit: 'cover',
  blur: 0,
  overlayColor: 'black',
  overlayOpacity: 0,
};

export const DEFAULT_TOPBAR_CONFIG: AppearanceBarConfig = {
  mode: 'follow',
  solidColor: '#FFFFFF',
  blur: 12,
  opacity: 20,
  textMode: 'auto',
  textColor: '#111113',
};

export const DEFAULT_TABBAR_CONFIG: AppearanceBarConfig = {
  mode: 'blur',
  solidColor: '#FFFFFF',
  blur: 10,
  opacity: 12,
  textMode: 'auto',
  textColor: '#111113',
  borderOpacity: 100,
  shadowOpacity: 30,
};

export const BUILTIN_DEFAULT_SCHEME_ID = 'scheme_default';

export const BUILTIN_DEFAULT_SCHEME: AppearanceScheme = {
  id: BUILTIN_DEFAULT_SCHEME_ID,
  name: '默认',
  isBuiltin: true,
  autoDerive: true,
  colors: { ...DEFAULT_APPEARANCE_COLORS },
  background: { ...DEFAULT_APPEARANCE_BG },
  topbar: { ...DEFAULT_TOPBAR_CONFIG },
  tabbar: { ...DEFAULT_TABBAR_CONFIG },
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
};

export const GRAYSCALE_SWATCHES = [
  '#FFFFFF',
  '#F7F7F8',
  '#EFEFF1',
  '#DCDCE0',
  '#9C9CA3',
  '#6E6E76',
  '#2A2A2E',
  '#111113',
];

export function isValidHexColor(input: string): boolean {
  const s = input.trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s);
}

export function normalizeHex(input: string, fallback = '#111113'): string {
  const s = input.trim();
  if (!isValidHexColor(s)) return fallback;
  if (s.length === 4) {
    const r = s[1];
    const g = s[2];
    const b = s[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return s.toUpperCase();
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHex(hex, '#000000');
  const num = parseInt(norm.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function blendColors(hexA: string, hexB: string, ratioB: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioB));
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}

// 感知亮度 0~100（用于自动反色与明度偏移）
export function getLuminancePercent(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return ((0.299 * r + 0.587 * g + 0.114 * b) / 255) * 100;
}

// WCAG 2.1 相对亮度与对比度计算
export function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const l1 = getRelativeLuminance(hexA);
  const l2 = getRelativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getAutoOnInk(inkHex: string): string {
  const lum = getLuminancePercent(inkHex);
  if (lum < 50) return '#FFFFFF';
  if (lum > 65) return '#111113';
  return '#111113';
}

export function shiftLuminance(hex: string, deltaPercent: number): string {
  const { r, g, b } = hexToRgb(hex);
  const target = deltaPercent >= 0 ? 255 : 0;
  const t = Math.min(1, Math.abs(deltaPercent) / 100);
  return rgbToHex(r + (target - r) * t, g + (target - g) * t, b + (target - b) * t);
}

// 开启自动派生时，依据 --bg / --text-1 / --ink 推导其余配色变量
export function deriveColorsFromBase(current: AppearanceColors): AppearanceColors {
  const bg = normalizeHex(current.bg, '#FFFFFF');
  const text1 = normalizeHex(current.text1, '#111113');
  const ink = normalizeHex(current.ink, '#111113');
  const bgLum = getLuminancePercent(bg);

  // 如果是标准亮底（纯白附近），保持精致浅灰描边与次底色；否则按 ±6% 偏移
  const isVeryLight = bgLum >= 90;
  const isLight = bgLum >= 50;

  const surface =
    bg === '#FFFFFF'
      ? '#FFFFFF'
      : isVeryLight
      ? '#FFFFFF'
      : isLight
      ? shiftLuminance(bg, 4)
      : shiftLuminance(bg, 6);

  const surface2 =
    bg === '#FFFFFF'
      ? '#F2F2F3'
      : isLight
      ? shiftLuminance(bg, -6)
      : shiftLuminance(bg, 10);

  const border =
    bg === '#FFFFFF'
      ? '#EFEFF1'
      : isLight
      ? shiftLuminance(bg, -6.5)
      : shiftLuminance(bg, 14);

  const divider =
    bg === '#FFFFFF'
      ? '#F0F0F1'
      : isLight
      ? shiftLuminance(bg, -6)
      : shiftLuminance(bg, 12);

  // 文字次级色按 --text-1 向 --bg 方向做 12% / 48% / 66% 梯度偏移
  const text2 =
    text1 === '#111113' && bg === '#FFFFFF' ? '#2A2A2E' : blendColors(text1, bg, 0.14);
  const text3 =
    text1 === '#111113' && bg === '#FFFFFF' ? '#8A8A92' : blendColors(text1, bg, 0.48);
  const text4 =
    text1 === '#111113' && bg === '#FFFFFF' ? '#B0B0B6' : blendColors(text1, bg, 0.66);

  const onInk = getAutoOnInk(ink);

  return {
    bg,
    surface,
    surface2,
    border,
    divider,
    text1,
    text2,
    text3,
    text4,
    ink,
    onInk,
  };
}

// 预加载网络图片（带超时保护，用于外观切换前验证）
export function preloadImage(url: string, timeoutMs = 10000): Promise<string> {
  return new Promise((resolve, reject) => {
    const trimmed = url.trim();
    if (!trimmed) {
      reject(new Error('图片链接为空'));
      return;
    }
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('图片加载超时'));
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(trimmed);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        reject(new Error('图片无法加载'));
      }
    };
    img.src = trimmed;
  });
}

// 将外观方案注入 document.documentElement（阅读器保持独立 --reader-*，不受影响）
export function applyAppearanceSchemeToRoot(scheme: AppearanceScheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const c = scheme.colors || DEFAULT_APPEARANCE_COLORS;

  root.style.setProperty('--bg', c.bg);
  root.style.setProperty('--surface', c.surface);
  root.style.setProperty('--surface-2', c.surface2);
  root.style.setProperty('--border', c.border);
  root.style.setProperty('--divider', c.divider);
  root.style.setProperty('--text-1', c.text1);
  root.style.setProperty('--text-2', c.text2);
  root.style.setProperty('--text-3', c.text3);
  root.style.setProperty('--text-4', c.text4);
  root.style.setProperty('--ink', c.ink);
  root.style.setProperty('--on-ink', c.onInk);

  // 兼容派生辅色（深描边、轻悬停底色、滑块轨道等）
  const isLight = getLuminancePercent(c.bg) >= 50;
  root.style.setProperty(
    '--border-deep',
    c.border === '#EFEFF1' ? '#E8E8EA' : isLight ? shiftLuminance(c.border, -4) : shiftLuminance(c.border, 6)
  );
  root.style.setProperty(
    '--surface-hover',
    c.surface === '#FFFFFF' ? '#FAFAFB' : isLight ? shiftLuminance(c.surface, -2.5) : shiftLuminance(c.surface, 5)
  );
  root.style.setProperty('color-scheme', isLight ? 'light' : 'dark');
}
