import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark as BookmarkIcon,
  Check,
  ChevronRight,
  ImagePlus,
  Link2,
  Loader2,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { dbApi } from '../../db/indexedDb';
import {
  Bookmark,
  Chapter,
  NotebookLineStyle,
  NotebookPageStyle,
  ReaderFontItem,
} from '../../types/models';
import { formatChapterDisplayTitle } from '../../utils/chapter';
import { processAndSaveImage } from '../../utils/image';
import {
  detectFontWeightSupport,
  formatFontSizeBytes,
  importLocalFontFile,
  importRemoteFontUrl,
} from '../../utils/readerFonts';
import {
  GRAYSCALE_BG_PRESETS,
  normalizeHexColor,
  ReaderAlignMode,
  ReaderExtendedSettings,
  ReaderTurnMode,
  ReaderUnderlineStyle,
  WARM_BG_PRESETS,
} from '../../utils/readerSettings';
import { normalizeImageUrl } from '../../utils/image';
import { preloadImage } from '../../utils/theme';

export type ReaderSheetTab = 'toc' | 'font' | 'bg' | 'style';

interface ReaderSettingsSheetProps {
  open: boolean;
  activeTab: ReaderSheetTab;
  onTabChange: (tab: ReaderSheetTab) => void;
  onClose: () => void;

  ext: ReaderExtendedSettings;
  onUpdateExt: (patch: Partial<ReaderExtendedSettings>) => void;

  // 目录 & 书签 & 笔记
  chapters: Chapter[];
  currentChapterId?: string;
  currentPageNumber: number;
  currentChapterTitle: string;
  bookmarks: Bookmark[];
  onJumpToChapter: (chapterId: string) => void;
  onJumpToBookmark: (bm: Bookmark) => void;
  onAddBookmark: () => Promise<void>;
  onDeleteBookmark: (id: string) => Promise<void>;
  onSaveQuickNote: (content: string) => Promise<void>;

  // 自定义字体库
  readerFonts: ReaderFontItem[];
  onSaveFont: (font: ReaderFontItem) => Promise<void>;
  onDeleteFont: (fontId: string) => Promise<void>;

  // 其他阅读开关
  showMusicCapsule: boolean;
  onToggleMusicCapsule: (next: boolean) => void;
  timerPaused: boolean;
  onToggleTimerPaused: () => void;
  segCommentsEnabled?: boolean;
  onOpenSegCommentsSettings?: () => void;
  onToast: (msg: string) => void;
}

const FONT_QUICK_SIZES = [
  { label: '小', px: 15 },
  { label: '中', px: 17 },
  { label: '大', px: 20 },
  { label: '特大', px: 23 },
];

