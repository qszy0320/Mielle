import React, { useMemo, useState } from 'react';
import { Check, Lock, Search } from 'lucide-react';
import { BottomSheet } from '../ui/CommonUI';
import { WorldBook } from '../../types/models';
import { getWorldBookDepthStats, sortWorldBooks } from '../../utils/worldbook';

interface WorldBookPickerSheetProps {
  open: boolean;
  onClose: () => void;
  worldBooks: WorldBook[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  onManageWorldBooks?: () => void;
}

export const WorldBookPickerSheet: React.FC<WorldBookPickerSheetProps> = ({
  open,
  onClose,
  worldBooks,
  selectedIds,
  onChange,
  onManageWorldBooks,
}) => {
  const [query, setQuery] = useState('');

  const sorted = useMemo(() => sortWorldBooks(worldBooks), [worldBooks]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (wb) =>
        wb.name.toLowerCase().includes(q) ||
        (wb.description || '').toLowerCase().includes(q) ||
        wb.entries.some((e) => e.title.toLowerCase().includes(q))
    );
  }, [sorted, query]);

  const nonGlobalIds = useMemo(
    () => sorted.filter((w) => !w.isGlobal).map((w) => w.id),
    [sorted]
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const allNonGlobalSelected =
    nonGlobalIds.length > 0 && nonGlobalIds.every((id) => selectedSet.has(id));

  const toggleItem = (wb: WorldBook) => {
    if (wb.isGlobal) return;
    if (selectedSet.has(wb.id)) {
      onChange(selectedIds.filter((id) => id !== wb.id));
    } else {
      onChange([...selectedIds, wb.id]);
    }
  };

  const handleToggleAll = () => {
    if (allNonGlobalSelected) {
      onChange([]);
    } else {
      onChange(nonGlobalIds);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="选择关联世界书"
      headerRight={
        onManageWorldBooks ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onManageWorldBooks();
            }}
            className="text-[13px] font-medium text-[var(--text-2)] hover:text-[var(--text-1)] px-2 py-1"
          >
            管理世界书 ›
          </button>
        ) : undefined
      }
    >
      <div className="space-y-3 pb-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索世界书名称或条目..."
              className="w-full h-[38px] pl-9 pr-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text-1)] placeholder:text-[var(--text-4)] outline-none focus:border-[var(--border-deep)]"
            />
          </div>
          {nonGlobalIds.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAll}
              className="h-[38px] px-3 rounded-[10px] border border-[var(--border)] bg-[var(--surface)] text-[12px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-hover)] shrink-0"
            >
              {allNonGlobalSelected ? '全不选' : '全选'}
            </button>
          )}
        </div>

        {sorted.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-[13px] text-[var(--text-3)]">还没有创建任何世界书</p>
            {onManageWorldBooks && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onManageWorldBooks();
                }}
                className="px-4 h-[38px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
              >
                前往创建世界书
              </button>
            )}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-3)]">
            未找到匹配的世界书
          </div>
        ) : (
          <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
            {filtered.map((wb) => {
              const checked = wb.isGlobal || selectedSet.has(wb.id);
              const stats = getWorldBookDepthStats(wb);
              return (
                <button
                  key={wb.id}
                  type="button"
                  onClick={() => toggleItem(wb)}
                  disabled={wb.isGlobal}
                  className={`w-full text-left rounded-[12px] border p-3 flex items-start gap-3 transition-colors ${
                    wb.isGlobal
                      ? 'bg-[var(--surface-2)]/70 border-[var(--border)] cursor-default'
                      : checked
                      ? 'bg-[var(--surface)] border-[var(--ink)]'
                      : 'bg-[var(--surface)] border-[var(--border)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <div
                    className={`mt-0.5 w-[18px] h-[18px] rounded-[5px] border flex items-center justify-center shrink-0 ${
                      wb.isGlobal
                        ? 'bg-[#8C8C94] border-[#8C8C94] text-white'
                        : checked
                        ? 'bg-[var(--ink)] border-[var(--ink)] text-[var(--on-ink)]'
                        : 'border-[var(--border-deep)] bg-[var(--surface)]'
                    }`}
                  >
                    {wb.isGlobal ? (
                      <Lock className="w-3 h-3 stroke-[2.2]" />
                    ) : checked ? (
                      <Check className="w-3 h-3 stroke-[2.5]" />
                    ) : null}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[14px] font-semibold text-[var(--text-1)] truncate">
                        {wb.name}
                      </span>
                      {wb.isGlobal && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#F0F0F2] text-[#55555E] text-[10px] font-medium shrink-0">
                          全局必读
                        </span>
                      )}
                      <span className="ml-auto text-[11px] text-[#B4B4BA] tabular-nums shrink-0">
                        {wb.entries.length} 条
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#8C8C94] truncate">
                      {wb.description?.trim() || `高 ${stats.high} · 中 ${stats.mid} · 低 ${stats.low}`}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full h-[42px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
        >
          完成
        </button>
      </div>
    </BottomSheet>
  );
};
