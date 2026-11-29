import React from 'react';
import { AppSettings, NotebookLineStyle, NotebookPageStyle, ReaderThemeId } from '../types/models';

export const READER_SETTINGS_STORAGE_KEY = 'mielle:reader_settings';

export type ReaderTurnMode = 'horizontal' | 'scroll';
export type ReaderTextColorMode = 'auto' | 'custom';
export type ReaderUnderlineStyle = 'none' | 'solid' | 'dashed' | 'wavy';
export type ReaderAlignMode = 'justify' | 'left';
export type ReaderBgType = 'preset' | 'custom' | 'image';

export interface ReaderExtendedSettings {
  fontFamily: string; // 'song' | 'hei' | 'system' | custom font id
  customFontId: string | null;
  fontScale: number; // 0.85 - 1.25 (derived or standalone)
  fontSize: number; // 14 - 26 px
  lineHeight: number; // 1.4 - 2.4
  weight: 400 | 500 | 700;
  bgType: ReaderBgType;
  bgColor: string; // #RRGGBB
  bgImage: string | null; // imageId or url
  bgFit: 'cover' | 'contain' | 'repeat';
  bgBlur: number; // 0 - 20
  bgOverlay: number; // 0 - 70
  bgOverlayColor: 'black' | 'white';
  bgImageOpacity: number; // 0 - 100
  bgTextScrim: boolean; // 正文护眼遮罩
  textColorMode: ReaderTextColorMode;
  textColor: string;
  brightness: number; // 20 - 100 (%)
  followSystemDark: boolean;
  pageStyle: NotebookPageStyle; // 'solid' | 'ruled' | 'grid' | 'dot'
  lineStyle: NotebookLineStyle; // 'solid' | 'dashed' | 'dotted'
  lineColorMode: 'auto' | 'custom';
  lineColor: string;
  lineOpacity: number; // 10 - 60 (%)
  lineSpacing: number; // multiplier: 1.0 = follow lineHeight, custom 0.8 - 2.0
  lineSpacingMode: 'auto' | 'custom';
  firstLineOffset: number; // 0 - 20 px
  textDecoration: ReaderUnderlineStyle; // 'none' | 'solid' | 'dashed' | 'wavy'
  indent: boolean;
  align: ReaderAlignMode;
  padding: number; // 12 - 32 px
  paragraphGap: number; // 0.2 - 1.6 em
  contentWidth: 'narrow' | 'standard' | 'wide';
  turnMode: ReaderTurnMode;
}

export const GRAYSCALE_BG_PRESETS = [
  '#FFFFFF',
  '#FAFAFA',
  '#F2F1EF',
  '#E9E9EA',
  '#D5D5D8',
  '#121214',
] as const;

export const WARM_BG_PRESETS = [
  '#FAF3E3',
  '#FBEFF1',
  '#EDF5EE',
  '#EBF2F8',
  '#FBF6E4',
  '#F5EFE6',
] as const;

export const THEME_ID_TO_BG: Record<ReaderThemeId, string> = {
  pure: '#FFFFFF',
  soft: '#FAFAFA',
  'warm-gray': '#F2F1EF',
  mist: '#E9E9EA',
  night: '#121214',
};

const LEGACY_SIZE_TO_PX = {
  sm: 15,
  md: 17,
  lg: 20,
  xl: 23,
} as const;

