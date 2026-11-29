import React, { useMemo, useState } from 'react';
import { Copy, Loader2, MoreHorizontal, RefreshCw, ThumbsUp, X } from 'lucide-react';
import { SegCommentItem, SegCommentThread } from '../../types/models';
import { formatRelativeCommentTime, hashNickname } from '../../utils/segComments';

interface SegCommentSheetProps {
  open: boolean;
  onClose: () => void;
  thread: SegCommentThread | null;
  paragraphQuote: string;
  showLikes: boolean;
  isDark: boolean;
  regenerating: boolean;
  onToggleLike: (paragraphIndex: number, commentId: string) => void;
  onRegenerateParagraph: (paragraphIndex: number) => void;
  onToast: (msg: string) => void;
}

const GrayscaleAvatar: React.FC<{ nick: string; isDark: boolean }> = ({ nick, isDark }) => {
  const hash = useMemo(() => hashNickname(nick || 'reader'), [nick]);
  const pattern = hash % 5;
  const bg = isDark ? '#252529' : '#F2F2F4';
  const fg1 = isDark ? '#B4B4BA' : '#141416';
  const fg2 = isDark ? '#6E6E76' : '#8C8C94';
  const fg3 = isDark ? '#3A3A40' : '#D5D5D8';

  return (
    <svg
      viewBox="0 0 36 36"
      className="w-[36px] h-[36px] rounded-full shrink-0 border"
      style={{
        backgroundColor: bg,
        borderColor: isDark ? '#323236' : '#E5E5E7',
      }}
      aria-hidden="true"
    >
      {pattern === 0 && (
        <>
          <circle cx="18" cy="18" r="11" fill="none" stroke={fg2} strokeWidth="1.2" />
          <circle cx="18" cy="18" r="5" fill={fg1} opacity="0.82" />
          <line x1="4" y1="18" x2="32" y2="18" stroke={fg3} strokeWidth="1" />
        </>
      )}
      {pattern === 1 && (
        <>
          <rect x="8" y="8" width="20" height="20" rx="3" fill="none" stroke={fg2} strokeWidth="1.2" />
          <path d="M8 28 L28 8" stroke={fg1} strokeWidth="1.3" opacity="0.8" />
          <circle cx="14" cy="14" r="2.2" fill={fg1} opacity="0.7" />
        </>
      )}
      {pattern === 2 && (
        <>
          <path d="M18 4 A14 14 0 0 1 18 32 Z" fill={fg3} />
          <circle cx="18" cy="18" r="7" fill="none" stroke={fg1} strokeWidth="1.3" opacity="0.85" />
          <circle cx="18" cy="18" r="2" fill={fg1} />
        </>
      )}
      {pattern === 3 && (
        <>
          <line x1="6" y1="12" x2="30" y2="12" stroke={fg3} strokeWidth="1.4" />
          <line x1="6" y1="18" x2="30" y2="18" stroke={fg2} strokeWidth="1.4" />
          <line x1="6" y1="24" x2="30" y2="24" stroke={fg1} strokeWidth="1.4" opacity="0.78" />
        </>
      )}
      {pattern === 4 && (
        <>
          <polygon points="18,7 28,26 8,26" fill="none" stroke={fg1} strokeWidth="1.3" opacity="0.82" />
          <circle cx="18" cy="20" r="3" fill={fg2} />
        </>
      )}
    </svg>
  );
};

