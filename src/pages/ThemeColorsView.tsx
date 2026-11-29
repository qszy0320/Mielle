import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, MoreHorizontal, Paintbrush, RotateCcw, Sliders } from 'lucide-react';
import { BottomSheet, Card } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { AppearanceColors, AppearanceScheme } from '../types/models';
import { uid } from '../utils/format';
import {
  BUILTIN_DEFAULT_SCHEME_ID,
  DEFAULT_APPEARANCE_COLORS,
  deriveColorsFromBase,
  getContrastRatio,
  GRAYSCALE_SWATCHES,
  isValidHexColor,
  normalizeHex,
} from '../utils/theme';

interface ThemeColorsViewProps {
  schemeId?: string;
  onBack: () => void;
  onOpenBackgroundBars: (targetSchemeId?: string) => void;
}

type ColorKey = keyof AppearanceColors;

interface ColorFieldDef {
  key: ColorKey;
  label: string;
  cssVar: string;
  desc: string;
}

const COLOR_GROUPS: { title: string; fields: ColorFieldDef[] }[] = [
  {
    title: '底色',
    fields: [
      { key: 'bg', label: '主背景', cssVar: '--bg', desc: '页面最底层画布颜色' },
      { key: 'surface', label: '卡片表面', cssVar: '--surface', desc: '卡片、抽屉与顶栏底色' },
      { key: 'surface2', label: '次级填充', cssVar: '--surface-2', desc: '输入框、标签与胶囊底色' },
    ],
  },
  {
    title: '线条',
    fields: [
      { key: 'border', label: '卡片描边', cssVar: '--border', desc: '1px 卡片外框线' },
      { key: 'divider', label: '分割线', cssVar: '--divider', desc: '模块与列表内部分割线' },
    ],
  },
  {
    title: '文字',
    fields: [
      { key: 'text1', label: '主文字', cssVar: '--text-1', desc: '大标题与核心文字' },
      { key: 'text2', label: '正文文字', cssVar: '--text-2', desc: '常规说明与二级标题' },
      { key: 'text3', label: '辅助说明', cssVar: '--text-3', desc: '次要标签与副标题' },
      { key: 'text4', label: '弱提示', cssVar: '--text-4', desc: '占位符与时间戳' },
    ],
  },
  {
    title: '强调',
    fields: [
      { key: 'ink', label: '强调色', cssVar: '--ink', desc: '主按钮与激活图标块' },
      { key: 'onInk', label: '反白文字', cssVar: '--on-ink', desc: '强调色按钮上的文字' },
    ],
  },
];

