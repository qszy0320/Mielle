import React, { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  MoreHorizontal,
  Palette,
  Plus,
  Sliders,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { BottomSheet, Card, ConfirmDialog } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { AppearanceScheme } from '../types/models';
import { uid } from '../utils/format';
import { useImageUrl } from '../utils/imageUrlCache';
import { BUILTIN_DEFAULT_SCHEME, DEFAULT_APPEARANCE_COLORS } from '../utils/theme';

const SchemePreviewThumb: React.FC<{ scheme: AppearanceScheme }> = ({ scheme }) => {
  const c = scheme.colors;
  const blobUrl = useImageUrl(
    scheme.background.mode === 'image' ? scheme.background.imageId : undefined,
    'thumb'
  );
  const bgUrl = blobUrl || scheme.background.imageData || scheme.background.imageUrl;
  const bgThumb: React.CSSProperties =
    scheme.background.mode === 'image' && bgUrl
      ? {
          backgroundImage: `url(${bgUrl})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }
      : {
          backgroundColor:
            scheme.background.mode === 'solid' ? scheme.background.solidColor : c.bg,
        };

  return (
    <div
      style={{ ...bgThumb, borderColor: c.border }}
      className="w-[56px] h-[96px] rounded-[10px] border overflow-hidden shrink-0 flex flex-col justify-between p-1.5"
    >
      <div
        style={{
          backgroundColor:
            scheme.topbar.mode === 'solid' ? scheme.topbar.solidColor : c.surface,
          borderColor: c.border,
        }}
        className="h-[14px] rounded-[4px] border flex items-center px-1"
      >
        <div style={{ backgroundColor: c.text1 }} className="w-4 h-1 rounded-full" />
      </div>

      <div
        style={{ backgroundColor: c.surface, borderColor: c.border }}
        className="h-[34px] rounded-[6px] border p-1 space-y-1"
      >
        <div style={{ backgroundColor: c.text1 }} className="w-7 h-1 rounded-full" />
        <div style={{ backgroundColor: c.text3 }} className="w-5 h-1 rounded-full" />
      </div>

      <div
        style={{
          backgroundColor:
            scheme.tabbar.mode === 'solid' ? scheme.tabbar.solidColor : c.surface,
          borderColor: c.border,
        }}
        className="h-[14px] rounded-full border flex items-center justify-around px-1"
      >
        <span style={{ backgroundColor: c.ink }} className="w-2.5 h-1.5 rounded-full" />
        <span style={{ backgroundColor: c.text3 }} className="w-1.5 h-1.5 rounded-full" />
      </div>
    </div>
  );
};

interface AppearanceSchemesViewProps {
  onBack: () => void;
  onOpenThemeColors: (schemeId?: string) => void;
  onOpenBackgroundBars: (schemeId?: string) => void;
}

export const AppearanceSchemesView: React.FC<AppearanceSchemesViewProps> = ({
  onBack,
  onOpenThemeColors,
  onOpenBackgroundBars,
}) => {
  const {
    appearanceSchemes,
    activeScheme,
    saveAppearanceScheme,
    deleteAppearanceScheme,
    applyAppearanceScheme,
    showToast,
  } = useApp();

  const [scrolled, setScrolled] = useState(false);
  const [menuTarget, setMenuTarget] = useState<AppearanceScheme | null>(null);
  const [renameTarget, setRenameTarget] = useState<AppearanceScheme | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AppearanceScheme | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [largeFileCandidate, setLargeFileCandidate] = useState<AppearanceScheme | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const handleExportScheme = (scheme: AppearanceScheme) => {
    const safeName = scheme.name.replace(/[\\/:*?"<>|]/g, '_');
    const blob = new Blob([JSON.stringify(scheme, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mielle-appearance-${safeName}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setMenuTarget(null);
    showToast('已导出外观方案 .json');
  };

  const handleDuplicate = async (scheme: AppearanceScheme) => {
    const now = Date.now();
    const copy: AppearanceScheme = {
      ...scheme,
      id: uid('scheme'),
      name: `${scheme.name}（副本）`.slice(0, 24),
      isBuiltin: false,
      createdAt: now,
      updatedAt: now,
    };
    await saveAppearanceScheme(copy);
    setMenuTarget(null);
    showToast('已复制外观方案');
  };

  const finalizeImport = async (parsed: AppearanceScheme) => {
    const now = Date.now();
    const scheme: AppearanceScheme = {
      ...BUILTIN_DEFAULT_SCHEME,
      ...parsed,
      id: uid('scheme'),
      name: String(parsed.name || '导入外观').slice(0, 24),
      isBuiltin: false,
      colors: { ...DEFAULT_APPEARANCE_COLORS, ...(parsed.colors || {}) },
      createdAt: now,
      updatedAt: now,
    };
    await saveAppearanceScheme(scheme);
    await applyAppearanceScheme(scheme);
    showToast(`已导入并应用「${scheme.name}」`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      if (!json || typeof json !== 'object' || !json.colors) {
        showToast('无效的外观方案 JSON 文件');
        return;
      }
      if (file.size > 8 * 1024 * 1024) {
        setLargeFileCandidate(json as AppearanceScheme);
        return;
      }
      await finalizeImport(json as AppearanceScheme);
    } catch {
      showToast('外观方案解析失败');
    }
  };

  const handleCreateScheme = async () => {
    const trimmed = createName.trim();
    if (!trimmed) {
      showToast('请输入方案名称');
      return;
    }
    const now = Date.now();
    const created: AppearanceScheme = {
      ...activeScheme,
      id: uid('scheme'),
      name: trimmed.slice(0, 24),
      isBuiltin: false,
      createdAt: now,
      updatedAt: now,
    };
    await saveAppearanceScheme(created);
    await applyAppearanceScheme(created);
    setCreateOpen(false);
    setCreateName('');
    showToast(`已创建并启用「${created.name}」`);
  };

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-[var(--bg)]">
      <SubPageTopBar
        title="应用外观"
        onBack={onBack}
        rightAction="plus"
        onRightClick={() => setCreateOpen(true)}
        scrolled={scrolled}
      />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
      >
        <div className="max-w-[720px] mx-auto w-full px-4 pt-4 pb-[calc(96px+env(safe-area-inset-bottom))] space-y-4">
          {/* 快捷自定义入口 */}
          <div className="grid grid-cols-2 gap-2.5">
            <Card
              onClick={() =>
                onOpenThemeColors(activeScheme.isBuiltin ? undefined : activeScheme.id)
              }
              className="flex items-center gap-3 p-3.5"
            >
              <div className="w-9 h-9 rounded-full bg-[var(--surface-2)] flex items-center justify-center text-[var(--text-1)] shrink-0">
                <Palette className="w-4 h-4 stroke-[1.5]" />
              </div>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[var(--text-1)]">主题配色</div>
                <div className="text-[11px] text-[var(--text-3)] truncate">11 项色彩与派生</div>
              </div>
            </Card>

            <Card
              onClick={() =>
                onOpenBackgroundBars(activeScheme.isBuiltin ? undefined : activeScheme.id)
              }
              className="flex items-center gap-3 p-3.5"
            >
              <div className="w-9 h-9 rounded-full bg-[var(--surface-2)] flex items-center justify-center text-[var(--text-1)] shrink-0">
                <Sliders className="w-4 h-4 stroke-[1.5]" />
              </div>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[var(--text-1)]">背景与栏位</div>
                <div className="text-[11px] text-[var(--text-3)] truncate">底图、磨砂与透明</div>
              </div>
            </Card>
          </div>

          {/* 方案列表 */}
          <div>
            <div className="flex items-center justify-between px-1 mb-2">
              <span className="text-[13px] text-[var(--text-3)]">外观方案（点击即时切换）</span>
              <span className="text-[12px] text-[var(--text-4)]">阅读器保持独立设置</span>
            </div>

            <div className="space-y-3">
              {appearanceSchemes.map((scheme) => {
                const isActive = scheme.id === activeScheme.id;
                const c = scheme.colors;

                return (
                  <Card
                    key={scheme.id}
                    onClick={() => void applyAppearanceScheme(scheme)}
                    className={`p-3.5 ${isActive ? 'border-[var(--ink)]' : ''}`}
                  >
                    <div className="flex items-center gap-3.5">
                      <SchemePreviewThumb scheme={scheme} />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[15px] font-bold text-[var(--text-1)] truncate">
                            {scheme.name}
                          </span>
                          {scheme.isBuiltin && (
                            <span className="px-1.5 py-0.5 rounded-full bg-[var(--surface-2)] text-[10px] text-[var(--text-3)]">
                              内置
                            </span>
                          )}
                          {isActive && (
                            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[10px] font-medium">
                              <Check className="w-2.5 h-2.5" />
                              使用中
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5">
                          {[c.bg, c.surface, c.border, c.text1, c.ink].map((hex, i) => (
                            <span
                              key={`${hex}-${i}`}
                              style={{ backgroundColor: hex }}
                              className="w-4 h-4 rounded-full border border-[var(--border-deep)]"
                            />
                          ))}
                        </div>
                        <div className="mt-1.5 text-[11px] text-[var(--text-3)]">
                          背景：{scheme.background.mode === 'image' ? '图片' : scheme.background.mode === 'solid' ? '纯色' : '随底色'}
                          {' · '}顶栏：{scheme.topbar.mode === 'blur' ? '磨砂' : scheme.topbar.mode === 'solid' ? '纯色' : scheme.topbar.mode === 'image' ? '图片' : '跟随'}
                        </div>
                      </div>

                      <button
                        type="button"
                        aria-label="方案操作"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuTarget(scheme);
                        }}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] shrink-0"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>
        </div>
      </main>

      <footer className="flex-none border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-[8px] px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] z-40">
        <div className="max-w-[720px] mx-auto w-full grid grid-cols-2 gap-2.5">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleImportFile}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="h-[44px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-2)] flex items-center justify-center gap-1.5"
          >
            <Upload className="w-4 h-4 stroke-[1.5]" />
            <span>导入方案</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4 stroke-[1.5]" />
            <span>新建外观方案</span>
          </button>
        </div>
      </footer>

      {/* 方案更多操作 */}
      <BottomSheet
        open={!!menuTarget}
        onClose={() => setMenuTarget(null)}
        title={menuTarget?.name || '外观方案'}
      >
        {menuTarget && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const target = menuTarget;
                setMenuTarget(null);
                onOpenThemeColors(target.id);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-1)] flex items-center gap-3"
            >
              <Palette className="w-4 h-4 stroke-[1.5]" />
              <span>编辑主题配色</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuTarget;
                setMenuTarget(null);
                onOpenBackgroundBars(target.id);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-1)] flex items-center gap-3"
            >
              <Sliders className="w-4 h-4 stroke-[1.5]" />
              <span>编辑背景与栏位</span>
            </button>
            {!menuTarget.isBuiltin && (
              <button
                type="button"
                onClick={() => {
                  setRenameTarget(menuTarget);
                  setRenameValue(menuTarget.name);
                  setMenuTarget(null);
                }}
                className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-1)] flex items-center gap-3"
              >
                <Type className="w-4 h-4 stroke-[1.5]" />
                <span>重命名</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleDuplicate(menuTarget)}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-1)] flex items-center gap-3"
            >
              <Copy className="w-4 h-4 stroke-[1.5]" />
              <span>复制方案</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportScheme(menuTarget)}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-1)] flex items-center gap-3"
            >
              <Download className="w-4 h-4 stroke-[1.5]" />
              <span>导出为 .json</span>
            </button>
            {!menuTarget.isBuiltin && (
              <button
                type="button"
                onClick={() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  setDeleteTarget(target);
                }}
                className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-2)] flex items-center gap-3"
              >
                <Trash2 className="w-4 h-4 stroke-[1.5]" />
                <span>删除方案</span>
              </button>
            )}
          </div>
        )}
      </BottomSheet>

      {/* 重命名弹窗 */}
      <BottomSheet
        open={!!renameTarget}
        onClose={() => setRenameTarget(null)}
        title="重命名外观方案"
      >
        <div className="space-y-4">
          <input
            type="text"
            maxLength={24}
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            className="w-full h-[42px] px-3.5 rounded-[12px] bg-[var(--surface-2)] text-[14px] text-[var(--text-1)]"
          />
          <button
            type="button"
            onClick={async () => {
              if (!renameTarget) return;
              const trimmed = renameValue.trim();
              if (!trimmed) {
                showToast('名称不能为空');
                return;
              }
              await saveAppearanceScheme({
                ...renameTarget,
                name: trimmed.slice(0, 24),
                updatedAt: Date.now(),
              });
              setRenameTarget(null);
              showToast('已重命名');
            }}
            className="w-full h-[46px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            确认
          </button>
        </div>
      </BottomSheet>

      {/* 新建方案弹窗 */}
      <BottomSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建外观方案"
      >
        <div className="space-y-4">
          <input
            type="text"
            maxLength={24}
            value={createName}
            onChange={(e) => setCreateName(e.target.value)}
            placeholder="基于当前方案复制并命名…"
            className="w-full h-[42px] px-3.5 rounded-[12px] bg-[var(--surface-2)] text-[14px] text-[var(--text-1)]"
          />
          <button
            type="button"
            onClick={handleCreateScheme}
            className="w-full h-[46px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            创建并启用
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={!!deleteTarget}
        title="删除外观方案"
        description={`确定删除「${deleteTarget?.name || ''}」吗？若当前正在使用，将自动切换回「默认」方案。`}
        confirmLabel="删除"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteAppearanceScheme(deleteTarget.id);
            showToast('已删除外观方案');
          }
          setDeleteTarget(null);
        }}
      />

      <ConfirmDialog
        open={!!largeFileCandidate}
        title="方案文件体积较大"
        description="该外观方案内嵌图片超过 8MB，导入可能占用较多本地浏览器存储空间，是否继续导入？"
        confirmLabel="继续导入"
        onCancel={() => setLargeFileCandidate(null)}
        onConfirm={async () => {
          const target = largeFileCandidate;
          setLargeFileCandidate(null);
          if (target) await finalizeImport(target);
        }}
      />
    </div>
  );
};
