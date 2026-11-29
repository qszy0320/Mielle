import React, { useMemo } from 'react';
import { ArrowLeft, ChevronDown, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { AppearanceBarConfig, AppearanceScheme } from '../../types/models';
import { useImageUrl } from '../../utils/imageUrlCache';
import { getLuminancePercent, hexToRgba } from '../../utils/theme';

interface ThreeDotsIconProps {
  className?: string;
}

export const ThreeDotsIcon: React.FC<ThreeDotsIconProps> = ({ className = '' }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 18 18"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <circle cx="4" cy="9" r="1.25" fill="currentColor" />
    <circle cx="9" cy="9" r="1.25" fill="currentColor" />
    <circle cx="14" cy="9" r="1.25" fill="currentColor" />
  </svg>
);

export function computeTopbarStyle(
  scheme: AppearanceScheme,
  scrolled: boolean,
  resolvedImageUrl?: string
): { style: React.CSSProperties; fgColor: string } {
  const bar: AppearanceBarConfig = scheme.topbar;
  const bgColors = scheme.colors;
  const hasImageBg = scheme.background.mode === 'image';

  const fgColor =
    bar.textMode === 'custom'
      ? bar.textColor || bgColors.text1
      : bar.mode === 'solid'
      ? getLuminancePercent(bar.solidColor || bgColors.surface) >= 52
        ? '#111113'
        : '#FFFFFF'
      : bgColors.text1;

  if (bar.mode === 'solid') {
    return {
      style: {
        backgroundColor: bar.solidColor || bgColors.surface,
        color: fgColor,
      },
      fgColor,
    };
  }

  const barImgSrc = resolvedImageUrl || bar.imageData;
  if (bar.mode === 'image' && barImgSrc) {
    return {
      style: {
        backgroundImage: `url(${barImgSrc})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        color: fgColor,
      },
      fgColor,
    };
  }

  if (bar.mode === 'blur') {
    const blurPx = Math.min(24, Math.max(8, bar.blur || 12));
    const fillOpacity = Math.min(0.4, Math.max(0, (bar.opacity ?? 20) / 100));
    const baseHex = bar.solidColor || bgColors.surface;
    const style: React.CSSProperties = {
      backgroundColor: hexToRgba(baseHex, fillOpacity),
      backdropFilter: `blur(${blurPx}px)`,
      WebkitBackdropFilter: `blur(${blurPx}px)`,
      color: fgColor,
    };
    if (scrolled) {
      style.backgroundImage = `linear-gradient(to bottom, ${hexToRgba(
        bgColors.bg,
        0.65
      )}, ${hexToRgba(bgColors.bg, 0.52)})`;
    }
    return { style, fgColor };
  }

  // follow 主界面背景
  if (hasImageBg) {
    return {
      style: {
        backgroundColor: scrolled ? hexToRgba(bgColors.bg, 0.6) : 'transparent',
        backgroundImage: scrolled
          ? `linear-gradient(to bottom, ${hexToRgba(bgColors.bg, 0.68)}, ${hexToRgba(
              bgColors.bg,
              0.5
            )})`
          : undefined,
        backdropFilter: scrolled ? 'blur(10px)' : undefined,
        WebkitBackdropFilter: scrolled ? 'blur(10px)' : undefined,
        color: fgColor,
      },
      fgColor,
    };
  }

  return {
    style: {
      backgroundColor: bgColors.bg,
      color: fgColor,
    },
    fgColor,
  };
}

interface MainTopBarProps {
  title: string;
  hasDropdown?: boolean;
  onTitleClick?: () => void;
  rightMode: 'single-more' | 'stats' | 'me';
  onMoreClick?: () => void;
  onFilterOrSearchClick?: () => void;
  filterActive?: boolean;
  scrolled?: boolean;
}

// 顶栏规格：高 56px，左侧标题 28px/800/-0.02em，距左 20px（px-4 + pl-1），固定吸顶 z-50
export const MainTopBar: React.FC<MainTopBarProps> = ({
  title,
  hasDropdown,
  onTitleClick,
  rightMode,
  onMoreClick,
  onFilterOrSearchClick,
  filterActive,
  scrolled = false,
}) => {
  const { activeScheme } = useApp();
  const topbarBlobUrl = useImageUrl(
    activeScheme.topbar.mode === 'image' ? activeScheme.topbar.imageId : undefined,
    'full'
  );
  const { style, fgColor } = useMemo(
    () => computeTopbarStyle(activeScheme, scrolled, topbarBlobUrl),
    [activeScheme, scrolled, topbarBlobUrl]
  );

  return (
    <header
      style={style}
      className="h-[56px] flex items-center justify-between px-[16px] sticky top-0 z-50 border-b border-[var(--border)] transition-colors duration-150 shrink-0"
    >
      <div className="pl-[4px] flex items-center min-w-0">
        {hasDropdown ? (
          <button
            type="button"
            onClick={onTitleClick}
            style={{ color: fgColor }}
            className="flex items-center gap-1.5 text-[28px] font-extrabold tracking-[-0.02em] leading-none py-1 active:opacity-70 transition-opacity whitespace-nowrap"
          >
            <span>{title}</span>
            <ChevronDown className="w-[14px] h-[14px] stroke-[2] translate-y-[2px]" />
          </button>
        ) : (
          <h1
            style={{ color: fgColor }}
            className="text-[28px] font-extrabold tracking-[-0.02em] leading-none whitespace-nowrap"
          >
            {title}
          </h1>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0" style={{ color: fgColor }}>
        {rightMode === 'single-more' && (
          <button
            type="button"
            onClick={onMoreClick}
            aria-label="更多操作"
            style={{ color: fgColor }}
            className="w-[36px] h-[36px] rounded-full border border-[var(--border)] bg-[var(--surface)]/80 flex items-center justify-center hover:bg-[var(--surface-2)] active:scale-95 transition-all"
          >
            <ThreeDotsIcon />
          </button>
        )}

        {rightMode === 'stats' && (
          <>
            <button
              type="button"
              onClick={onFilterOrSearchClick}
              aria-label="筛选书籍"
              style={{ color: fgColor }}
              className={`w-[36px] h-[36px] rounded-full flex items-center justify-center transition-colors ${
                filterActive ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]'
              }`}
            >
              <SlidersHorizontal className="w-[20px] h-[20px] stroke-[1.5]" />
            </button>
            <button
              type="button"
              onClick={onMoreClick}
              aria-label="更多操作"
              style={{ color: fgColor }}
              className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] transition-colors"
            >
              <ThreeDotsIcon />
            </button>
          </>
        )}

        {rightMode === 'me' && (
          <>
            <button
              type="button"
              onClick={onFilterOrSearchClick}
              aria-label="全局搜索"
              style={{ color: fgColor }}
              className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] transition-colors"
            >
              <Search className="w-[21px] h-[21px] stroke-[1.5]" />
            </button>
            <button
              type="button"
              onClick={onMoreClick}
              aria-label="更多操作"
              style={{ color: fgColor }}
              className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] transition-colors"
            >
              <ThreeDotsIcon />
            </button>
          </>
        )}
      </div>
    </header>
  );
};

interface SubPageTopBarProps {
  title: string;
  onBack: () => void;
  rightAction?: 'plus' | 'more' | 'custom';
  onRightClick?: () => void;
  rightNode?: React.ReactNode;
  scrolled?: boolean;
}

export const SubPageTopBar: React.FC<SubPageTopBarProps> = ({
  title,
  onBack,
  rightAction,
  onRightClick,
  rightNode,
  scrolled = false,
}) => {
  const { activeScheme } = useApp();
  const topbarBlobUrl = useImageUrl(
    activeScheme.topbar.mode === 'image' ? activeScheme.topbar.imageId : undefined,
    'full'
  );
  const { style, fgColor } = useMemo(
    () => computeTopbarStyle(activeScheme, scrolled, topbarBlobUrl),
    [activeScheme, scrolled, topbarBlobUrl]
  );

  return (
    <header
      style={style}
      className="h-[56px] flex items-center justify-between px-[16px] border-b border-[var(--divider)] flex-none sticky top-0 z-50 transition-colors duration-150"
    >
      <button
        type="button"
        onClick={onBack}
        aria-label="返回"
        style={{ color: fgColor }}
        className="w-[36px] h-[36px] -ml-1.5 rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] transition-colors shrink-0"
      >
        <ArrowLeft className="w-[22px] h-[22px] stroke-[1.5]" />
      </button>

      <h2
        style={{ color: fgColor }}
        className="text-[17px] font-semibold truncate px-3 text-center flex-1 min-w-0"
      >
        {title}
      </h2>

      <div
        className="min-w-[36px] flex items-center justify-end shrink-0"
        style={{ color: fgColor }}
      >
        {rightAction === 'plus' && (
          <button
            type="button"
            onClick={onRightClick}
            aria-label="新增"
            style={{ color: fgColor }}
            className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] transition-colors"
          >
            <Plus className="w-[22px] h-[22px] stroke-[1.5]" />
          </button>
        )}
        {rightAction === 'more' && (
          <button
            type="button"
            onClick={onRightClick}
            aria-label="更多"
            style={{ color: fgColor }}
            className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] transition-colors"
          >
            <ThreeDotsIcon />
          </button>
        )}
        {rightAction === 'custom' && rightNode}
      </div>
    </header>
  );
};
