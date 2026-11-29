import React from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  secondaryAction?: { label: string; onClick: () => void };
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确定',
  cancelLabel = '取消',
  secondaryAction,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <div
        onClick={onCancel}
        className="fixed inset-0 bg-black/30 animate-backdrop-in"
      />
      <div
        role="alertdialog"
        aria-modal="true"
        className="relative w-full max-w-sm rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-5 animate-toast-in"
      >
        <h3 className="text-[16px] font-semibold text-[var(--text-l3)]">{title}</h3>
        <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-[var(--text-l4)]">
          {description}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="pressable min-h-[38px] rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-4 text-[13px] font-medium text-[var(--text-l4)] hover:bg-[var(--bg-l1-active)]"
          >
            {cancelLabel}
          </button>
          {secondaryAction && (
            <button
              type="button"
              onClick={secondaryAction.onClick}
              className="pressable min-h-[38px] rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4 text-[13px] font-medium text-[var(--text-l3)]"
            >
              {secondaryAction.label}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className={`pressable min-h-[38px] rounded-[10px] px-4 text-[13px] font-medium ${
              danger
                ? 'bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                : 'bg-[var(--ink-black)] text-[var(--bg-canvas)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
