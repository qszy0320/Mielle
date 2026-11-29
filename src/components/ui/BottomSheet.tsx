import React, { useEffect, useState } from 'react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  rightAction?: React.ReactNode;
  maxHeightClass?: string;
  children: React.ReactNode;
  zIndexClass?: string;
}

export function BottomSheet({
  open,
  onClose,
  title,
  rightAction,
  maxHeightClass = 'max-h-[85vh]',
  children,
  zIndexClass = 'z-50',
}: BottomSheetProps) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
    } else if (rendered) {
      setClosing(true);
      const timer = setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 240);
      return () => clearTimeout(timer);
    }
  }, [open, rendered]);

  if (!rendered) return null;

  return (
    <div className={`fixed inset-0 ${zIndexClass} flex items-end justify-center sm:items-center sm:p-4`}>
      <div
        onClick={onClose}
        className={`fixed inset-0 bg-black transition-opacity duration-200 ${
          closing ? 'opacity-0' : 'animate-backdrop-in opacity-30'
        }`}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative w-full sm:max-w-lg ${maxHeightClass} flex flex-col overflow-hidden rounded-t-[16px] sm:rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] ${
          closing ? 'animate-sheet-out' : 'animate-sheet-in'
        }`}
      >
        <div className="flex shrink-0 flex-col items-center pt-2.5 pb-1">
          <div className="h-1 w-9 rounded-full bg-[var(--border-l2)]" />
        </div>
        {(title || rightAction) && (
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-l2)] px-4 pb-3 pt-1">
            <h3 className="text-[17px] font-semibold text-[var(--text-l3)]">
              {title}
            </h3>
            {rightAction ? <div>{rightAction}</div> : <div />}
          </div>
        )}
        <div className="flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
