import React, { useMemo, useRef, useState } from 'react';
import { BookOpen, Home, ImagePlus, Link2, Loader2, RotateCcw, Trash2, User } from 'lucide-react';
import { Card } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { dbApi } from '../db/indexedDb';
import { AppearanceBarConfig, AppearanceBgConfig, AppearanceScheme } from '../types/models';
import { uid } from '../utils/format';
import { normalizeImageUrl, processAndSaveImage } from '../utils/image';
import { useImageUrl } from '../utils/imageUrlCache';
import {
  DEFAULT_APPEARANCE_BG,
  DEFAULT_TABBAR_CONFIG,
  DEFAULT_TOPBAR_CONFIG,
  getAutoOnInk,
  getLuminancePercent,
  hexToRgba,
  preloadImage,
} from '../utils/theme';

interface BackgroundBarsViewProps {
  schemeId?: string;
  onBack: () => void;
}

export const BackgroundBarsView: React.FC<BackgroundBarsViewProps> = ({ schemeId, onBack }) => {
  const {
    appearanceSchemes,
    activeScheme,
    applyAppearanceScheme,
    showToast,
  } = useApp();

  const editingTarget = useMemo(
    () =>
      (schemeId ? appearanceSchemes.find((s) => s.id === schemeId) : undefined) ||
      activeScheme,
    [appearanceSchemes, schemeId, activeScheme]
  );

  const [background, setBackground] = useState<AppearanceBgConfig>({
    ...editingTarget.background,
  });
  const [topbar, setTopbar] = useState<AppearanceBarConfig>({ ...editingTarget.topbar });
  const [tabbar, setTabbar] = useState<AppearanceBarConfig>({ ...editingTarget.tabbar });
  const [bgSourceTab, setBgSourceTab] = useState<'local' | 'url'>(
    editingTarget.background.imageUrl ? 'url' : 'local'
  );
  const [bgUrlInput, setBgUrlInput] = useState(editingTarget.background.imageUrl || '');
  const [loadingImg, setLoadingImg] = useState(false);
  const [bgError, setBgError] = useState('');
  const [scrolled, setScrolled] = useState(false);

  const bgFileRef = useRef<HTMLInputElement | null>(null);
  const topbarFileRef = useRef<HTMLInputElement | null>(null);
  const tabbarFileRef = useRef<HTMLInputElement | null>(null);

  const colors = editingTarget.colors;

  const handleUploadBg = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'bg' | 'topbar' | 'tabbar'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLoadingImg(true);
    setBgError('');
    try {
      const usage = target === 'bg' ? 'app-bg' : target === 'topbar' ? 'topbar' : 'tabbar';
      const stored = await processAndSaveImage(file, usage);
      if (target === 'bg') {
        const oldId = background.imageId;
        setBackground((prev) => ({
          ...prev,
          mode: 'image',
          imageId: stored.id,
          imageData: undefined,
          imageUrl: undefined,
        }));
        setBgUrlInput('');
        if (oldId && oldId !== stored.id) void dbApi.deleteImageIfUnreferenced(oldId);
      } else if (target === 'topbar') {
        const oldId = topbar.imageId;
        setTopbar((prev) => ({
          ...prev,
          mode: 'image',
          imageId: stored.id,
          imageData: undefined,
        }));
        if (oldId && oldId !== stored.id) void dbApi.deleteImageIfUnreferenced(oldId);
      } else {
        const oldId = tabbar.imageId;
        setTabbar((prev) => ({
          ...prev,
          mode: 'image',
          imageId: stored.id,
          imageData: undefined,
        }));
        if (oldId && oldId !== stored.id) void dbApi.deleteImageIfUnreferenced(oldId);
      }
      showToast('图片已压缩并载入');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '图片读取失败';
      setBgError(msg);
      showToast(msg);
    } finally {
      setLoadingImg(false);
    }
  };

  const handleLoadBgUrl = async () => {
    const url = normalizeImageUrl(bgUrlInput);
    if (!url) {
      setBgError('请输入图片链接');
      return;
    }
    setLoadingImg(true);
    setBgError('');
    try {
      await preloadImage(url, 10000);
      const oldId = background.imageId;
      setBackground((prev) => ({
        ...prev,
        mode: 'image',
        imageUrl: url,
        imageId: undefined,
        imageData: undefined,
      }));
      if (oldId) void dbApi.deleteImageIfUnreferenced(oldId);
      setBgUrlInput(url);
      showToast('背景图已加载');
    } catch {
      setBgError('图片无法加载，可能是链接失效、防盗链或跨域限制');
    } finally {
      setLoadingImg(false);
    }
  };

  const handleResetBars = () => {
    setBackground({ ...DEFAULT_APPEARANCE_BG });
    setTopbar({ ...DEFAULT_TOPBAR_CONFIG });
    setTabbar({ ...DEFAULT_TABBAR_CONFIG });
    setBgError('');
    showToast('已恢复默认背景与栏位');
  };

  const handleApplyAndSave = async () => {
    const now = Date.now();
    if (editingTarget.isBuiltin) {
      const existingCustom = appearanceSchemes.find(
        (s) => !s.isBuiltin && s.name === '自定义外观'
      );
      const next: AppearanceScheme = existingCustom
        ? {
            ...existingCustom,
            background: { ...background },
            topbar: { ...topbar },
            tabbar: { ...tabbar },
            updatedAt: now,
          }
        : {
            ...editingTarget,
            id: uid('scheme'),
            name: '自定义外观',
            isBuiltin: false,
            background: { ...background },
            topbar: { ...topbar },
            tabbar: { ...tabbar },
            createdAt: now,
            updatedAt: now,
          };
      await applyAppearanceScheme(next);
      showToast('已保存并应用「自定义外观」');
    } else {
      const next: AppearanceScheme = {
        ...editingTarget,
        background: { ...background },
        topbar: { ...topbar },
        tabbar: { ...tabbar },
        updatedAt: now,
      };
      await applyAppearanceScheme(next);
      showToast(`已保存并应用「${next.name}」`);
    }
    onBack();
  };

  const bgBlobUrl = useImageUrl(background.imageId, 'full');
  const topBlobUrl = useImageUrl(topbar.imageId, 'full');
  const tabBlobUrl = useImageUrl(tabbar.imageId, 'full');

  // 计算 220px 手机模型实时预览样式
  const bgSrc = bgBlobUrl || background.imageData || background.imageUrl;
  const topSrc = topBlobUrl || topbar.imageData;
  const tabSrc = tabBlobUrl || tabbar.imageData;

  const previewBgStyle: React.CSSProperties =
    background.mode === 'solid'
      ? { backgroundColor: background.solidColor || colors.bg }
      : background.mode === 'image' && bgSrc
      ? {
          backgroundImage: `url(${bgSrc})`,
          backgroundSize: background.fit === 'contain' ? 'contain' : background.fit === 'repeat' ? 'auto' : 'cover',
          backgroundRepeat: background.fit === 'repeat' ? 'repeat' : 'no-repeat',
          backgroundPosition: 'center',
          filter: background.blur > 0 ? `blur(${background.blur}px)` : undefined,
        }
      : { backgroundColor: colors.bg };

  const previewTopbarFg =
    topbar.textMode === 'custom'
      ? topbar.textColor
      : topbar.mode === 'solid' && getLuminancePercent(topbar.solidColor) < 52
      ? '#FFFFFF'
      : colors.text1;

  const previewTopbarStyle: React.CSSProperties =
    topbar.mode === 'solid'
      ? { backgroundColor: topbar.solidColor, color: previewTopbarFg }
      : topbar.mode === 'image' && topSrc
      ? {
          backgroundImage: `url(${topSrc})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          color: previewTopbarFg,
        }
      : topbar.mode === 'blur'
      ? {
          backgroundColor: hexToRgba(topbar.solidColor || colors.surface, (topbar.opacity ?? 20) / 100),
          backdropFilter: `blur(${topbar.blur}px)`,
          color: previewTopbarFg,
        }
      : {
          backgroundColor: background.mode === 'image' ? 'transparent' : colors.bg,
          color: previewTopbarFg,
        };

  const previewTabbarStyle: React.CSSProperties = {
    borderColor: hexToRgba(colors.border, (tabbar.borderOpacity ?? 100) / 100),
    borderWidth: '1px',
    borderStyle: 'solid',
    boxShadow: `0 4px 14px rgba(0,0,0,${(((tabbar.shadowOpacity ?? 30) / 100) * 0.18).toFixed(3)})`,
    ...(tabbar.mode === 'solid'
      ? { backgroundColor: tabbar.solidColor }
      : tabbar.mode === 'image' && tabSrc
      ? {
          backgroundImage: `url(${tabSrc})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }
      : tabbar.mode === 'blur'
      ? {
          backgroundColor: hexToRgba(
            tabbar.solidColor || colors.surface,
            Math.max(0.6, 1 - (tabbar.opacity ?? 12) / 100)
          ),
          backdropFilter: `blur(${tabbar.blur}px)`,
        }
      : {
          backgroundColor: hexToRgba(colors.surface, 0.85),
          backdropFilter: 'blur(8px)',
        }),
  };

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-[var(--bg)]">
      <SubPageTopBar
        title="背景与栏位"
        onBack={onBack}
        scrolled={scrolled}
        rightAction="custom"
        rightNode={
          <button
            type="button"
            onClick={handleApplyAndSave}
            className="px-3 py-1.5 rounded-full text-[13px] font-semibold text-[var(--text-1)] hover:bg-[var(--surface-2)] whitespace-nowrap"
          >
            应用
          </button>
        }
      />

      {/* 顶部 220px 统一手机模型预览 */}
      <div className="flex-none h-[220px] px-4 py-3 border-b border-[var(--divider)] bg-[var(--surface-2)] flex items-center justify-center">
        <div className="w-[260px] h-full rounded-[20px] border border-[var(--border-deep)] overflow-hidden relative flex flex-col justify-between shadow-sm">
          {/* 独立背景预览层（确保模糊不作用于前景文字） */}
          <div style={previewBgStyle} className="absolute inset-0 scale-105" />
          {background.mode === 'image' && background.overlayOpacity > 0 && (
            <div
              style={{
                backgroundColor:
                  background.overlayColor === 'white'
                    ? `rgba(255,255,255,${background.overlayOpacity / 100})`
                    : `rgba(0,0,0,${background.overlayOpacity / 100})`,
              }}
              className="absolute inset-0"
            />
          )}

          {/* 顶栏预览 */}
          <div
            style={previewTopbarStyle}
            className="relative z-10 h-[34px] px-3 flex items-center justify-between border-b border-black/5"
          >
            <span className="text-[13px] font-extrabold">书架</span>
            <span className="w-5 h-5 rounded-full border border-current/20 flex items-center justify-center text-[10px]">
              ⋯
            </span>
          </div>

          {/* 卡片预览 */}
          <div className="relative z-10 px-3 space-y-2">
            <div
              style={{ backgroundColor: colors.surface, borderColor: colors.border }}
              className="rounded-[10px] border p-2.5"
            >
              <div style={{ color: colors.text1 }} className="text-[11px] font-bold">
                我的长篇小说
              </div>
              <div style={{ color: colors.text3 }} className="text-[9px] mt-0.5">
                上次阅读 · 第二十四章
              </div>
            </div>
          </div>

          {/* 浮岛底栏预览 */}
          <div className="relative z-10 px-3 pb-2">
            <div
              style={previewTabbarStyle}
              className="h-[38px] rounded-[19px] grid grid-cols-3 items-center px-2"
            >
              <div className="flex justify-center">
                <div
                  style={{ backgroundColor: colors.ink, color: getAutoOnInk(colors.ink) }}
                  className="w-7 h-5 rounded-full flex items-center justify-center"
                >
                  <Home className="w-3 h-3" />
                </div>
              </div>
              <div className="flex justify-center" style={{ color: colors.text3 }}>
                <BookOpen className="w-3 h-3" />
              </div>
              <div className="flex justify-center" style={{ color: colors.text3 }}>
                <User className="w-3 h-3" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
      >
        <div className="max-w-[720px] mx-auto w-full px-4 pt-4 pb-[calc(104px+env(safe-area-inset-bottom))] space-y-4">
          {/* 一、主界面背景 */}
          <Card className="space-y-3">
            <div className="text-[14px] font-semibold text-[var(--text-1)]">主界面背景</div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'follow', label: '跟随方案底色' },
                  { id: 'solid', label: '自定义纯色' },
                  { id: 'image', label: '背景图片' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setBackground((prev) => ({ ...prev, mode: m.id }))}
                  className={`h-[36px] rounded-[10px] border text-[12px] ${
                    background.mode === m.id
                      ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--on-ink)] font-semibold'
                      : 'border-[var(--border)] text-[var(--text-2)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {background.mode === 'solid' && (
              <div className="flex items-center justify-between pt-1">
                <span className="text-[13px] text-[var(--text-2)]">选择纯色</span>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={background.solidColor}
                    onChange={(e) =>
                      setBackground((prev) => ({ ...prev, solidColor: e.target.value.toUpperCase() }))
                    }
                    className="w-8 h-8 rounded cursor-pointer border border-[var(--border)]"
                  />
                  <span className="font-mono text-[12px] text-[var(--text-3)]">
                    {background.solidColor}
                  </span>
                </div>
              </div>
            )}

            {background.mode === 'image' && (
              <div className="space-y-3 pt-1">
                <div className="inline-flex p-1 rounded-[10px] bg-[var(--surface-2)] gap-1">
                  <button
                    type="button"
                    onClick={() => setBgSourceTab('local')}
                    className={`px-3 py-1 rounded-[7px] text-[12px] ${
                      bgSourceTab === 'local'
                        ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                        : 'text-[var(--text-3)]'
                    }`}
                  >
                    本地上传
                  </button>
                  <button
                    type="button"
                    onClick={() => setBgSourceTab('url')}
                    className={`px-3 py-1 rounded-[7px] text-[12px] ${
                      bgSourceTab === 'url'
                        ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                        : 'text-[var(--text-3)]'
                    }`}
                  >
                    网络链接
                  </button>
                </div>

                {bgSourceTab === 'local' ? (
                  <div className="flex items-center gap-2">
                    <input
                      ref={bgFileRef}
                      type="file"
                      accept="image/jpeg,image/jpg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => handleUploadBg(e, 'bg')}
                    />
                    <button
                      type="button"
                      disabled={loadingImg}
                      onClick={() => bgFileRef.current?.click()}
                      className="h-[38px] px-4 rounded-full bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text-1)] flex items-center gap-1.5"
                    >
                      {loadingImg ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ImagePlus className="w-3.5 h-3.5" />
                      )}
                      <span>{background.imageId || background.imageData ? '更换背景图' : '选择本地图片'}</span>
                    </button>
                    {bgSrc && (
                      <button
                        type="button"
                        onClick={() => {
                          const oldId = background.imageId;
                          setBackground((prev) => ({
                            ...prev,
                            mode: 'follow',
                            imageId: undefined,
                            imageData: undefined,
                            imageUrl: undefined,
                          }));
                          if (oldId) void dbApi.deleteImageIfUnreferenced(oldId);
                        }}
                        className="h-[38px] px-3 rounded-full border border-[var(--border)] text-[12px] text-[var(--text-3)] flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        移除
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={bgUrlInput}
                      onChange={(e) => setBgUrlInput(e.target.value)}
                      placeholder="输入图片链接（≤10秒验证）"
                      className="flex-1 min-w-0 h-[38px] px-3 rounded-[10px] bg-[var(--surface-2)] text-[12px] text-[var(--text-1)]"
                    />
                    <button
                      type="button"
                      disabled={loadingImg}
                      onClick={handleLoadBgUrl}
                      className="h-[38px] px-3.5 rounded-[10px] bg-[var(--ink)] text-[var(--on-ink)] text-[12px] font-medium flex items-center gap-1 shrink-0"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>加载</span>
                    </button>
                  </div>
                )}

                {bgError && (
                  <p className="text-[12px] text-[var(--text-2)] bg-[var(--surface-2)] px-3 py-1.5 rounded-[8px]">
                    {bgError}
                  </p>
                )}

                {/* 填充方式 */}
                <div className="flex items-center justify-between">
                  <span className="text-[12px] text-[var(--text-3)]">填充方式</span>
                  <div className="inline-flex rounded-[8px] bg-[var(--surface-2)] p-0.5">
                    {(
                      [
                        { id: 'cover', label: '铺满' },
                        { id: 'contain', label: '适应' },
                        { id: 'repeat', label: '平铺' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setBackground((prev) => ({ ...prev, fit: f.id }))}
                        className={`px-2.5 py-1 rounded-[6px] text-[11px] ${
                          background.fit === f.id
                            ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                            : 'text-[var(--text-3)]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 模糊度 0-20px */}
                <div>
                  <div className="flex justify-between text-[12px] text-[var(--text-3)] mb-1.5">
                    <span>背景模糊</span>
                    <span className="tabular-nums">{background.blur}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={20}
                    value={background.blur}
                    onChange={(e) =>
                      setBackground((prev) => ({ ...prev, blur: Number(e.target.value) }))
                    }
                    className="mg-slider"
                  />
                </div>

                {/* 遮罩色与透明度 */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[12px] text-[var(--text-3)]">
                    <span>遮罩倾向</span>
                    <div className="inline-flex rounded-[8px] bg-[var(--surface-2)] p-0.5">
                      {(
                        [
                          { id: 'black', label: '黑遮罩' },
                          { id: 'white', label: '白遮罩' },
                        ] as const
                      ).map((oc) => (
                        <button
                          key={oc.id}
                          type="button"
                          onClick={() => setBackground((prev) => ({ ...prev, overlayColor: oc.id }))}
                          className={`px-2.5 py-0.5 rounded-[6px] text-[11px] ${
                            background.overlayColor === oc.id
                              ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                              : 'text-[var(--text-3)]'
                          }`}
                        >
                          {oc.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-[12px] text-[var(--text-3)] mb-1.5">
                      <span>遮罩浓度</span>
                      <span className="tabular-nums">{background.overlayOpacity}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={70}
                      value={background.overlayOpacity}
                      onChange={(e) =>
                        setBackground((prev) => ({
                          ...prev,
                          overlayOpacity: Number(e.target.value),
                        }))
                      }
                      className="mg-slider"
                    />
                  </div>
                </div>
              </div>
            )}
          </Card>

          {/* 二、顶栏设置 */}
          <BarEditorCard
            title="顶栏（顶部导航）"
            config={topbar}
            onChange={setTopbar}
            fileInputRef={topbarFileRef}
            onUploadImage={(e) => handleUploadBg(e, 'topbar')}
            showBarExtras={false}
          />

          {/* 三、浮岛底栏设置 */}
          <BarEditorCard
            title="浮岛底栏（底部导航）"
            config={tabbar}
            onChange={setTabbar}
            fileInputRef={tabbarFileRef}
            onUploadImage={(e) => handleUploadBg(e, 'tabbar')}
            showBarExtras
          />

          <button
            type="button"
            onClick={handleResetBars}
            className="w-full h-[44px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-2)] flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4 stroke-[1.5]" />
            <span>恢复默认背景与栏位</span>
          </button>
        </div>
      </main>

      <footer className="flex-none border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-[8px] px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] z-40">
        <div className="max-w-[720px] mx-auto w-full">
          <button
            type="button"
            onClick={handleApplyAndSave}
            className="w-full h-[50px] rounded-[25px] bg-[var(--ink)] text-[var(--on-ink)] text-[15px] font-semibold"
          >
            应用并保存
          </button>
        </div>
      </footer>
    </div>
  );
};

interface BarEditorCardProps {
  title: string;
  config: AppearanceBarConfig;
  onChange: React.Dispatch<React.SetStateAction<AppearanceBarConfig>>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onUploadImage: (e: React.ChangeEvent<HTMLInputElement>) => void;
  showBarExtras: boolean;
}

const BarEditorCard: React.FC<BarEditorCardProps> = ({
  title,
  config,
  onChange,
  fileInputRef,
  onUploadImage,
  showBarExtras,
}) => {
  return (
    <Card className="space-y-3">
      <div className="text-[14px] font-semibold text-[var(--text-1)]">{title}</div>
      <div className="grid grid-cols-4 gap-1.5">
        {(
          [
            { id: 'follow', label: '跟随背景' },
            { id: 'solid', label: '纯色' },
            { id: 'image', label: '图片' },
            { id: 'blur', label: '模糊磨砂' },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onChange((prev) => ({ ...prev, mode: m.id }))}
            className={`h-[34px] rounded-[9px] border text-[11px] ${
              config.mode === m.id
                ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--on-ink)] font-semibold'
                : 'border-[var(--border)] text-[var(--text-2)]'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {config.mode === 'solid' && (
        <div className="flex items-center justify-between pt-1">
          <span className="text-[12px] text-[var(--text-3)]">填充纯色</span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={config.solidColor}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, solidColor: e.target.value.toUpperCase() }))
              }
              className="w-7 h-7 rounded cursor-pointer border border-[var(--border)]"
            />
            <span className="font-mono text-[12px] text-[var(--text-3)]">{config.solidColor}</span>
          </div>
        </div>
      )}

      {config.mode === 'image' && (
        <div className="flex items-center gap-2 pt-1">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/jpg,image/png,image/webp"
            className="hidden"
            onChange={onUploadImage}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-[36px] px-3.5 rounded-full bg-[var(--surface-2)] text-[12px] text-[var(--text-1)]"
          >
            {config.imageId || config.imageData ? '更换底图' : '上传本地图片'}
          </button>
          {(config.imageId || config.imageData) && (
            <button
              type="button"
              onClick={() => {
                const oldId = config.imageId;
                onChange((prev) => ({ ...prev, mode: 'follow', imageId: undefined, imageData: undefined }));
                if (oldId) void dbApi.deleteImageIfUnreferenced(oldId);
              }}
              className="h-[36px] px-3 rounded-full border border-[var(--border)] text-[12px] text-[var(--text-3)]"
            >
              移除
            </button>
          )}
        </div>
      )}

      {config.mode === 'blur' && (
        <div className="space-y-2.5 pt-1">
          <div>
            <div className="flex justify-between text-[12px] text-[var(--text-3)] mb-1">
              <span>磨砂模糊度</span>
              <span className="tabular-nums">{config.blur}px</span>
            </div>
            <input
              type="range"
              min={8}
              max={24}
              value={config.blur}
              onChange={(e) => onChange((prev) => ({ ...prev, blur: Number(e.target.value) }))}
              className="mg-slider"
            />
          </div>
          <div>
            <div className="flex justify-between text-[12px] text-[var(--text-3)] mb-1">
              <span>半透透明度</span>
              <span className="tabular-nums">{config.opacity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={40}
              value={config.opacity}
              onChange={(e) => onChange((prev) => ({ ...prev, opacity: Number(e.target.value) }))}
              className="mg-slider"
            />
          </div>
        </div>
      )}

      {showBarExtras && (
        <div className="space-y-2.5 pt-1 border-t border-[var(--divider)]">
          <div>
            <div className="flex justify-between text-[12px] text-[var(--text-3)] mb-1">
              <span>边框透明度</span>
              <span className="tabular-nums">{config.borderOpacity ?? 100}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={config.borderOpacity ?? 100}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, borderOpacity: Number(e.target.value) }))
              }
              className="mg-slider"
            />
          </div>
          <div>
            <div className="flex justify-between text-[12px] text-[var(--text-3)] mb-1">
              <span>投影强度</span>
              <span className="tabular-nums">{config.shadowOpacity ?? 30}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={config.shadowOpacity ?? 30}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, shadowOpacity: Number(e.target.value) }))
              }
              className="mg-slider"
            />
          </div>
        </div>
      )}

      {/* 栏位文字颜色 */}
      <div className="flex items-center justify-between pt-2 border-t border-[var(--divider)]">
        <span className="text-[12px] text-[var(--text-3)]">文字与图标色</span>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-[8px] bg-[var(--surface-2)] p-0.5">
            {(
              [
                { id: 'auto', label: '自动适配' },
                { id: 'custom', label: '自定义' },
              ] as const
            ).map((tm) => (
              <button
                key={tm.id}
                type="button"
                onClick={() => onChange((prev) => ({ ...prev, textMode: tm.id }))}
                className={`px-2.5 py-0.5 rounded-[6px] text-[11px] ${
                  config.textMode === tm.id
                    ? 'bg-[var(--surface)] text-[var(--text-1)] font-semibold'
                    : 'text-[var(--text-3)]'
                }`}
              >
                {tm.label}
              </button>
            ))}
          </div>
          {config.textMode === 'custom' && (
            <input
              type="color"
              value={config.textColor}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, textColor: e.target.value.toUpperCase() }))
              }
              className="w-7 h-7 rounded cursor-pointer border border-[var(--border)]"
            />
          )}
        </div>
      </div>
    </Card>
  );
};
