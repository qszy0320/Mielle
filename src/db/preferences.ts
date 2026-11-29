import type { LocalPreferences, MainTab, ReadingPosition } from '../types/mielle';

const PREF_KEY = 'mielle_preferences_v1';
const SCHEME_MODE_KEY = 'mielle_active_scheme_mode';

export const DEFAULT_PREFERENCES: LocalPreferences = {
  activeTab: 'bookshelf',
  activeSchemeId: 'scheme-light',
  lastBookId: null,
  readingPosition: null,
  lastCharacterIds: [],
  lastStyleId: null,
  grayscaleCovers: false,
  showReaderPlayer: true,
  saveLyricsLocal: true,
  cacheAudio: false,
  autoGenerateChapter1: true,
  musicServiceUrl: '',
  selectedModel: 'gemini-4-hydrogen',
  readerFontSize: 17,
  readerLineHeight: 1.85,
};

export function loadPreferences(): LocalPreferences {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<LocalPreferences>;
    return { ...DEFAULT_PREFERENCES, ...parsed };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(partial: Partial<LocalPreferences>): LocalPreferences {
  const next = { ...loadPreferences(), ...partial };
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(next));
  } catch {
    // ignore storage write error for lightweight prefs
  }
  return next;
}

export function applyThemeMode(mode: 'light' | 'dark'): void {
  try {
    localStorage.setItem(SCHEME_MODE_KEY, mode);
  } catch {
    // ignore
  }
  if (mode === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
}

export function saveActiveTab(tab: MainTab): void {
  savePreferences({ activeTab: tab });
}

export function saveReadingPosition(pos: ReadingPosition | null): void {
  savePreferences({ readingPosition: pos });
}
