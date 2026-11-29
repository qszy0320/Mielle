import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { AiPersonaMode, WorldBookInjectionSummary } from '../../types/models';
import { WORLDBOOK_DEPTH_LABEL } from '../../utils/worldbook';

interface WorldBookInjectionFooterProps {
  personaMode: AiPersonaMode;
  summary: WorldBookInjectionSummary;
  settingConflicts?: string[];
  compressedNotice?: string;
  compact?: boolean;
}


export const WorldBookInjectionFooter: React.FC<WorldBookInjectionFooterProps> = ({
  personaMode,
  summary,
  settingConflicts = [],
  compressedNotice,
  compact = false,
}) => {
  const [expanded, setExpanded] = useState(false);

  const hasDetails =
    summary.items.length > 0 ||
    settingConflicts.length > 0 ||
    (summary.droppedLowTitles && summary.droppedLowTitles.length > 0) ||
    (summary.trimmedMidTitles && summary.trimmedMidTitles.length > 0) ||
    Boolean(compressedNotice);

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left text-[11px] text-[#8C8C94] hover:text-[#111114] transition-colors py-0.5"
      >
        <span className="truncate tabular-nums">
          本次注入：世界书 {summary.worldBookCount} 本 · 条目 {summary.entryCount} 条（高{' '}
          {summary.highCount} / 中 {summary.midCount}）
          {settingConflicts.length > 0 ? ` · 冲突提示 ${settingConflicts.length}` : ''}
        </span>
        <span className="inline-flex items-center gap-0.5 shrink-0">
          <span>AI 设定：{personaMode}</span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="rounded-[10px] border border-[#ECECEF] bg-[#F5F5F6] p-2.5 space-y-2 text-[11px] text-[#55555E]">
          <div className="flex items-center justify-between">
            <span className="font-medium text-[#111114]">
              AI 基础设定：{personaMode}
            </span>
            <span className="text-[#8C8C94] tabular-nums">
              高 {summary.highCount} · 中 {summary.midCount} · 低 {summary.lowCount}
            </span>
          </div>

          {settingConflicts.length > 0 && (
            <div className="rounded-[8px] border border-[#DCDCE0] bg-white p-2 space-y-1">
              {settingConflicts.map((msg, i) => (
                <div key={i} className="text-[11px] text-[#111114] leading-snug">
                  {msg}
                </div>
              ))}
            </div>
          )}

          {summary.items.length === 0 ? (
            <div className="text-[#8C8C94]">本次未命中任何世界书条目</div>
          ) : (
            <div className="space-y-1 max-h-[140px] overflow-y-auto pr-0.5">
              {summary.items.map((item) => (
                <div
                  key={`${item.worldBookId}-${item.entryId}`}
                  className="flex items-start justify-between gap-2 py-0.5 border-b border-[#ECECEF] last:border-b-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {item.depth === 'high' && (
                        <span
                          className="w-[6px] h-[6px] rounded-full bg-[#111114] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span className="text-[#111114] font-medium truncate">
                        {item.worldBookName} · {item.entryTitle}
                      </span>
                    </div>
                    {item.trigger === 'keyword' && item.matchedKeywords.length > 0 && (
                      <div className="text-[10px] text-[#8C8C94] truncate mt-0.5">
                        匹配关键词：{item.matchedKeywords.join('、')}
                      </div>
                    )}
                  </div>
                  <span className="px-1.5 py-0.5 rounded bg-white border border-[#ECECEF] text-[10px] text-[#55555E] shrink-0">
                    {WORLDBOOK_DEPTH_LABEL[item.depth]} ·{' '}
                    {item.trigger === 'always' ? '常驻' : '关键词'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {(compressedNotice ||
            (summary.droppedLowTitles && summary.droppedLowTitles.length > 0) ||
            (summary.trimmedMidTitles && summary.trimmedMidTitles.length > 0)) && (
            <div className="text-[10px] text-[#8C8C94] leading-relaxed border-t border-[#ECECEF] pt-1.5 space-y-0.5">
              {compressedNotice && <div>上下文裁剪：{compressedNotice}</div>}
              {summary.droppedLowTitles && summary.droppedLowTitles.length > 0 && (
                <div>已省略低深度条目：{summary.droppedLowTitles.join('、')}</div>
              )}
              {summary.trimmedMidTitles && summary.trimmedMidTitles.length > 0 && (
                <div>已截断中深度尾部：{summary.trimmedMidTitles.join('、')}</div>
              )}
            </div>
          )}

          {!hasDetails && (
            <div className="text-[10px] text-[#8C8C94]">当前上下文配置正常，无额外裁剪或冲突。</div>
          )}
        </div>
      )}
    </div>
  );
};