export const ReaderSettingsSheet: React.FC<ReaderSettingsSheetProps> = ({
  open,
  activeTab,
  onTabChange,
  onClose,
  ext,
  onUpdateExt,
  chapters,
  currentChapterId,
  bookmarks,
  onJumpToChapter,
  onJumpToBookmark,
  onAddBookmark,
  onDeleteBookmark,
  onSaveQuickNote,
  readerFonts,
  onSaveFont,
  onDeleteFont,
  showMusicCapsule,
  onToggleMusicCapsule,
  timerPaused,
  onToggleTimerPaused,
  segCommentsEnabled = false,
  onOpenSegCommentsSettings,
  onToast,
}) => {
  const [tocQuery, setTocQuery] = useState('');
  const [noteInput, setNoteInput] = useState('');

  // 添加字体弹层
  const [addFontOpen, setAddFontOpen] = useState(false);
  const [addFontMode, setAddFontMode] = useState<'menu' | 'url'>('menu');
  const [fontUrlInput, setFontUrlInput] = useState('');
  const [fontUrlName, setFontUrlName] = useState('');
  const [fontLoading, setFontLoading] = useState(false);
  const [fontError, setFontError] = useState('');
  const fontFileInputRef = useRef<HTMLInputElement | null>(null);

  // 管理单个自定义字体
  const [manageFont, setManageFont] = useState<ReaderFontItem | null>(null);
  const [renameFontDraft, setRenameFontDraft] = useState('');

  // 背景图状态
  const [bgUrlOpen, setBgUrlOpen] = useState(false);
  const [bgUrlInput, setBgUrlInput] = useState(
    ext.bgImage && /^https?:/i.test(ext.bgImage) ? ext.bgImage : ''
  );
  const [bgLoading, setBgLoading] = useState(false);
  const [bgError, setBgError] = useState('');
  const bgFileRef = useRef<HTMLInputElement | null>(null);

  // 自定义取色文本输入
  const [customBgHexInput, setCustomBgHexInput] = useState(ext.bgColor);
  const [customTextHexInput, setCustomTextHexInput] = useState(ext.textColor);
  const [customLineHexInput, setCustomLineHexInput] = useState(ext.lineColor);

  useEffect(() => {
    setCustomBgHexInput(ext.bgColor);
  }, [ext.bgColor]);
  useEffect(() => {
    setCustomTextHexInput(ext.textColor);
  }, [ext.textColor]);
  useEffect(() => {
    setCustomLineHexInput(ext.lineColor);
  }, [ext.lineColor]);

  // rAF 节流：滑块连续拖动时每帧最多提交一次重排
  const rafRef = useRef<number | null>(null);
  const pendingPatchRef = useRef<Partial<ReaderExtendedSettings>>({});
  const throttledUpdateExt = (patch: Partial<ReaderExtendedSettings>) => {
    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const merged = pendingPatchRef.current;
      pendingPatchRef.current = {};
      onUpdateExt(merged);
    });
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeCustomFont = useMemo(
    () => readerFonts.find((f) => f.id === ext.customFontId || f.id === ext.fontFamily),
    [readerFonts, ext.customFontId, ext.fontFamily]
  );

  const weightSupport = useMemo(
    () => detectFontWeightSupport(ext.fontFamily, activeCustomFont),
    [ext.fontFamily, activeCustomFont]
  );

  const filteredChapters = useMemo(() => {
    const q = tocQuery.trim().toLowerCase();
    if (!q) return chapters;
    return chapters.filter((c) => {
      const display = formatChapterDisplayTitle(c.order, c.title).toLowerCase();
      return display.includes(q) || (c.title || '').toLowerCase().includes(q);
    });
  }, [chapters, tocQuery]);

  if (!open) return null;

  const handleUploadFontFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFontLoading(true);
    setFontError('');
    try {
      const item = await importLocalFontFile(file);
      await onSaveFont(item);
      onUpdateExt({
        fontFamily: item.id,
        customFontId: item.id,
        fontScale: item.scale ?? 1,
        weight: 400,
      });
      setAddFontOpen(false);
      onToast(`已加载字体「${item.name}」`);
    } catch (err) {
      const msg =
        err instanceof Error && err.message.includes('5MB')
          ? err.message
          : err instanceof Error && err.message.includes('仅支持')
          ? err.message
          : '字体文件无法解析或链接失效，请更换';
      setFontError(msg);
      onToast(msg);
    } finally {
      setFontLoading(false);
    }
  };

  const handleAddRemoteFont = async () => {
    const url = fontUrlInput.trim();
    if (!url) {
      setFontError('请输入字体文件直链或 CSS 样式链接');
      return;
    }
    setFontLoading(true);
    setFontError('');
    try {
      const item = await importRemoteFontUrl(url, fontUrlName.trim() || undefined);
      await onSaveFont(item);
      onUpdateExt({
        fontFamily: item.id,
        customFontId: item.id,
        fontScale: item.scale ?? 1,
        weight: 400,
      });
      setFontUrlInput('');
      setFontUrlName('');
      setAddFontOpen(false);
      setAddFontMode('menu');
      onToast(`已加载在线字体「${item.name}」`);
    } catch {
      const msg = '字体文件无法解析或链接失效，请更换';
      setFontError(msg);
      onToast(msg);
    } finally {
      setFontLoading(false);
    }
  };

  const handleUploadBgFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      const msg = '背景图文件不能超过 5MB';
      setBgError(msg);
      onToast(msg);
      return;
    }
    setBgLoading(true);
    setBgError('');
    try {
      const oldBgId = ext.bgImage && ext.bgImage.startsWith('img_') ? ext.bgImage : null;
      const stored = await processAndSaveImage(file, 'reader-bg');
      onUpdateExt({
        bgType: 'image',
        bgImage: stored.id,
      });
      if (oldBgId && oldBgId !== stored.id) {
        void dbApi.deleteImageIfUnreferenced(oldBgId);
      }
      onToast('已应用阅读背景图');
    } catch (err) {
      setBgError(err instanceof Error ? err.message : '背景图处理失败');
    } finally {
      setBgLoading(false);
    }
  };

  const handleApplyBgUrl = async () => {
    const normalized = normalizeImageUrl(bgUrlInput);
    if (!normalized) {
      setBgError('请输入合法的 http(s) 图片链接');
      return;
    }
    setBgLoading(true);
    setBgError('');
    const ok = await preloadImage(normalized, 8000);
    setBgLoading(false);
    if (!ok) {
      const msg = '背景图链接加载失败，请检查地址或跨域限制';
      setBgError(msg);
      onToast(msg);
      return;
    }
    const oldBgId = ext.bgImage && ext.bgImage.startsWith('img_') ? ext.bgImage : null;
    onUpdateExt({
      bgType: 'image',
      bgImage: normalized,
    });
    if (oldBgId) void dbApi.deleteImageIfUnreferenced(oldBgId);
    setBgUrlOpen(false);
    onToast('已切换背景图');
  };

  const clearBgImage = () => {
    const oldBgId = ext.bgImage && ext.bgImage.startsWith('img_') ? ext.bgImage : null;
    onUpdateExt({
      bgType: 'preset',
      bgImage: null,
    });
    if (oldBgId) void dbApi.deleteImageIfUnreferenced(oldBgId);
  };

  const getFontCss = (fontKey: string, custom?: ReaderFontItem): string => {
    if (fontKey === 'song') {
      return '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif';
    }
    if (fontKey === 'hei') {
      return '"PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    }
    if (fontKey === 'system') {
      return 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    }
    if (custom) {
      return `"${custom.familyName}", system-ui, -apple-system, sans-serif`;
    }
    return 'system-ui, -apple-system, sans-serif';
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end lg:items-center justify-center"
      onClick={(e) => e.stopPropagation()}
    >
      {/* 轻透明遮罩：保证上半屏真实正文在调节参数时清晰可见 */}
      <div className="fixed inset-0 bg-black/15" onClick={onClose} />

      {/* 灰阶控制面板（占据下半屏） */}
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full lg:max-w-[580px] h-[54vh] min-h-[360px] max-h-[64vh] bg-white text-[#111113] border-t lg:border border-[#ECECEF] rounded-t-[16px] lg:rounded-[16px] flex flex-col overflow-hidden animate-sheet-enter"
      >
        <div className="pt-2 pb-1 flex justify-center lg:hidden shrink-0">
          <div className="w-[36px] h-[4px] rounded-full bg-[#E8E8EA]" />
        </div>

        {/* 四 Tab 导航：目录 / 字体 / 背景 / 样式 */}
        <div className="flex-none grid grid-cols-4 border-b border-[#F0F0F1] px-2">
          {(
            [
              { id: 'toc', label: '目录' },
              { id: 'font', label: '字体' },
              { id: 'bg', label: '背景' },
              { id: 'style', label: '样式' },
            ] as const
          ).map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={`h-[42px] text-[14px] relative transition-colors ${
                  active ? 'font-semibold text-[#111113]' : 'text-[#8E8E96] hover:text-[#55555E]'
                }`}
              >
                {t.label}
                {active && (
                  <span className="absolute bottom-0 left-5 right-5 h-[2px] bg-[#111113]" />
                )}
              </button>
            );
          })}
        </div>

        {/* 内容滚动区 */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 pb-[calc(16px+env(safe-area-inset-bottom))]">
          {/* ━━ Tab 1：目录 ━━ */}
          {activeTab === 'toc' && (
            <div className="space-y-3.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-[#8E8E96] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={tocQuery}
                    onChange={(e) => setTocQuery(e.target.value)}
                    placeholder="搜索章节标题..."
                    className="w-full h-[36px] pl-8 pr-3 rounded-full bg-[#F5F5F6] text-[13px] text-[#111113] placeholder:text-[#B0B0B6]"
                  />
                </div>
                {currentChapterId && (
                  <button
                    type="button"
                    onClick={() => {
                      onJumpToChapter(currentChapterId);
                      onClose();
                    }}
                    className="h-[36px] px-3 rounded-full border border-[#E8E8EA] bg-white text-[12px] text-[#2A2A2E] shrink-0 pressable"
                  >
                    跳转到本章开头
                  </button>
                )}
              </div>

              {/* 书签 + 随手笔记 */}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void onAddBookmark()}
                  className="px-3 h-[34px] rounded-full border border-[#E8E8EA] text-[12px] text-[#111113] inline-flex items-center gap-1 shrink-0 pressable"
                >
                  <BookmarkIcon className="w-3.5 h-3.5 stroke-[1.5]" />
                  <span>加书签</span>
                </button>
                <input
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="随手记一条阅读笔记..."
                  className="flex-1 h-[34px] px-3 rounded-full bg-[#F5F5F6] text-[12px] text-[#111113] placeholder:text-[#B0B0B6]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const text = noteInput.trim();
                    if (!text) return;
                    await onSaveQuickNote(text);
                    setNoteInput('');
                  }}
                  className="w-[34px] h-[34px] rounded-full bg-[#111113] text-white flex items-center justify-center shrink-0 pressable"
                  aria-label="保存阅读笔记"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              {bookmarks.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] text-[#8E8E96]">书签（{bookmarks.length}）</div>
                  <div className="divide-y divide-[#F0F0F1] border border-[#EFEFF1] rounded-[10px] px-3">
                    {bookmarks.map((bm) => (
                      <div key={bm.id} className="flex items-center justify-between py-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToBookmark(bm);
                            onClose();
                          }}
                          className="text-[12px] text-[#111113] text-left truncate flex-1"
                        >
                          {bm.label}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteBookmark(bm.id)}
                          className="text-[11px] text-[#8E8E96] hover:text-[#111113] shrink-0"
                        >
                          移除
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <div className="text-[11px] text-[#8E8E96]">
                  目录（共 {chapters.length} 章）
                </div>
                <div className="divide-y divide-[#F0F0F1]">
                  {filteredChapters.length === 0 ? (
                    <div className="py-8 text-center text-[12px] text-[#8E8E96]">
                      未找到匹配章节
                    </div>
                  ) : (
                    filteredChapters.map((ch) => {
                      const active = ch.id === currentChapterId;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => {
                            onJumpToChapter(ch.id);
                            onClose();
                          }}
                          className={`w-full py-2.5 px-2 flex items-center justify-between text-left transition-colors ${
                            active
                              ? 'border-l-[3px] border-l-[#111113] bg-[#F5F5F6]/70 font-semibold text-[#111113]'
                              : 'text-[#2A2A2E] hover:bg-[#FAFAFB]'
                          }`}
                        >
                          <span className="text-[13px] truncate">
                            {formatChapterDisplayTitle(ch.order, ch.title)}
                          </span>
                          <span className="text-[11px] text-[#8E8E96] tabular-nums shrink-0 ml-2">
                            {ch.wordCount.toLocaleString('zh-CN')} 字
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ━━ Tab 2：字体 ━━ */}
          {activeTab === 'font' && (
            <div className="space-y-4">
              {/* 字体列表 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] text-[#8E8E96]">选择字体</span>
                  <button
                    type="button"
                    onClick={() => {
                      setFontError('');
                      setAddFontMode('menu');
                      setAddFontOpen(true);
                    }}
                    className="h-[28px] px-2.5 rounded-full border border-[#E8E8EA] bg-white text-[12px] font-medium text-[#111113] inline-flex items-center gap-1 pressable"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>添加字体</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {/* 内置字体 */}
                  {(
                    [
                      { id: 'song', name: '宋体（衬线）' },
                      { id: 'hei', name: '黑体（无衬线）' },
                      { id: 'system', name: '系统默认' },
                    ] as const
                  ).map((ft) => {
                    const active = ext.fontFamily === ft.id;
                    return (
                      <button
                        key={ft.id}
                        type="button"
                        onClick={() =>
                          onUpdateExt({
                            fontFamily: ft.id,
                            customFontId: null,
                            fontScale: 1,
                          })
                        }
                        className={`w-full px-3.5 py-2.5 rounded-[10px] text-left transition-colors pressable ${
                          active
                            ? 'border-2 border-[#55555E] bg-[#FAFAFB]'
                            : 'border border-[#EFEFF1] bg-white hover:bg-[#FAFAFB]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[13px] font-medium text-[#111113]">{ft.name}</span>
                          {active && <Check className="w-3.5 h-3.5 text-[#111113]" />}
                        </div>
                        <div
                          style={{ fontFamily: getFontCss(ft.id) }}
                          className="mt-1 text-[14px] text-[#55555E] truncate"
                        >
                          永字八法 Aa 123
                        </div>
                      </button>
                    );
                  })}

                  {/* 自定义字体 */}
                  {readerFonts.map((cf) => {
                    const active = ext.fontFamily === cf.id || ext.customFontId === cf.id;
                    return (
                      <div
                        key={cf.id}
                        className={`w-full px-3.5 py-2.5 rounded-[10px] flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? 'border-2 border-[#55555E] bg-[#FAFAFB]'
                            : 'border border-[#EFEFF1] bg-white hover:bg-[#FAFAFB]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            const support = detectFontWeightSupport(cf.id, cf);
                            const nextWeight =
                              ext.weight === 700 && !support.w700
                                ? 400
                                : ext.weight === 500 && !support.w500
                                ? 400
                                : ext.weight;
                            onUpdateExt({
                              fontFamily: cf.id,
                              customFontId: cf.id,
                              fontScale: cf.scale ?? 1,
                              weight: nextWeight,
                            });
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium text-[#111113] truncate">
                              {cf.name}
                            </span>
                            {(cf.scale ?? 1) !== 1 && (
                              <span className="text-[11px] text-[#8E8E96] tabular-nums shrink-0">
                                {(cf.scale ?? 1).toFixed(2)}×
                              </span>
                            )}
                          </div>
                          <div
                            style={{ fontFamily: getFontCss(cf.id, cf) }}
                            className="mt-1 text-[14px] text-[#55555E] truncate"
                          >
                            永字八法 Aa 123
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label="管理字体"
                          onClick={() => {
                            setManageFont(cf);
                            setRenameFontDraft(cf.name);
                          }}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[#8E8E96] hover:bg-[#F2F2F3] hover:text-[#111113] shrink-0"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 字号 14–26px + 快捷档 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-2.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#8E8E96]">字号</span>
                  <span className="tabular-nums text-[#111113] font-medium">{ext.fontSize}px</span>
                </div>
                <input
                  type="range"
                  min={14}
                  max={26}
                  step={1}
                  value={ext.fontSize}
                  onChange={(e) => throttledUpdateExt({ fontSize: Number(e.target.value) })}
                  className="mg-slider"
                />
                <div className="grid grid-cols-4 gap-2">
                  {FONT_QUICK_SIZES.map((q) => {
                    const active = ext.fontSize === q.px;
                    return (
                      <button
                        key={q.label}
                        type="button"
                        onClick={() => onUpdateExt({ fontSize: q.px })}
                        className={`h-[34px] rounded-[8px] border text-[12px] pressable ${
                          active
                            ? 'bg-[#111113] text-white border-[#111113] font-semibold'
                            : 'border-[#E8E8EA] bg-white text-[#2A2A2E]'
                        }`}
                      >
                        {q.label} {q.px}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 行距 1.4–2.4 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#8E8E96]">行距</span>
                  <span className="tabular-nums text-[#111113] font-medium">
                    {ext.lineHeight.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min={1.4}
                  max={2.4}
                  step={0.1}
                  value={ext.lineHeight}
                  onChange={(e) => throttledUpdateExt({ lineHeight: Number(e.target.value) })}
                  className="mg-slider"
                />
              </div>

              {/* 字重：常规 / 中等 / 粗 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#8E8E96]">字重</span>
                  {(!weightSupport.w500 || !weightSupport.w700) && (
                    <span className="text-[11px] text-[#8E8E96]">当前字体仅含常规字重</span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { value: 400 as const, label: '常规', enabled: weightSupport.w400 },
                      { value: 500 as const, label: '中等', enabled: weightSupport.w500 },
                      { value: 700 as const, label: '粗', enabled: weightSupport.w700 },
                    ] as const
                  ).map((w) => {
                    const active = ext.weight === w.value;
                    return (
                      <button
                        key={w.value}
                        type="button"
                        disabled={!w.enabled}
                        onClick={() => onUpdateExt({ weight: w.value })}
                        className={`h-[34px] rounded-[8px] border text-[12px] transition-colors ${
                          !w.enabled
                            ? 'border-[#F0F0F1] bg-[#FAFAFB] text-[#B0B0B6] opacity-60 cursor-not-allowed'
                            : active
                            ? 'bg-[#111113] text-white border-[#111113] font-semibold'
                            : 'border-[#E8E8EA] bg-white text-[#2A2A2E]'
                        }`}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ━━ Tab 3：背景 ━━ */}
          {activeTab === 'bg' && (
            <div className="space-y-4">
              {/* 预设色板两行：灰阶 + 暖色，仅显示色号 */}
              <div className="space-y-2.5">
                <div className="text-[12px] text-[#8E8E96]">预设底色</div>
                <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
                  {GRAYSCALE_BG_PRESETS.map((hex) => {
                    const active =
                      ext.bgType === 'preset' &&
                      ext.bgColor.toUpperCase() === hex.toUpperCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        onClick={() =>
                          onUpdateExt({
                            bgType: 'preset',
                            bgColor: hex,
                          })
                        }
                        className="flex flex-col items-center gap-1 shrink-0"
                      >
                        <div
                          style={{ backgroundColor: hex }}
                          className={`w-[40px] h-[56px] rounded-[8px] ${
                            active
                              ? 'border-2 border-[#55555E]'
                              : 'border border-[#E8E8EA]'
                          }`}
                        />
                        <span className="text-[10px] font-mono text-[#8E8E96] tabular-nums">
                          {hex}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
                  {WARM_BG_PRESETS.map((hex) => {
                    const active =
                      ext.bgType === 'preset' &&
                      ext.bgColor.toUpperCase() === hex.toUpperCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        onClick={() =>
                          onUpdateExt({
                            bgType: 'preset',
                            bgColor: hex,
                          })
                        }
                        className="flex flex-col items-center gap-1 shrink-0"
                      >
                        <div
                          style={{ backgroundColor: hex }}
                          className={`w-[40px] h-[56px] rounded-[8px] ${
                            active
                              ? 'border-2 border-[#55555E]'
                              : 'border border-[#E8E8EA]'
                          }`}
                        />
                        <span className="text-[10px] font-mono text-[#8E8E96] tabular-nums">
                          {hex}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 自定义颜色 */}
              <div className="pt-2 border-t border-[#F0F0F1] flex items-center justify-between gap-2">
                <span className="text-[13px] text-[#2A2A2E]">自定义颜色</span>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={normalizeHexColor(ext.bgColor, '#FFFFFF')}
                    onChange={(e) => {
                      const hex = e.target.value.toUpperCase();
                      setCustomBgHexInput(hex);
                      onUpdateExt({ bgType: 'custom', bgColor: hex });
                    }}
                    className="w-[34px] h-[30px] p-0 border border-[#E8E8EA] rounded-[6px] bg-white cursor-pointer"
                    aria-label="背景取色器"
                  />
                  <input
                    value={customBgHexInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomBgHexInput(val);
                      if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
                        onUpdateExt({
                          bgType: 'custom',
                          bgColor: normalizeHexColor(val),
                        });
                      }
                    }}
                    onBlur={() => setCustomBgHexInput(ext.bgColor)}
                    placeholder="#RRGGBB"
                    maxLength={7}
                    className="w-[88px] h-[30px] px-2 rounded-[8px] border border-[#E8E8EA] bg-[#FAFAFB] text-[12px] font-mono text-[#111113] uppercase"
                  />
                </div>
              </div>

              {/* 背景图 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[#111113]">背景图</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={bgFileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/*"
                      onChange={handleUploadBgFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={bgLoading}
                      onClick={() => bgFileRef.current?.click()}
                      className="h-[30px] px-2.5 rounded-full border border-[#E8E8EA] bg-white text-[11px] text-[#2A2A2E] inline-flex items-center gap-1 pressable"
                    >
                      {bgLoading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <ImagePlus className="w-3 h-3" />
                      )}
                      <span>本地上传</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBgUrlOpen((v) => !v)}
                      className="h-[30px] px-2.5 rounded-full border border-[#E8E8EA] bg-white text-[11px] text-[#2A2A2E] inline-flex items-center gap-1 pressable"
                    >
                      <Link2 className="w-3 h-3" />
                      <span>网络链接</span>
                    </button>
                    {ext.bgType === 'image' && ext.bgImage && (
                      <button
                        type="button"
                        onClick={clearBgImage}
                        className="h-[30px] px-2 rounded-full border border-[#E8E8EA] bg-white text-[11px] text-[#8E8E96] inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>移除</span>
                      </button>
                    )}
                  </div>
                </div>

                {bgUrlOpen && (
                  <div className="flex gap-2">
                    <input
                      value={bgUrlInput}
                      onChange={(e) => setBgUrlInput(e.target.value)}
                      placeholder="https://... 图片直链"
                      className="flex-1 h-[34px] px-3 rounded-[8px] border border-[#E8E8EA] bg-[#FAFAFB] text-[12px] text-[#111113]"
                    />
                    <button
                      type="button"
                      disabled={bgLoading}
                      onClick={() => void handleApplyBgUrl()}
                      className="px-3 h-[34px] rounded-[8px] bg-[#111113] text-white text-[12px] font-medium shrink-0"
                    >
                      {bgLoading ? '加载中' : '应用'}
                    </button>
                  </div>
                )}

                {bgError && <div className="text-[11px] text-[#55555E]">{bgError}</div>}

                {ext.bgType === 'image' && ext.bgImage && (
                  <div className="p-3 rounded-[10px] bg-[#FAFAFB] border border-[#EFEFF1] space-y-3">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'cover', label: '铺满裁切' },
                          { id: 'contain', label: '完整显示' },
                          { id: 'repeat', label: '平铺' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => onUpdateExt({ bgFit: f.id })}
                          className={`h-[30px] rounded-[8px] border text-[11px] ${
                            ext.bgFit === f.id
                              ? 'bg-[#111113] text-white border-[#111113] font-medium'
                              : 'bg-white border-[#E8E8EA] text-[#2A2A2E]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[#8E8E96]">
                        <span>背景模糊</span>
                        <span className="tabular-nums text-[#111113]">{ext.bgBlur}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={20}
                        step={1}
                        value={ext.bgBlur}
                        onChange={(e) => throttledUpdateExt({ bgBlur: Number(e.target.value) })}
                        className="mg-slider"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[#8E8E96]">
                        <span>背景不透明度</span>
                        <span className="tabular-nums text-[#111113]">{ext.bgImageOpacity}%</span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        step={5}
                        value={ext.bgImageOpacity}
                        onChange={(e) =>
                          throttledUpdateExt({ bgImageOpacity: Number(e.target.value) })
                        }
                        className="mg-slider"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-[#8E8E96]">
                        <span>背景遮罩（{ext.bgOverlay}%）</span>
                        <div className="inline-flex gap-1">
                          {(
                            [
                              { id: 'white', label: '白遮罩' },
                              { id: 'black', label: '黑遮罩' },
                            ] as const
                          ).map((ov) => (
                            <button
                              key={ov.id}
                              type="button"
                              onClick={() => onUpdateExt({ bgOverlayColor: ov.id })}
                              className={`px-2 py-0.5 rounded-full text-[10px] border ${
                                ext.bgOverlayColor === ov.id
                                  ? 'bg-[#111113] text-white border-[#111113]'
                                  : 'bg-white border-[#E8E8EA] text-[#2A2A2E]'
                              }`}
                            >
                              {ov.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={70}
                        step={5}
                        value={ext.bgOverlay}
                        onChange={(e) => throttledUpdateExt({ bgOverlay: Number(e.target.value) })}
                        className="mg-slider"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[12px] text-[#2A2A2E]">正文区域可读性护眼遮罩</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={ext.bgTextScrim}
                        onClick={() => onUpdateExt({ bgTextScrim: !ext.bgTextScrim })}
                        className={`w-[40px] h-[22px] rounded-full p-0.5 transition-colors ${
                          ext.bgTextScrim ? 'bg-[#111113]' : 'bg-[#DCDCE0]'
                        }`}
                      >
                        <div
                          className={`w-[18px] h-[18px] rounded-full bg-white transition-transform ${
                            ext.bgTextScrim ? 'translate-x-[18px]' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* 文字颜色：自动 / 手动指定 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-[#2A2A2E]">文字颜色</span>
                  <div className="inline-flex rounded-full bg-[#F5F5F6] p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'auto', label: '自动反转' },
                        { id: 'custom', label: '手动指定' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onUpdateExt({ textColorMode: m.id })}
                        className={`px-2.5 h-[24px] rounded-full ${
                          ext.textColorMode === m.id
                            ? 'bg-white text-[#111113] font-semibold'
                            : 'text-[#8E8E96]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {ext.textColorMode === 'custom' && (
                  <div className="flex items-center justify-end gap-2">
                    <input
                      type="color"
                      value={normalizeHexColor(ext.textColor, '#2A2A2E')}
                      onChange={(e) => {
                        const hex = e.target.value.toUpperCase();
                        setCustomTextHexInput(hex);
                        onUpdateExt({ textColor: hex });
                      }}
                      className="w-[34px] h-[30px] p-0 border border-[#E8E8EA] rounded-[6px] bg-white cursor-pointer"
                      aria-label="文字颜色取色器"
                    />
                    <input
                      value={customTextHexInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCustomTextHexInput(val);
                        if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
                          onUpdateExt({ textColor: normalizeHexColor(val, '#2A2A2E') });
                        }
                      }}
                      onBlur={() => setCustomTextHexInput(ext.textColor)}
                      maxLength={7}
                      className="w-[88px] h-[30px] px-2 rounded-[8px] border border-[#E8E8EA] bg-[#FAFAFB] text-[12px] font-mono text-[#111113] uppercase"
                    />
                  </div>
                )}
              </div>

              {/* 亮度滑块 & 跟随系统深色 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[#8E8E96]">画面亮度</span>
                    <span className="tabular-nums text-[#111113] font-medium">
                      {ext.brightness}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={20}
                    max={100}
                    step={2}
                    value={ext.brightness}
                    onChange={(e) => throttledUpdateExt({ brightness: Number(e.target.value) })}
                    className="mg-slider"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-[#2A2A2E]">跟随系统深色</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ext.followSystemDark}
                    onClick={() => onUpdateExt({ followSystemDark: !ext.followSystemDark })}
                    className={`w-[42px] h-[24px] rounded-full p-0.5 transition-colors ${
                      ext.followSystemDark ? 'bg-[#111113]' : 'bg-[#DCDCE0]'
                    }`}
                  >
                    <div
                      className={`w-[20px] h-[20px] rounded-full bg-white transition-transform ${
                        ext.followSystemDark ? 'translate-x-[18px]' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ━━ Tab 4：样式（便签本与排版）━━ */}
          {activeTab === 'style' && (
            <div className="space-y-4">
              {/* 翻页方式 */}
              <div className="space-y-2">
                <div className="text-[12px] text-[#8E8E96]">翻页方式</div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'horizontal', label: '左右滑（分页）' },
                      { id: 'scroll', label: '上下滚（连续）' },
                    ] as { id: ReaderTurnMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateExt({ turnMode: m.id })}
                      className={`h-[36px] rounded-[8px] border text-[12px] pressable ${
                        ext.turnMode === m.id
                          ? 'bg-[#111113] text-white border-[#111113] font-semibold'
                          : 'border-[#E8E8EA] bg-white text-[#2A2A2E]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 页面样式：纯色 / 便签本横线 / 方格纸 / 点阵纸 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-2">
                <div className="text-[12px] text-[#8E8E96]">页面样式（便签本）</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'solid', label: '纯色' },
                      { id: 'ruled', label: '横线' },
                      { id: 'grid', label: '方格纸' },
                      { id: 'dot', label: '点阵纸' },
                    ] as { id: NotebookPageStyle; label: string }[]
                  ).map((ps) => (
                    <button
                      key={ps.id}
                      type="button"
                      onClick={() => onUpdateExt({ pageStyle: ps.id })}
                      className={`h-[34px] rounded-full border text-[12px] pressable ${
                        ext.pageStyle === ps.id
                          ? 'bg-[#111113] text-white border-[#111113] font-semibold'
                          : 'border-[#E8E8EA] bg-white text-[#2A2A2E]'
                      }`}
                    >
                      {ps.label}
                    </button>
                  ))}
                </div>

                {/* 便签本展开参数 */}
                {ext.pageStyle !== 'solid' && (
                  <div className="p-3 rounded-[10px] bg-[#FAFAFB] border border-[#EFEFF1] space-y-3 mt-2">
                    {ext.pageStyle !== 'dot' && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[#8E8E96]">线型</div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: 'solid', label: '实线' },
                              { id: 'dashed', label: '虚线' },
                              { id: 'dotted', label: '点线' },
                            ] as { id: NotebookLineStyle; label: string }[]
                          ).map((ls) => (
                            <button
                              key={ls.id}
                              type="button"
                              onClick={() => onUpdateExt({ lineStyle: ls.id })}
                              className={`h-[30px] rounded-[8px] border text-[11px] ${
                                ext.lineStyle === ls.id
                                  ? 'bg-[#111113] text-white border-[#111113] font-medium'
                                  : 'bg-white border-[#E8E8EA] text-[#2A2A2E]'
                              }`}
                            >
                              {ls.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#8E8E96]">线色</span>
                        <div className="inline-flex rounded-full bg-white border border-[#E8E8EA] p-0.5 text-[10px]">
                          {(
                            [
                              { id: 'auto', label: '自动' },
                              { id: 'custom', label: '手动' },
                            ] as const
                          ).map((cm) => (
                            <button
                              key={cm.id}
                              type="button"
                              onClick={() => onUpdateExt({ lineColorMode: cm.id })}
                              className={`px-2 h-[20px] rounded-full ${
                                ext.lineColorMode === cm.id
                                  ? 'bg-[#111113] text-white font-medium'
                                  : 'text-[#8E8E96]'
                              }`}
                            >
                              {cm.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {ext.lineColorMode === 'custom' && (
                        <div className="flex items-center justify-end gap-2">
                          <input
                            type="color"
                            value={normalizeHexColor(ext.lineColor, '#E6E2DC')}
                            onChange={(e) => {
                              const hex = e.target.value.toUpperCase();
                              setCustomLineHexInput(hex);
                              onUpdateExt({ lineColor: hex });
                            }}
                            className="w-[30px] h-[26px] p-0 border border-[#E8E8EA] rounded-[6px] bg-white cursor-pointer"
                          />
                          <input
                            value={customLineHexInput}
                            onChange={(e) => {
                              const val = e.target.value;
                              setCustomLineHexInput(val);
                              if (/^#?[0-9a-fA-F]{6}$/.test(val.trim())) {
                                onUpdateExt({ lineColor: normalizeHexColor(val, '#E6E2DC') });
                              }
                            }}
                            maxLength={7}
                            className="w-[82px] h-[26px] px-2 rounded-[6px] border border-[#E8E8EA] bg-white text-[11px] font-mono text-[#111113] uppercase"
                          />
                        </div>
                      )}

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-[#8E8E96] shrink-0">透明度</span>
                        <input
                          type="range"
                          min={10}
                          max={60}
                          step={5}
                          value={ext.lineOpacity}
                          onChange={(e) =>
                            throttledUpdateExt({ lineOpacity: Number(e.target.value) })
                          }
                          className="mg-slider flex-1"
                        />
                        <span className="text-[11px] text-[#111113] tabular-nums w-8 text-right">
                          {ext.lineOpacity}%
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#8E8E96]">线距</span>
                        <div className="inline-flex rounded-full bg-white border border-[#E8E8EA] p-0.5 text-[10px]">
                          {(
                            [
                              { id: 'auto', label: '跟随行高' },
                              { id: 'custom', label: '自定义' },
                            ] as const
                          ).map((lm) => (
                            <button
                              key={lm.id}
                              type="button"
                              onClick={() =>
                                onUpdateExt({
                                  lineSpacingMode: lm.id,
                                  lineSpacing: lm.id === 'auto' ? 1 : ext.lineSpacing,
                                })
                              }
                              className={`px-2 h-[20px] rounded-full ${
                                ext.lineSpacingMode === lm.id
                                  ? 'bg-[#111113] text-white font-medium'
                                  : 'text-[#8E8E96]'
                              }`}
                            >
                              {lm.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      {ext.lineSpacingMode === 'custom' && (
                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min={0.8}
                            max={2.0}
                            step={0.1}
                            value={ext.lineSpacing}
                            onChange={(e) =>
                              throttledUpdateExt({ lineSpacing: Number(e.target.value) })
                            }
                            className="mg-slider flex-1"
                          />
                          <span className="text-[11px] text-[#111113] tabular-nums w-10 text-right">
                            {ext.lineSpacing.toFixed(1)}×
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-[#8E8E96]">
                        <span>首行偏移微调（对齐文字基线）</span>
                        <span className="tabular-nums text-[#111113]">{ext.firstLineOffset}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={20}
                        step={1}
                        value={ext.firstLineOffset}
                        onChange={(e) =>
                          throttledUpdateExt({ firstLineOffset: Number(e.target.value) })
                        }
                        className="mg-slider"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 文字装饰（下划线） */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-2">
                <div className="text-[12px] text-[#8E8E96]">文字装饰（正文段落）</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'none', label: '无' },
                      { id: 'solid', label: '实线' },
                      { id: 'dashed', label: '虚线' },
                      { id: 'wavy', label: '波浪线' },
                    ] as { id: ReaderUnderlineStyle; label: string }[]
                  ).map((td) => (
                    <button
                      key={td.id}
                      type="button"
                      onClick={() => onUpdateExt({ textDecoration: td.id })}
                      className={`h-[34px] rounded-[8px] border text-[12px] pressable ${
                        ext.textDecoration === td.id
                          ? 'bg-[#111113] text-white border-[#111113] font-semibold'
                          : 'border-[#E8E8EA] bg-white text-[#2A2A2E]'
                      }`}
                    >
                      {td.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 段首缩进 & 对齐方式 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-[#2A2A2E]">段首缩进两格</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ext.indent}
                    onClick={() => onUpdateExt({ indent: !ext.indent })}
                    className={`w-[42px] h-[24px] rounded-full p-0.5 transition-colors ${
                      ext.indent ? 'bg-[#111113]' : 'bg-[#DCDCE0]'
                    }`}
                  >
                    <div
                      className={`w-[20px] h-[20px] rounded-full bg-white transition-transform ${
                        ext.indent ? 'translate-x-[18px]' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-[#2A2A2E]">对齐方式</span>
                  <div className="grid grid-cols-2 gap-1.5 w-[150px]">
                    {(
                      [
                        { id: 'justify', label: '两端' },
                        { id: 'left', label: '左对齐' },
                      ] as { id: ReaderAlignMode; label: string }[]
                    ).map((al) => (
                      <button
                        key={al.id}
                        type="button"
                        onClick={() => onUpdateExt({ align: al.id })}
                        className={`h-[30px] rounded-[8px] border text-[12px] ${
                          ext.align === al.id
                            ? 'bg-[#111113] text-white border-[#111113] font-semibold'
                            : 'border-[#E8E8EA] bg-white text-[#2A2A2E]'
                        }`}
                      >
                        {al.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 页边距 12–32px & 段间距 & 版心宽度 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[#8E8E96]">左右页边距</span>
                    <span className="tabular-nums text-[#111113] font-medium">{ext.padding}px</span>
                  </div>
                  <input
                    type="range"
                    min={12}
                    max={32}
                    step={2}
                    value={ext.padding}
                    onChange={(e) => throttledUpdateExt({ padding: Number(e.target.value) })}
                    className="mg-slider"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[#8E8E96]">段间距</span>
                    <span className="tabular-nums text-[#111113] font-medium">
                      {ext.paragraphGap.toFixed(1)}em
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.6}
                    step={0.1}
                    value={ext.paragraphGap}
                    onChange={(e) => throttledUpdateExt({ paragraphGap: Number(e.target.value) })}
                    className="mg-slider"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-[12px] text-[#8E8E96]">版心宽度</div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'narrow', label: '窄版' },
                        { id: 'standard', label: '标准' },
                        { id: 'wide', label: '宽版' },
                      ] as const
                    ).map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => onUpdateExt({ contentWidth: w.id })}
                        className={`h-[32px] rounded-[8px] border text-[12px] ${
                          ext.contentWidth === w.id
                            ? 'bg-[#111113] text-white border-[#111113] font-semibold'
                            : 'border-[#E8E8EA] bg-white text-[#2A2A2E]'
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 音乐胶囊与计时器 */}
              <div className="pt-2 border-t border-[#F0F0F1] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-[#2A2A2E]">阅读页显示音乐胶囊</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showMusicCapsule}
                    onClick={() => onToggleMusicCapsule(!showMusicCapsule)}
                    className={`w-[42px] h-[24px] rounded-full p-0.5 transition-colors ${
                      showMusicCapsule ? 'bg-[#111113]' : 'bg-[#DCDCE0]'
                    }`}
                  >
                    <div
                      className={`w-[20px] h-[20px] rounded-full bg-white transition-transform ${
                        showMusicCapsule ? 'translate-x-[18px]' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-[#2A2A2E]">暂停本次阅读计时</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={timerPaused}
                    onClick={onToggleTimerPaused}
                    className={`w-[42px] h-[24px] rounded-full p-0.5 transition-colors ${
                      timerPaused ? 'bg-[#111113]' : 'bg-[#DCDCE0]'
                    }`}
                  >
                    <div
                      className={`w-[20px] h-[20px] rounded-full bg-white transition-transform ${
                        timerPaused ? 'translate-x-[18px]' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {onOpenSegCommentsSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSegCommentsSettings();
                    }}
                    className="w-full pt-2.5 border-t border-[#F0F0F1] flex items-center justify-between text-[13px] text-[#2A2A2E] hover:opacity-80"
                  >
                    <span>段评设置</span>
                    <span className="inline-flex items-center gap-1 text-[12px] text-[#8E8E96]">
                      <span>{segCommentsEnabled ? '已开启' : '已关闭'}</span>
                      <ChevronRight className="w-4 h-4" />
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 添加自定义字体弹窗（支持文件上传 / 在线链接） */}
      {addFontOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end lg:items-center justify-center p-0 lg:p-4"
          onClick={() => setAddFontOpen(false)}
        >
          <div className="fixed inset-0 bg-black/30" />
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full lg:max-w-[420px] bg-white text-[#111113] rounded-t-[16px] lg:rounded-[16px] border border-[#ECECEF] p-4 pb-[calc(16px+env(safe-area-inset-bottom))] space-y-3"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-[15px] font-semibold">添加字体</h4>
              <button
                type="button"
                onClick={() => setAddFontOpen(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#8E8E96] hover:bg-[#F5F5F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              ref={fontFileInputRef}
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
              onChange={handleUploadFontFile}
              className="hidden"
            />

            {addFontMode === 'menu' ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={fontLoading}
                  onClick={() => fontFileInputRef.current?.click()}
                  className="w-full h-[48px] px-4 rounded-[12px] border border-[#E8E8EA] bg-[#FAFAFB] hover:bg-[#F5F5F6] flex items-center justify-between text-[13px] font-medium"
                >
                  <span className="inline-flex items-center gap-2">
                    <Upload className="w-4 h-4 text-[#55555E]" />
                    <span>上传字体文件（.ttf / .otf / .woff / .woff2，≤5MB）</span>
                  </span>
                  {fontLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFontError('');
                    setAddFontMode('url');
                  }}
                  className="w-full h-[48px] px-4 rounded-[12px] border border-[#E8E8EA] bg-[#FAFAFB] hover:bg-[#F5F5F6] flex items-center gap-2 text-[13px] font-medium"
                >
                  <Link2 className="w-4 h-4 text-[#55555E]" />
                  <span>添加字体链接（直链或 CSS 样式链接）</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  value={fontUrlInput}
                  onChange={(e) => setFontUrlInput(e.target.value)}
                  placeholder="https://... (.ttf / .woff2 或 Google Fonts CSS 链接)"
                  className="w-full h-[40px] px-3 rounded-[10px] border border-[#E8E8EA] bg-[#FAFAFB] text-[13px] text-[#111113]"
                />
                <input
                  value={fontUrlName}
                  onChange={(e) => setFontUrlName(e.target.value)}
                  placeholder="显示名称（可选，留空自动识别）"
                  className="w-full h-[40px] px-3 rounded-[10px] border border-[#E8E8EA] bg-[#FAFAFB] text-[13px] text-[#111113]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setAddFontMode('menu')}
                    className="flex-1 h-[40px] rounded-full border border-[#E8E8EA] text-[13px] text-[#55555E]"
                  >
                    返回
                  </button>
                  <button
                    type="button"
                    disabled={fontLoading}
                    onClick={() => void handleAddRemoteFont()}
                    className="flex-1 h-[40px] rounded-full bg-[#111113] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    {fontLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>加载并添加</span>
                  </button>
                </div>
              </div>
            )}

            {fontError && (
              <div className="p-2.5 rounded-[8px] bg-[#F5F5F6] text-[12px] text-[#55555E]">
                {fontError}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 单个自定义字体管理弹窗：重命名 / 单独调整字号 / 文件大小 / 删除 */}
      {manageFont && (
        <div
          className="fixed inset-0 z-[80] flex items-end lg:items-center justify-center"
          onClick={() => setManageFont(null)}
        >
          <div className="fixed inset-0 bg-black/30" />
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full lg:max-w-[420px] bg-white text-[#111113] rounded-t-[16px] lg:rounded-[16px] border border-[#ECECEF] p-4 pb-[calc(16px+env(safe-area-inset-bottom))] space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-[15px] font-semibold">{manageFont.name}</h4>
                <div className="text-[11px] text-[#8E8E96] tabular-nums">
                  {manageFont.sourceType === 'local' ? '本地字体文件' : '在线链接字体'} ·{' '}
                  {formatFontSizeBytes(manageFont.bytes)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setManageFont(null)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#8E8E96] hover:bg-[#F5F5F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 单独调整字号缩放系数 0.85–1.25 */}
            <div className="p-3 rounded-[10px] bg-[#FAFAFB] border border-[#EFEFF1] space-y-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#55555E]">单独调整字号缩放</span>
                <span className="tabular-nums font-medium text-[#111113]">
                  {(manageFont.scale ?? 1).toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={0.85}
                max={1.25}
                step={0.05}
                value={manageFont.scale ?? 1}
                onChange={async (e) => {
                  const nextScale = Number(e.target.value);
                  const updated: ReaderFontItem = { ...manageFont, scale: nextScale };
                  setManageFont(updated);
                  await onSaveFont(updated);
                  if (ext.fontFamily === manageFont.id || ext.customFontId === manageFont.id) {
                    throttledUpdateExt({ fontScale: nextScale });
                  }
                }}
                className="mg-slider"
              />
              <div className="text-[11px] text-[#8E8E96]">
                用于修正不同字体间视觉偏大或偏小的问题（默认 1.00×）
              </div>
            </div>

            {/* 重命名 */}
            <div className="flex gap-2">
              <input
                value={renameFontDraft}
                onChange={(e) => setRenameFontDraft(e.target.value)}
                maxLength={24}
                placeholder="字体名称"
                className="flex-1 h-[38px] px-3 rounded-[10px] border border-[#E8E8EA] bg-white text-[13px]"
              />
              <button
                type="button"
                onClick={async () => {
                  const clean = renameFontDraft.trim();
                  if (!clean) return;
                  const updated: ReaderFontItem = { ...manageFont, name: clean };
                  setManageFont(updated);
                  await onSaveFont(updated);
                  onToast('已重命名字体');
                }}
                className="px-4 h-[38px] rounded-[10px] border border-[#E8E8EA] text-[13px] font-medium hover:bg-[#F5F5F6]"
              >
                保存名称
              </button>
            </div>

            <button
              type="button"
              onClick={async () => {
                const targetId = manageFont.id;
                const isInUse = ext.fontFamily === targetId || ext.customFontId === targetId;
                await onDeleteFont(targetId);
                if (isInUse) {
                  onUpdateExt({
                    fontFamily: 'system',
                    customFontId: null,
                    fontScale: 1,
                    weight: 400,
                  });
                }
                setManageFont(null);
                onToast('已删除字体');
              }}
              className="w-full h-[42px] rounded-full border border-[#E8E8EA] text-[13px] text-[#55555E] hover:text-[#111113]"
            >
              删除此字体
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
