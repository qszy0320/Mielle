import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { CoverItem } from '../../types/mielle';
import { BottomSheet } from '../ui/BottomSheet';

interface CoverGalleryPickerSheetProps {
  open: boolean;
  onClose: () => void;
  covers: CoverItem[];
  selectedCoverId?: string;
  grayscaleCovers?: boolean;
  onConfirm: (coverId: string) => void;
  onManageGallery: () => void;
}

export function CoverGalleryPickerSheet({
  open,
  onClose,
  covers,
  selectedCoverId,
  grayscaleCovers = false,
  onConfirm,
  onManageGallery,
}: CoverGalleryPickerSheetProps) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<'all' | 'preset' | 'mine'>('all');
  const [pickedId, setPickedId] = useState<string | undefined>(selectedCoverId);

  React.useEffect(() => {
    if (open) {
      setPickedId(selectedCoverId);
    }
  }, [open, selectedCoverId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return covers.filter((c) => {
      if (group !== 'all' && c.group !== group) return false;
      if (q && !c.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [covers, group, query]);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="选择封面"
      rightAction={
        <button
          type="button"
          onClick={() => {
            onClose();
            onManageGallery();
          }}
          className="text-pressable text-[13px] font-medium text-[var(--text-l4)] hover:text-[var(--text-l3)]"
        >
          管理图集 ›
        </button>
      }
    >
      <div className="flex flex-col p-4 pb-6">
        {/* Search + Group Filter */}
        <div className="flex flex-col gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-subtle)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索封面名称…"
              className="h-9 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] pl-9 pr-3 text-[13px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
            />
          </div>

          <div className="flex items-center gap-2">
            {(
              [
                ['all', '全部'],
                ['preset', '预置'],
                ['mine', '我的'],
              ] as const
            ).map(([g, label]) => (
              <button
                key={g}
                type="button"
                onClick={() => setGroup(g)}
                className={`pressable rounded-full border px-3 py-1 text-[12px] font-medium ${
                  group === g
                    ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                    : 'border-[var(--border-l2)] bg-[var(--bg-l1)] text-[var(--text-l4)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 3-Column Grid */}
        {covers.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-[13px] text-[var(--text-muted)]">图集为空</p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onManageGallery();
              }}
              className="pressable mt-3 rounded-[10px] bg-[var(--ink-black)] px-4 py-2 text-[13px] font-medium text-[var(--bg-canvas)]"
            >
              图集为空，去添加封面
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-[var(--text-muted)]">
            没有匹配的封面
          </div>
        ) : (
          <div className="mt-4 grid max-h-[46vh] grid-cols-3 gap-3 overflow-y-auto pr-0.5">
            {filtered.map((cover) => {
              const selected = pickedId === cover.id;
              return (
                <button
                  key={cover.id}
                  type="button"
                  onClick={() => setPickedId(cover.id)}
                  className="pressable group relative text-left"
                >
                  <div
                    className={`relative aspect-[3/4] w-full overflow-hidden rounded-[6px] bg-[var(--bg-l1)] transition-all duration-[180ms] ${
                      selected
                        ? 'border-2 border-[var(--text-l3)]'
                        : 'border border-[var(--border-l2)]'
                    }`}
                  >
                    <img
                      src={cover.dataUrl}
                      alt={cover.name}
                      referrerPolicy="no-referrer"
                      className={`h-full w-full object-cover ${
                        grayscaleCovers ? 'grayscale' : ''
                      }`}
                    />
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="animate-check-pop absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-[var(--ink-black)] ring-2 ring-[var(--bg-canvas)]"
                      />
                    )}
                  </div>
                  <div className="mt-1 truncate text-[11px] text-[var(--text-l4)]">
                    {cover.name}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Bottom Confirm */}
        {covers.length > 0 && (
          <button
            type="button"
            disabled={!pickedId}
            onClick={() => {
              if (pickedId) {
                onConfirm(pickedId);
                onClose();
              }
            }}
            className="pressable mt-4 h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)] disabled:opacity-40"
          >
            确定
          </button>
        )}
      </div>
    </BottomSheet>
  );
}