export const SegCommentSheet: React.FC<SegCommentSheetProps> = ({
  open,
  onClose,
  thread,
  paragraphQuote,
  showLikes,
  isDark,
  regenerating,
  onToggleLike,
  onRegenerateParagraph,
  onToast,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);

  if (!open || !thread) return null;

  const surfaceBg = isDark ? '#18181C' : '#FFFFFF';
  const quoteBg = isDark ? '#222227' : '#F5F5F6';
  const borderCol = isDark ? '#2C2C32' : '#ECECEF';
  const textPrimary = isDark ? '#E1E1E4' : '#111114';
  const textSecondary = isDark ? '#B4B4BA' : '#55555E';
  const textMuted = isDark ? '#787882' : '#8C8C94';

  const handleCopyAll = async () => {
    setMenuOpen(false);
    const lines = [
      `「${paragraphQuote}」`,
      ...thread.comments.map((c) => `${c.nick}：${c.content}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      onToast('已复制本段全部评论');
    } catch {
      onToast('复制失败');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[82] flex items-end justify-center"
      onClick={() => {
        setMenuOpen(false);
        onClose();
      }}
    >
      <div className="fixed inset-0 bg-black/35 animate-backdrop-enter" />

      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: surfaceBg,
          borderColor: borderCol,
          color: textPrimary,
        }}
        className="relative w-full max-w-[640px] h-[65vh] rounded-t-[16px] border-t flex flex-col overflow-hidden animate-sheet-enter"
      >
        {/* 顶栏 */}
        <div
          style={{ borderColor: borderCol }}
          className="flex-none h-[52px] px-4 border-b flex items-center justify-between gap-2 relative"
        >
          <span className="text-[15px] font-semibold tabular-nums">
            第 {thread.paragraph} 段
          </span>

          <div className="flex items-center gap-2">
            <span style={{ color: textMuted }} className="text-[12px] tabular-nums">
              {thread.comments.length} 条评论
            </span>

            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="段评更多操作"
              style={{ color: textSecondary }}
              className="w-8 h-8 rounded-full flex items-center justify-center hover:opacity-80"
            >
              {regenerating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <MoreHorizontal className="w-4 h-4" />
              )}
            </button>
          </div>

          {menuOpen && (
            <div
              style={{
                backgroundColor: isDark ? '#232328' : '#FFFFFF',
                borderColor: borderCol,
                color: textPrimary,
              }}
              className="absolute right-4 top-[48px] z-20 w-[148px] rounded-[12px] border py-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.14)]"
            >
              <button
                type="button"
                disabled={regenerating}
                onClick={() => {
                  setMenuOpen(false);
                  onRegenerateParagraph(thread.paragraph);
                }}
                className="w-full px-3.5 py-2 text-left text-[13px] flex items-center gap-2 hover:opacity-80 disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>重新生成本段</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyAll()}
                className="w-full px-3.5 py-2 text-left text-[13px] flex items-center gap-2 hover:opacity-80"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>复制全部</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onClose();
                }}
                style={{ color: textMuted }}
                className="w-full px-3.5 py-2 text-left text-[13px] flex items-center gap-2 hover:opacity-80"
              >
                <X className="w-3.5 h-3.5" />
                <span>关闭</span>
              </button>
            </div>
          )}
        </div>

        {/* 原文引用卡片 + 评论列表 */}
        <div
          onClick={() => {
            if (menuOpen) setMenuOpen(false);
          }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] px-4 py-3.5 space-y-4"
        >
          <div
            style={{ backgroundColor: quoteBg, borderColor: borderCol, color: textSecondary }}
            className="rounded-[10px] border px-3 py-2.5 text-[13px] leading-[1.6] line-clamp-3"
          >
            {paragraphQuote}
          </div>

          <div className="divide-y" style={{ borderColor: borderCol }}>
            {thread.comments.map((item: SegCommentItem, idx: number) => {
              const cid = item.id || `${thread.paragraph}_${idx}`;
              return (
              <div
                key={cid}
                style={{ borderColor: borderCol }}
                className="py-3.5 first:pt-1 flex items-start gap-3"
              >
                <GrayscaleAvatar nick={item.nick} isDark={isDark} />

                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-semibold truncate" style={{ color: textPrimary }}>
                    {item.nick}
                  </div>
                  <p
                    className="mt-1 text-[14px] leading-[1.7] break-words line-clamp-5"
                    style={{ color: textPrimary }}
                  >
                    {item.content}
                  </p>

                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span style={{ color: textMuted }} className="text-[11px]">
                      {formatRelativeCommentTime(item.createdAt)}
                    </span>

                    {showLikes && (
                      <button
                        type="button"
                        onClick={() => onToggleLike(thread.paragraph, cid)}
                        style={{
                          color: item.likedByMe ? textPrimary : textMuted,
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 -mr-2 rounded-full text-[11px] tabular-nums hover:opacity-80 pressable"
                        aria-label="点赞"
                      >
                        <ThumbsUp
                          className="w-[13px] h-[13px]"
                          strokeWidth={item.likedByMe ? 2.1 : 1.6}
                        />
                        <span>{item.likes}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        </div>

        {/* 底部标识 */}
        <div
          style={{ borderColor: borderCol, color: textMuted }}
          className="flex-none py-2.5 pb-[calc(10px+env(safe-area-inset-bottom))] border-t text-center text-[11px]"
        >
          本地生成 · 虚构评论
        </div>
      </div>
    </div>
  );
};