export function getDefaultReaderExtendedSettings(appSettings?: AppSettings): ReaderExtendedSettings {
  const legacyBg = appSettings?.readerTheme ? THEME_ID_TO_BG[appSettings.readerTheme] : '#FFFFFF';
  const legacySize = appSettings?.readerFontSize ? LEGACY_SIZE_TO_PX[appSettings.readerFontSize] : 17;
  const customBg = appSettings?.readerCustomBg;
  return {
    fontFamily: appSettings?.readerFontFamily || 'hei',
    customFontId: null,
    fontScale: 1,
    fontSize: legacySize || 17,
    lineHeight: appSettings?.readerLineHeight || 1.9,
    weight: 400,
    bgType: customBg?.enabled ? 'image' : 'preset',
    bgColor: legacyBg || '#FFFFFF',
    bgImage: customBg?.enabled ? customBg.imageId || customBg.imageUrl || null : null,
    bgFit: customBg?.fit || 'cover',
    bgBlur: customBg?.blur ?? 0,
    bgOverlay: customBg?.overlayOpacity ?? 25,
    bgOverlayColor: customBg?.overlayColor || 'white',
    bgImageOpacity: 100,
    bgTextScrim: true,
    textColorMode: 'auto',
    textColor: '#2A2A2E',
    brightness: 100,
    followSystemDark: false,
    pageStyle: 'solid',
    lineStyle: 'solid',
    lineColorMode: 'auto',
    lineColor: '#E6E2DC',
    lineOpacity: 40,
    lineSpacing: 1,
    lineSpacingMode: 'auto',
    firstLineOffset: 4,
    textDecoration: 'none',
    indent: appSettings?.readerTextIndent ?? true,
    align: 'justify',
    padding: 20,
    paragraphGap: 0.8,
    contentWidth: appSettings?.readerContentWidth || 'standard',
    turnMode: 'horizontal',
  };
}

export function loadReaderExtendedSettings(appSettings?: AppSettings): ReaderExtendedSettings {
  const base = getDefaultReaderExtendedSettings(appSettings);
  try {
    const raw = localStorage.getItem(READER_SETTINGS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      ...base,
      ...parsed,
      fontSize: clampNumber(parsed.fontSize, 14, 26, base.fontSize),
      fontScale: clampNumber(parsed.fontScale, 0.85, 1.25, base.fontScale),
      lineHeight: clampNumber(parsed.lineHeight, 1.4, 2.4, base.lineHeight),
      weight: parsed.weight === 500 || parsed.weight === 700 ? parsed.weight : 400,
      bgBlur: clampNumber(parsed.bgBlur, 0, 20, base.bgBlur),
      bgOverlay: clampNumber(parsed.bgOverlay, 0, 70, base.bgOverlay),
      bgImageOpacity: clampNumber(parsed.bgImageOpacity, 10, 100, base.bgImageOpacity),
      brightness: clampNumber(parsed.brightness, 20, 100, base.brightness),
      lineOpacity: clampNumber(parsed.lineOpacity, 10, 60, base.lineOpacity),
      lineSpacing: clampNumber(parsed.lineSpacing, 0.8, 2.0, base.lineSpacing),
      firstLineOffset: clampNumber(parsed.firstLineOffset, 0, 20, base.firstLineOffset),
      padding: clampNumber(parsed.padding, 12, 32, base.padding),
      paragraphGap: clampNumber(parsed.paragraphGap, 0.2, 1.6, base.paragraphGap),
    };
  } catch {
    return base;
  }
}