export const ThemeColorsView: React.FC<ThemeColorsViewProps> = ({
  schemeId,
  onBack,
  onOpenBackgroundBars,
}) => {
  const {
    appearanceSchemes,
    activeScheme,
    saveAppearanceScheme,
    applyAppearanceScheme,
    showToast,
  } = useApp();

  const editingTarget = useMemo(
    () =>
      (schemeId ? appearanceSchemes.find((s) => s.id === schemeId) : undefined) ||
      activeScheme,
    [appearanceSchemes, schemeId, activeScheme]
  );

  const [autoDerive, setAutoDerive] = useState<boolean>(editingTarget.autoDerive ?? true);
  const [colors, setColors] = useState<AppearanceColors>({ ...editingTarget.colors });
  const [hexInputs, setHexInputs] = useState<Record<ColorKey, string>>({
    ...editingTarget.colors,
  });
  const [invalidKeys, setInvalidKeys] = useState<Partial<Record<ColorKey, boolean>>>({});
  const [expandedKey, setExpandedKey] = useState<ColorKey | null>('bg');
  const [menuKey, setMenuKey] = useState<ColorKey | null>(null);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [newSchemeName, setNewSchemeName] = useState(
    editingTarget.isBuiltin ? '我的配色方案' : editingTarget.name
  );
  const [scrolled, setScrolled] = useState(false);

  const updateColorValue = (key: ColorKey, rawHex: string, syncInput = true) => {
    const normalized = normalizeHex(rawHex, colors[key]);
    setColors((prev) => {
      const next = { ...prev, [key]: normalized };
      const finalColors =
        autoDerive && (key === 'bg' || key === 'text1' || key === 'ink')
          ? deriveColorsFromBase(next)
          : next;
      if (autoDerive && (key === 'bg' || key === 'text1' || key === 'ink')) {
        setHexInputs({ ...finalColors });
      } else if (syncInput) {
        setHexInputs((h) => ({ ...h, [key]: normalized }));
      }
      return finalColors;
    });
    setInvalidKeys((prev) => ({ ...prev, [key]: false }));
  };

  const handleHexInputChange = (key: ColorKey, value: string) => {
    setHexInputs((prev) => ({ ...prev, [key]: value }));
    const cleaned = value.trim().startsWith('#') ? value.trim() : `#${value.trim()}`;
    if (isValidHexColor(cleaned)) {
      updateColorValue(key, cleaned, false);
    } else {
      setInvalidKeys((prev) => ({ ...prev, [key]: true }));
    }
  };

  const contrastWarnings = useMemo(() => {
    const list: string[] = [];
    const rTextBg = getContrastRatio(colors.text1, colors.bg);
    const rTextSurface = getContrastRatio(colors.text1, colors.surface);
    const rInk = getContrastRatio(colors.onInk, colors.ink);
    if (rTextBg < 4.5) {
      list.push(`主文字与主背景对比度为 ${rTextBg.toFixed(1)}:1（建议 ≥ 4.5:1）`);
    }
    if (rTextSurface < 4.5) {
      list.push(`主文字与卡片表面对比度为 ${rTextSurface.toFixed(1)}:1（建议 ≥ 4.5:1）`);
    }
    if (rInk < 4.5) {
      list.push(`强调文字与强调色对比度为 ${rInk.toFixed(1)}:1（建议 ≥ 4.5:1）`);
    }
    return list;
  }, [colors]);

  const handleResetDefault = () => {
    const def = { ...DEFAULT_APPEARANCE_COLORS };
    setColors(def);
    setHexInputs(def);
    setInvalidKeys({});
    showToast('已恢复默认黑白灰配色');
  };

  const handleApplyLive = async () => {
    const now = Date.now();
    if (editingTarget.isBuiltin) {
      // 保留内置默认方案不被覆盖，自动新建或更新名为「自定义配色」的方案
      const existingCustom = appearanceSchemes.find(
        (s) => !s.isBuiltin && s.name === '自定义配色'
      );
      const nextScheme: AppearanceScheme = existingCustom
        ? { ...existingCustom, autoDerive, colors: { ...colors }, updatedAt: now }
        : {
            ...editingTarget,
            id: uid('scheme'),
            name: '自定义配色',
            isBuiltin: false,
            autoDerive,
            colors: { ...colors },
            createdAt: now,
            updatedAt: now,
          };
      await applyAppearanceScheme(nextScheme);
      showToast('已应用自定义配色');
    } else {
      const updated: AppearanceScheme = {
        ...editingTarget,
        autoDerive,
        colors: { ...colors },
        updatedAt: now,
      };
      await applyAppearanceScheme(updated);
      showToast(`已更新并应用「${updated.name}」`);
    }
  };

  const handleSaveAsNewScheme = async () => {
    const trimmed = newSchemeName.trim();
    if (!trimmed) {
      showToast('请输入外观方案名称');
      return;
    }
    const now = Date.now();
    const created: AppearanceScheme = {
      ...editingTarget,
      id: uid('scheme'),
      name: trimmed.slice(0, 24),
      isBuiltin: false,
      autoDerive,
      colors: { ...colors },
      createdAt: now,
      updatedAt: now,
    };
    await saveAppearanceScheme(created);
    await applyAppearanceScheme(created);
    setSaveModalOpen(false);
    showToast(`已保存并应用「${created.name}」`);
  };

  const activeFieldDef = useMemo(() => {
    if (!menuKey) return null;
    for (const g of COLOR_GROUPS) {
      const hit = g.fields.find((f) => f.key === menuKey);
      if (hit) return hit;
    }
    return null;
  }, [menuKey]);

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-[var(--bg)]">
      <SubPageTopBar
        title="主题配色"
        onBack={onBack}
        scrolled={scrolled}
        rightAction="custom"
        rightNode={
          <button
            type="button"
            onClick={() => {
              setNewSchemeName(
                editingTarget.isBuiltin ? '我的配色方案' : `${editingTarget.name} 副本`
              );
              setSaveModalOpen(true);
            }}
            className="px-3 py-1.5 rounded-full text-[13px] font-semibold text-[var(--text-1)] hover:bg-[var(--surface-2)] whitespace-nowrap"
          >
            存为方案
          </button>
        }
      />

      {/* 吸顶 64px 实时预览条 */}
      <div
        style={{ backgroundColor: colors.bg, borderColor: colors.border }}
        className="flex-none h-[64px] px-4 border-b flex items-center justify-between gap-3 z-40"
      >
        <div
          style={{ backgroundColor: colors.surface, borderColor: colors.border }}
          className="flex-1 min-w-0 h-[44px] rounded-[12px] border px-3 flex items-center justify-between gap-2"
        >
          <div className="min-w-0">
            <div style={{ color: colors.text1 }} className="text-[13px] font-bold truncate">
              实时配色预览 · Mielle
            </div>
            <div style={{ color: colors.text3 }} className="text-[11px] truncate">
              正文层级与辅助文字示例
            </div>
          </div>
          <span
            style={{ backgroundColor: colors.surface2, color: colors.text2 }}
            className="px-2 py-0.5 rounded-full text-[10px] shrink-0"
          >
            标签
          </span>
        </div>
        <div
          style={{ backgroundColor: colors.ink, color: colors.onInk }}
          className="h-[34px] px-3.5 rounded-full text-[12px] font-semibold flex items-center shrink-0"
        >
          主按钮
        </div>
      </div>

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
      >
        <div className="max-w-[720px] mx-auto w-full px-4 pt-3 pb-[calc(112px+env(safe-area-inset-bottom))] space-y-4">
          {/* 自动派生开关 */}
          <Card>
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-semibold text-[var(--text-1)]">
                  自动派生辅助色彩
                </div>
                <div className="text-[12px] text-[var(--text-3)] mt-0.5">
                  调整主背景、主文字、强调色时自动推导其余 8 项颜色
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoDerive}
                onClick={() => {
                  const next = !autoDerive;
                  setAutoDerive(next);
                  if (next) {
                    const derived = deriveColorsFromBase(colors);
                    setColors(derived);
                    setHexInputs(derived);
                    setInvalidKeys({});
                  }
                }}
                className={`w-[46px] h-[26px] rounded-full p-0.5 transition-colors shrink-0 ${
                  autoDerive ? 'bg-[var(--ink)]' : 'bg-[var(--border-deep)]'
                }`}
              >
                <div
                  className={`w-[22px] h-[22px] rounded-full bg-[var(--surface)] transition-transform ${
                    autoDerive ? 'translate-x-[20px]' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </Card>

          {/* WCAG 对比度提示 */}
          {contrastWarnings.length > 0 && (
            <Card className="bg-[var(--surface-2)]">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[var(--text-1)] shrink-0 mt-0.5" />
                <div className="space-y-1 text-[12px] text-[var(--text-2)]">
                  <div className="font-semibold text-[var(--text-1)]">对比度可读性提示</div>
                  {contrastWarnings.map((w) => (
                    <div key={w}>{w}</div>
                  ))}
                </div>
              </div>
            </Card>
          )}

          {/* 4 组颜色配置卡片 */}
          {COLOR_GROUPS.map((group) => (
            <Card key={group.title} className="space-y-3">
              <div className="text-[13px] font-semibold text-[var(--text-3)]">{group.title}</div>
              <div className="divide-y divide-[var(--divider)]">
                {group.fields.map((field) => {
                  const val = colors[field.key];
                  const isOpen = expandedKey === field.key;
                  const invalid = Boolean(invalidKeys[field.key]);
                  return (
                    <div key={field.key} className="py-2.5 first:pt-0 last:pb-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <label className="relative w-[28px] h-[28px] rounded-[8px] border border-[var(--border-deep)] overflow-hidden shrink-0 cursor-pointer">
                            <span
                              style={{ backgroundColor: val }}
                              className="block w-full h-full"
                            />
                            <input
                              type="color"
                              value={val}
                              onChange={(e) => updateColorValue(field.key, e.target.value)}
                              className="absolute inset-0 opacity-0 cursor-pointer"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setExpandedKey(isOpen ? null : field.key)}
                            className="text-left min-w-0"
                          >
                            <div className="text-[14px] font-medium text-[var(--text-1)] truncate">
                              {field.label}
                            </div>
                            <div className="text-[11px] text-[var(--text-4)] truncate">
                              {field.cssVar} · {field.desc}
                            </div>
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="text"
                            value={hexInputs[field.key]}
                            onChange={(e) => handleHexInputChange(field.key, e.target.value)}
                            onBlur={() => {
                              if (invalid) {
                                setHexInputs((prev) => ({ ...prev, [field.key]: colors[field.key] }));
                                setInvalidKeys((prev) => ({ ...prev, [field.key]: false }));
                              }
                            }}
                            aria-label={`${field.label} Hex 值`}
                            className={`w-[96px] h-[34px] px-2.5 rounded-[9px] bg-[var(--surface-2)] font-mono text-[12px] text-[var(--text-1)] text-center border ${
                              invalid ? 'border-[var(--ink)]' : 'border-transparent'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => setMenuKey(field.key)}
                            aria-label={`${field.label} 更多操作`}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)]"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {invalid && (
                        <div className="mt-1 text-[11px] text-[var(--text-2)]">
                          请输入有效的 #RGB 或 #RRGGBB 十六进制色值
                        </div>
                      )}

                      {isOpen && (
                        <div className="mt-2.5 flex items-center gap-2 flex-wrap pl-[38px]">
                          {GRAYSCALE_SWATCHES.map((sw) => {
                            const selected = val.toUpperCase() === sw.toUpperCase();
                            return (
                              <button
                                key={sw}
                                type="button"
                                onClick={() => updateColorValue(field.key, sw)}
                                title={sw}
                                style={{ backgroundColor: sw }}
                                className={`w-[22px] h-[22px] rounded-full border flex items-center justify-center ${
                                  selected
                                    ? 'border-[var(--ink)] scale-110'
                                    : 'border-[var(--border-deep)]'
                                }`}
                              >
                                {selected && (
                                  <Check
                                    className="w-3 h-3"
                                    style={{
                                      color: sw === '#111113' || sw === '#2A2A2E' ? '#FFFFFF' : '#111113',
                                    }}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          ))}

          {/* 快捷工具入口 */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleResetDefault}
              className="h-[44px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-2)] flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4 stroke-[1.5]" />
              <span>恢复默认配色</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenBackgroundBars(
                  editingTarget.id === BUILTIN_DEFAULT_SCHEME_ID ? undefined : editingTarget.id
                )
              }
              className="h-[44px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-2)] flex items-center justify-center gap-1.5"
            >
              <Sliders className="w-4 h-4 stroke-[1.5]" />
              <span>背景与栏位</span>
            </button>
          </div>
        </div>
      </main>

      <footer className="flex-none border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-[8px] px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] z-40">
        <div className="max-w-[720px] mx-auto w-full grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setNewSchemeName(
                editingTarget.isBuiltin ? '我的配色方案' : `${editingTarget.name} 副本`
              );
              setSaveModalOpen(true);
            }}
            className="h-[46px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] font-medium text-[var(--text-1)]"
          >
            保存为外观方案
          </button>
          <button
            type="button"
            onClick={handleApplyLive}
            className="h-[46px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold flex items-center justify-center gap-1.5"
          >
            <Paintbrush className="w-4 h-4 stroke-[1.5]" />
            <span>应用当前配色</span>
          </button>
        </div>
      </footer>

      {/* 单色操作抽屉 */}
      <BottomSheet
        open={!!menuKey}
        onClose={() => setMenuKey(null)}
        title={activeFieldDef ? `${activeFieldDef.label}（${activeFieldDef.cssVar}）` : '颜色操作'}
      >
        {menuKey && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(colors[menuKey]);
                  showToast(`已复制 ${colors[menuKey]}`);
                } catch {
                  showToast('复制失败，请手动复制输入框内容');
                }
                setMenuKey(null);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-1)] flex items-center gap-3"
            >
              <Copy className="w-4 h-4 stroke-[1.5]" />
              <span>复制色值（{colors[menuKey]}）</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const text = await navigator.clipboard.readText();
                  const cleaned = text.trim().startsWith('#') ? text.trim() : `#${text.trim()}`;
                  if (isValidHexColor(cleaned)) {
                    updateColorValue(menuKey, cleaned);
                    showToast(`已粘贴 ${normalizeHex(cleaned)}`);
                  } else {
                    showToast('剪贴板中不是有效的 Hex 色值');
                  }
                } catch {
                  showToast('无法读取剪贴板，请直接粘贴到输入框');
                }
                setMenuKey(null);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-1)] flex items-center gap-3"
            >
              <Paintbrush className="w-4 h-4 stroke-[1.5]" />
              <span>从剪贴板粘贴 Hex</span>
            </button>
            <button
              type="button"
              onClick={() => {
                updateColorValue(menuKey, DEFAULT_APPEARANCE_COLORS[menuKey]);
                showToast('已重置该项为默认色值');
                setMenuKey(null);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] text-[var(--text-2)] flex items-center gap-3"
            >
              <RotateCcw className="w-4 h-4 stroke-[1.5]" />
              <span>重置单项为默认（{DEFAULT_APPEARANCE_COLORS[menuKey]}）</span>
            </button>
          </div>
        )}
      </BottomSheet>

      {/* 保存为新方案弹窗 */}
      <BottomSheet
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        title="保存为外观方案"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-[13px] font-medium text-[var(--text-2)] mb-1.5">
              方案名称
            </label>
            <input
              type="text"
              maxLength={24}
              value={newSchemeName}
              onChange={(e) => setNewSchemeName(e.target.value)}
              placeholder="输入方案名称"
              className="w-full h-[42px] px-3.5 rounded-[12px] bg-[var(--surface-2)] text-[14px] text-[var(--text-1)]"
            />
          </div>
          <button
            type="button"
            onClick={handleSaveAsNewScheme}
            className="w-full h-[46px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
          >
            保存并应用
          </button>
        </div>
      </BottomSheet>
    </div>
  );
};
