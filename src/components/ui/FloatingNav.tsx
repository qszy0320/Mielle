import React, { useMemo } from 'react';
import { BarChart2, BookOpen, Home, Plus, Server, User } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { MainTab } from '../../types/models';
import { useImageUrl } from '../../utils/imageUrlCache';
import { getAutoOnInk, getLuminancePercent, hexToRgba } from '../../utils/theme';

interface FloatingNavProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
  hiddenForKeyboard?: boolean;
}

const NAV_ITEMS: { id: MainTab; label: string; Icon: React.FC<{ className?: string }> }[] = [
  { id: 'home', label: '首页', Icon: Home },
  { id: 'bookshelf', label: '书架', Icon: BookOpen },
  { id: 'stats', label: '统计', Icon: BarChart2 },
  { id: 'me', label: '我的', Icon: User },
];

// 移动端浮岛底部导航（≤1023px，脱离滚动流固定于视口底部，输入聚焦时自动淡出避让键盘）
export const MobileFloatingNav: React.FC<FloatingNavProps> = ({
  activeTab,
  onSelectTab,
  hiddenForKeyboard = false,
}) => {
  const { activeScheme } = useApp();
  const tabbarBlobUrl = useImageUrl(
    activeScheme.tabbar.mode === 'image' ? activeScheme.tabbar.imageId : undefined,
    'full'
  );

  const navComputed = useMemo(() => {
    const bar = activeScheme.tabbar;
    const colors = activeScheme.colors;
    const borderAlpha = Math.min(1, Math.max(0, (bar.borderOpacity ?? 100) / 100));
    const shadowAlpha = Math.min(1, Math.max(0, (bar.shadowOpacity ?? 30) / 100)) * 0.16;

    const borderColor = hexToRgba(colors.border, borderAlpha);
    const boxShadow =
      shadowAlpha > 0 ? `0 6px 20px rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})` : 'none';

    const style: React.CSSProperties = {
      borderColor,
      borderWidth: '1px',
      borderStyle: 'solid',
      boxShadow,
    };

    let bgProbe = colors.surface;
    const tabImgSrc = tabbarBlobUrl || bar.imageData;
    if (bar.mode === 'solid') {
      bgProbe = bar.solidColor || colors.surface;
      style.backgroundColor = bgProbe;
    } else if (bar.mode === 'image' && tabImgSrc) {
      style.backgroundImage = `url(${tabImgSrc})`;
      style.backgroundSize = 'cover';
      style.backgroundPosition = 'center';
    } else if (bar.mode === 'blur') {
      const blurPx = Math.min(24, Math.max(8, bar.blur || 10));
      const fillAlpha = Math.min(0.4, Math.max(0, (bar.opacity ?? 12) / 100));
      bgProbe = bar.solidColor || colors.surface;
      style.backgroundColor = hexToRgba(bgProbe, Math.max(0.72, 1 - fillAlpha));
      if (activeScheme.background.mode === 'image') {
        // 图片背景下适当减弱实色填充并增强毛玻璃质感
        style.backgroundColor = hexToRgba(bgProbe, Math.min(0.75, 0.52 + fillAlpha));
      }
      style.backdropFilter = `blur(${blurPx}px)`;
      style.WebkitBackdropFilter = `blur(${blurPx}px)`;
    } else {
      // follow 主界面背景
      if (activeScheme.background.mode === 'image') {
        style.backgroundColor = hexToRgba(colors.surface, 0.65);
        style.backdropFilter = 'blur(12px)';
        style.WebkitBackdropFilter = 'blur(12px)';
      } else {
        bgProbe = colors.bg;
        style.backgroundColor = hexToRgba(colors.surface, 0.94);
        style.backdropFilter = 'blur(8px)';
        style.WebkitBackdropFilter = 'blur(8px)';
      }
    }

    const activeTileBg = colors.ink;
    const activeIconFg = getAutoOnInk(activeTileBg);
    const inactiveFg =
      bar.textMode === 'custom'
        ? hexToRgba(bar.textColor || colors.text3, 0.72)
        : bar.mode === 'solid' && getLuminancePercent(bgProbe) < 45
        ? 'rgba(255,255,255,0.65)'
        : colors.text3;
    const activeLabelFg =
      bar.textMode === 'custom'
        ? bar.textColor || colors.text1
        : bar.mode === 'solid' && getLuminancePercent(bgProbe) < 45
        ? '#FFFFFF'
        : colors.text1;

    return { style, activeTileBg, activeIconFg, inactiveFg, activeLabelFg };
  }, [activeScheme, tabbarBlobUrl]);

  return (
    <nav
      aria-label="主导航"
      style={navComputed.style}
      className={`lg:hidden fixed left-[16px] right-[16px] bottom-[calc(12px+env(safe-area-inset-bottom))] h-[64px] rounded-[32px] z-[60] grid grid-cols-4 items-center px-2 transition-opacity duration-150 ${
        hiddenForKeyboard ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {NAV_ITEMS.map(({ id, label, Icon }) => {
        const active = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelectTab(id)}
            className="flex flex-col items-center justify-center h-full gap-[3px] select-none pressable"
          >
            <div
              style={
                active
                  ? {
                      backgroundColor: navComputed.activeTileBg,
                      color: navComputed.activeIconFg,
                    }
                  : {
                      backgroundColor: 'transparent',
                      color: navComputed.inactiveFg,
                    }
              }
              className={`w-[44px] h-[30px] rounded-full flex items-center justify-center transition-colors ${
                active ? 'animate-nav-pill' : ''
              }`}
            >
              <Icon className={`w-[21px] h-[21px] stroke-[1.5] ${active ? 'animate-nav-icon' : ''}`} />
            </div>
            <span
              style={{ color: active ? navComputed.activeLabelFg : navComputed.inactiveFg }}
              className={`text-[11px] leading-none whitespace-nowrap transition-colors ${
                active ? 'font-semibold' : 'font-normal'
              }`}
            >
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
};

interface DesktopSidebarProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
  onNewBook: () => void;
  onOpenApiConfig: () => void;
  hasApiConfigured: boolean;
}

// 桌面端左侧固定侧栏（≥1024px，宽 248px，处于 100dvh flex 容器内独立固定）
export const DesktopSidebar: React.FC<DesktopSidebarProps> = ({
  activeTab,
  onSelectTab,
  onNewBook,
  onOpenApiConfig,
  hasApiConfigured,
}) => {
  return (
    <aside className="hidden lg:flex flex-col w-[248px] shrink-0 border-r border-[var(--border)] bg-[var(--surface)]/92 backdrop-blur-[8px] h-full px-5 py-7 justify-between overflow-y-auto">
      <div>
        <div className="px-3 py-6 mb-4">
          <div className="text-[28px] font-extrabold tracking-[-0.02em] text-[var(--text-1)] leading-none">
            Mielle
          </div>
          <div className="mt-1.5 text-[11px] text-[var(--text-3)] tracking-[0.08em]">
            AI Novel Studio
          </div>
        </div>

        <nav aria-label="桌面主导航" className="space-y-1.5">
          {NAV_ITEMS.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                className={`w-full flex items-center gap-3 px-3.5 h-[44px] rounded-[12px] text-[15px] pressable ${
                  active
                    ? 'bg-[var(--surface-2)] text-[var(--text-1)] font-semibold'
                    : 'text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-1)]'
                }`}
              >
                <Icon className={`w-[20px] h-[20px] stroke-[1.5] ${active ? 'animate-nav-icon' : ''}`} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-8 pt-6 border-t border-[var(--divider)] space-y-2">
          <button
            type="button"
            onClick={onNewBook}
            className="w-full h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold flex items-center justify-center gap-2 hover:opacity-90 pressable"
          >
            <Plus className="w-[18px] h-[18px] stroke-[1.75]" />
            <span>新建书籍</span>
          </button>
          <button
            type="button"
            onClick={onOpenApiConfig}
            className="w-full h-[40px] rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text-2)] text-[13px] flex items-center justify-center gap-2 hover:bg-[var(--surface-hover)] pressable"
          >
            <Server className="w-[16px] h-[16px] stroke-[1.5] text-[var(--text-3)]" />
            <span>{hasApiConfigured ? 'API 配置' : '配置 API 接口'}</span>
          </button>
        </div>
      </div>

      <div className="px-3 text-[12px] text-[var(--text-4)] leading-relaxed">
        本地存储 · 纯净创作
      </div>
    </aside>
  );
};
