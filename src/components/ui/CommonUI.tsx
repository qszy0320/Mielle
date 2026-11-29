import React, { useEffect } from 'react';
import { X } from 'lucide-react';

// 标准卡片：--surface 底色 + 1px --border 描边 + 圆角 16px + 内边距 16px，无投影
export const Card: React.FC<{
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}> = ({ children, className = '', onClick }) => (
  <div
    onClick={onClick}
    className={`bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-[16px] ${
      onClick ? 'cursor-pointer card-hover pressable active:bg-[var(--surface-hover)]' : ''
    } ${className}`}
  >
    {children}
  </div>
);

// 统计页 2×5 数据格（3行结构）
export const StatGridCell: React.FC<{
  value: string | number;
  unit: string;
  icon: React.ReactNode;
  label: string;
  delta?: string;
  onClick?: () => void;
}> = ({ value, unit, icon, label, delta, onClick }) => (
  <div
    onClick={onClick}
    className={`min-w-0 ${onClick ? 'cursor-pointer hover:opacity-75 transition-opacity' : ''}`}
  >
    <div className="flex items-baseline gap-1 min-w-0">
      <span className="text-[28px] font-bold text-[var(--text-1)] leading-tight tabular-nums truncate">
        {value}
      </span>
      {unit && <span className="text-[13px] text-[var(--text-3)] shrink-0">{unit}</span>}
    </div>
    <div className="mt-1 flex items-center gap-1.5 text-[13px] text-[var(--text-3)]">
      <span className="text-[var(--text-3)] shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </div>
    {delta && <div className="mt-1 text-[12px] text-[var(--text-4)] tabular-nums">{delta}</div>}
  </div>
);

// 我的页四列图标网格分组
export interface IconGridItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  mutedText?: boolean;
  onClick: () => void;
}

export const IconGridGroup: React.FC<{
  title: string;
  items: IconGridItem[];
}> = ({ title, items }) => (
  <div>
    <h3 className="text-[13px] text-[var(--text-3)] text-left mt-[10px] mb-[8px] px-1 font-normal">
      {title}
    </h3>
    <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] overflow-hidden grid grid-cols-4">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={item.onClick}
          className="h-[84px] flex flex-col items-center justify-center gap-2 px-1 hover:bg-[var(--surface-hover)] active:bg-[var(--surface-2)] pressable"
        >
          <span className={item.mutedText ? 'text-[var(--text-3)]' : 'text-[var(--text-2)]'}>
            {item.icon}
          </span>
          <span
            className={`text-[12px] leading-none whitespace-nowrap ${
              item.mutedText ? 'text-[var(--text-3)]' : 'text-[var(--text-2)]'
            }`}
          >
            {item.label}
          </span>
        </button>
      ))}
    </div>
  </div>
);

// 多段等分控件（日 / 周 / 月 / 年 / 总 等，含弹簧滑动底块）
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (val: T) => void;
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );
  const count = Math.max(1, options.length);

  return (
    <div className="relative w-full h-[44px] bg-[var(--surface-2)] rounded-[12px] p-[4px]">
      <div
        aria-hidden="true"
        className="absolute top-[4px] bottom-[4px] rounded-[9px] bg-[var(--surface)] border border-[var(--border)] transition-transform duration-300"
        style={{
          width: `calc((100% - 8px) / ${count})`,
          transform: `translateX(${activeIdx * 100}%)`,
          transitionTimingFunction: 'var(--ease-spring)',
        }}
      />
      <div
        className="relative z-10 w-full h-full grid"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              className={`h-full rounded-[9px] text-[13px] transition-colors whitespace-nowrap pressable ${
                active
                  ? 'text-[var(--text-1)] font-semibold'
                  : 'text-[var(--text-3)] font-normal hover:text-[var(--text-2)]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// 底部抽屉面板
export const BottomSheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  maxHeightClass?: string;
}> = ({ open, onClose, title, headerRight, children, maxHeightClass = 'max-h-[85vh]' }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[75] flex items-end lg:items-center justify-center">
      <div
        className="fixed inset-0 bg-black/30 backdrop-blur-[2px] animate-backdrop-enter"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative w-full lg:max-w-[540px] bg-[var(--surface)] rounded-t-[16px] lg:rounded-[16px] border border-[var(--border)] flex flex-col overflow-hidden animate-sheet-enter ${maxHeightClass}`}
      >
        <div className="pt-2.5 pb-1 flex justify-center lg:hidden">
          <div className="w-[36px] h-[4px] rounded-full bg-[var(--border-deep)]" />
        </div>
        {(title || headerRight) && (
          <div className="px-4 py-3 border-b border-[var(--divider)] flex items-center justify-between gap-2">
            <h3 className="text-[17px] font-bold text-[var(--text-1)] truncate">{title}</h3>
            <div className="flex items-center gap-2 shrink-0">
              {headerRight}
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text-1)] pressable"
              >
                <X className="w-4 h-4 stroke-[1.5]" />
              </button>
            </div>
          </div>
        )}
        <div className="overflow-y-auto flex-1 p-4">{children}</div>
      </div>
    </div>
  );
};

// 应用内二次确认弹窗（严禁原生 alert/confirm）
export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/35 animate-backdrop-enter" onClick={onCancel} />
      <div
        role="alertdialog"
        aria-modal="true"
        className="relative w-full max-w-[340px] bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-5 animate-toast-enter"
      >
        <h3 className="text-[17px] font-bold text-[var(--text-1)]">{title}</h3>
        <p className="mt-2 text-[13px] text-[var(--text-3)] leading-relaxed">{description}</p>
        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="h-[42px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-hover)] pressable"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold hover:opacity-90 pressable"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

// 强调色 Toast（圆角 8px，底部居中，支持可选动作按钮）
export const ToastBanner: React.FC<{
  message: string | null;
  action?: { label: string; onClick: () => void } | null;
}> = ({ message, action }) => {
  if (!message) return null;
  return (
    <div className="fixed bottom-[calc(92px+env(safe-area-inset-bottom))] lg:bottom-8 left-1/2 -translate-x-1/2 z-[90] pointer-events-none">
      <div className="pointer-events-auto px-4 py-2.5 rounded-[8px] bg-[var(--ink)] text-[var(--on-ink)] text-[13px] max-w-[90vw] border border-[var(--border-deep)] animate-toast-enter flex items-center gap-3">
        <span className="truncate">{message}</span>
        {action && (
          <button
            type="button"
            onClick={action.onClick}
            className="shrink-0 font-semibold underline underline-offset-2 text-[var(--on-ink)] hover:opacity-80"
          >
            {action.label}
          </button>
        )}
      </div>
    </div>
  );
};

// 灰阶骨架屏
export const SkeletonCard: React.FC<{ lines?: number }> = ({ lines = 3 }) => (
  <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-3 animate-skeleton">
    <div className="h-4 w-24 bg-[var(--surface-2)] rounded" />
    {Array.from({ length: lines }).map((_, idx) => (
      <div
        key={idx}
        className="h-3 bg-[var(--surface-2)] rounded"
        style={{ width: `${90 - idx * 15}%` }}
      />
    ))}
  </div>
);

