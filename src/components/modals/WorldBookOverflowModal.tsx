import React from 'react';
import { ChevronRight } from 'lucide-react';
import { HighWorldBookOverflowItem } from '../../services/contextBuilder';
import { BottomSheet } from '../ui/CommonUI';

interface WorldBookOverflowModalProps {
  open: boolean;
  items: HighWorldBookOverflowItem[];
  onClose: () => void;
  onJumpToEntry?: (worldBookId: string, entryId: string) => void;
}

export const WorldBookOverflowModal: React.FC<WorldBookOverflowModalProps> = ({
  open,
  items,
  onClose,
  onJumpToEntry,
}) => {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="高深度世界书超出上下文上限"
    >
      <div className="space-y-4 pb-2">
        <p className="text-[13px] text-[var(--text-2)] leading-relaxed">
          「AI 基础设定」与以下「高深度」世界书条目合计已超出当前上下文窗口上限，无法继续生成。请点击对应条目精简内容，或将部分条目的深度调整为「中」或「低」：
        </p>

        <div className="space-y-2">
          {items.map((item) => (
            <button
              key={`${item.worldBookId}-${item.entryId}`}
              type="button"
              onClick={() => {
                onClose();
                onJumpToEntry?.(item.worldBookId, item.entryId);
              }}
              className="w-full p-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] flex items-center justify-between gap-2 text-left pressable"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-[6px] h-[6px] rounded-full bg-[#111114] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="text-[14px] font-semibold text-[var(--text-1)] truncate">
                    {item.entryTitle}
                  </span>
                </div>
                <div className="text-[12px] text-[var(--text-3)] truncate mt-0.5 pl-3">
                  所属世界书：{item.worldBookName}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0 text-[12px] text-[var(--text-2)] tabular-nums">
                <span>{item.charCount.toLocaleString('zh-CN')} 字</span>
                <ChevronRight className="w-4 h-4 text-[var(--text-4)]" />
              </div>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold pressable"
        >
          返回修改
        </button>
      </div>
    </BottomSheet>
  );
};