export function saveReaderExtendedSettings(settings: ReaderExtendedSettings): void {
  try {
    localStorage.setItem(READER_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeHexColor(input: string, fallback = '#FFFFFF'): string {
  const clean = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return `#${clean
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase()}`;
  }
  return fallback;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = normalizeHexColor(hex, '#FFFFFF').slice(1);
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export function getLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function isDarkBackground(hex: string): boolean {
  return getLuminance(hex) < 0.35;
}

export function getAutoTextColor(bgHex: string): string {
  return isDarkBackground(bgHex) ? '#E1E1E4' : '#2A2A2E';
}

export function getAutoMutedColor(bgHex: string): string {
  return isDarkBackground(bgHex) ? '#8E8E96' : '#8A8A92';
}

export function getAutoBorderColor(bgHex: string): string {
  return isDarkBackground(bgHex) ? '#27272C' : '#ECECEF';
}

export function getAutoNotebookLineColor(bgHex: string): string {
  return isDarkBackground(bgHex) ? '#2E2E33' : '#E6E2DC';
}

/**
 * 生成严格按行高周期对齐的便签本底纹样式（纯 CSS repeating-linear-gradient 或矢量 SVG pattern）
 */
export function buildNotebookBackgroundStyle(params: {
  pageStyle: NotebookPageStyle;
  lineStyle: NotebookLineStyle;
  lineColor: string;
  lineOpacity: number;
  linePeriodPx: number;
  firstLineOffsetPx: number;
  paused?: boolean;
}): React.CSSProperties {
  const {
    pageStyle,
    lineStyle,
    lineColor,
    lineOpacity,
    linePeriodPx,
    firstLineOffsetPx,
    paused = false,
  } = params;

  if (paused || pageStyle === 'solid') return {};

  const step = Math.max(16, Number(linePeriodPx.toFixed(2)));
  const alpha = Math.min(0.6, Math.max(0.1, lineOpacity / 100));
  const rgba = hexToRgba(lineColor, alpha);
  const yOffset = Math.round(firstLineOffsetPx);

  if (pageStyle === 'ruled' && lineStyle === 'solid') {
    const lineStart = Math.max(1, step - 1);
    return {
      backgroundImage: `repeating-linear-gradient(to bottom, transparent 0px, transparent ${lineStart}px, ${rgba} ${lineStart}px, ${rgba} ${step}px)`,
      backgroundPosition: `0 ${yOffset}px`,
      backgroundSize: `100% ${step}px`,
    };
  }

  if (pageStyle === 'grid' && lineStyle === 'solid') {
    const lineStart = Math.max(1, step - 1);
    return {
      backgroundImage: [
        `repeating-linear-gradient(to bottom, transparent 0px, transparent ${lineStart}px, ${rgba} ${lineStart}px, ${rgba} ${step}px)`,
        `repeating-linear-gradient(to right, transparent 0px, transparent ${lineStart}px, ${rgba} ${lineStart}px, ${rgba} ${step}px)`,
      ].join(', '),
      backgroundPosition: `0 ${yOffset}px`,
      backgroundSize: `${step}px ${step}px`,
    };
  }

  // 虚线、点线与点阵纸使用内联矢量 SVG pattern（无损缩放，周期严格等于行高）
  const encodedColor = encodeURIComponent(rgba);
  const yPos = Math.max(1, step - 1);
  let svgBody = '';

  if (pageStyle === 'dot') {
    const cx = Math.round(step / 2);
    const cy = Math.round(step / 2);
    svgBody = `<circle cx="${cx}" cy="${cy}" r="1.25" fill="${encodedColor}" />`;
  } else {
    const dashAttr =
      lineStyle === 'dashed'
        ? 'stroke-dasharray="5 4"'
        : lineStyle === 'dotted'
        ? 'stroke-dasharray="1.5 3.5" stroke-linecap="round"'
        : '';
    if (pageStyle === 'ruled') {
      svgBody = `<line x1="0" y1="${yPos}" x2="${step}" y2="${yPos}" stroke="${encodedColor}" stroke-width="1" ${dashAttr} />`;
    } else {
      svgBody = [
        `<line x1="0" y1="${yPos}" x2="${step}" y2="${yPos}" stroke="${encodedColor}" stroke-width="1" ${dashAttr} />`,
        `<line x1="${yPos}" y1="0" x2="${yPos}" y2="${step}" stroke="${encodedColor}" stroke-width="1" ${dashAttr} />`,
      ].join('');
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${step}" height="${step}" viewBox="0 0 ${step} ${step}">${svgBody}</svg>`;
  return {
    backgroundImage: `url("data:image/svg+xml,${svg}")`,
    backgroundPosition: `0 ${yOffset}px`,
    backgroundSize: `${step}px ${step}px`,
    backgroundRepeat: 'repeat',
  };
}
