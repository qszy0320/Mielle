import React, { useState } from 'react';
import { ArrowLeft, RefreshCw, Sparkles, X } from 'lucide-react';
import { SegCommentSettings } from '../../types/models';
import { SEG_COMMENT_PROMPT_EXAMPLES } from '../../utils/segComments';
import { ConfirmDialog } from '../ui/CommonUI';
import { Switch } from '../ui/Switch';

interface SegCommentsSettingsViewProps {
  open: boolean;
  onClose: () => void;
  settings: SegCommentSettings;
  onUpdateSettings: (patch: Partial<SegCommentSettings>) => void;
  hasActiveChapterComments: boolean;
  activeChapterTitle: string;
  onClearActiveChapter: () => Promise<void>;
  lastError?: string | null;
  isGenerating?: boolean;
  onRetryActiveChapter?: () => void;
  onToast: (msg: string) => void;
}

export const SegCommentsSettingsView: React.FC<SegCommentsSettingsViewProps> = ({
  open,
  onClose,
  settings,
  onUpdateSettings,
  hasActiveChapterComments,
  activeChapterTitle,
  onClearActiveChapter,
  lastError,
  isGenerating = false,
  onRetryActiveChapter,
  onToast,
}) => {
  const [examplesOpen, setExamplesOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[84] bg-[#FFFFFF] text-[#111114] flex flex-col h-[100dvh] overflow-hidden">
      {/* 顶栏 */}
      <header className="flex-none h-[56px] px-3 border-b border-[#ECECEF] bg-[#FFFFFF] flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onClose}
          aria-label="返回"
          className="w-10 h-10 rounded-full flex items-center justify-center text-[#111114] hover:bg-[#F5F5F6]"
        >
          <ArrowLeft className="w-[20px] h-[20px] stroke-[1.75]" />
        </button>

        <h1 className="text-[17px] font-semibold text-[#111114]">段评</h1>

        <button
          type="button"
          disabled={!hasActiveChapterComments}
          onClick={() => setClearConfirmOpen(true)}
          className={`px-2 h-9 text-[13px] font-medium whitespace-nowrap ${
            hasActiveChapterComments
              ? 'text-[#111114] hover:opacity-75'
              : 'text-[#B4B4BA] cursor-not-allowed'
          }`}
        >
          清除本章段评
        </button>
      </header>

      {/* 主表单区 */}
      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
        <div className="max-w-[600px] mx-auto px-4 py-5 pb-[calc(32px+env(safe-area-inset-bottom))] space-y-5">
          {/* 总开关 */}
          <section className="rounded-[16px] border border-[#ECECEF] bg-[#FFFFFF] p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[#111114]">开启段评</div>
              <div className="mt-0.5 text-[12px] text-[#8C8C94]">
                开启后，阅读章节时在部分段落末尾显示虚拟读者点评胶囊
              </div>
            </div>
            <Switch
              checked={settings.enabled}
              onChange={(next) => onUpdateSettings({ enabled: next })}
              ariaLabel="开启段评"
            />
          </section>

          {/* 失败状态条（若本章生成失败） */}
          {settings.enabled && lastError && (
            <section className="rounded-[14px] border border-[#E5E5E7] bg-[#F5F5F6] px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0 text-[12px] text-[#55555E] leading-relaxed">
                上次生成失败：{lastError}
              </div>
              {onRetryActiveChapter && (
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={onRetryActiveChapter}
                  className="shrink-0 h-[30px] px-3 rounded-full bg-[#111114] text-white text-[12px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isGenerating ? 'animate-spin' : ''}`} />
                  <span>{isGenerating ? '生成中' : '重试'}</span>
                </button>
              )}
            </section>
          )}

          {/* 受总开关控制的全部子选项 */}
          <div
            className={`space-y-4 transition-opacity duration-200 ${
              settings.enabled ? 'opacity-100' : 'opacity-45 pointer-events-none'
            }`}
          >
            {/* 数量与人数滑块 */}
            <section className="rounded-[16px] border border-[#ECECEF] bg-[#FFFFFF] p-4 space-y-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-medium text-[#111114]">每章段评数量</span>
                  <span className="px-2 py-0.5 rounded-full bg-[#F5F5F6] text-[12px] font-semibold text-[#111114] tabular-nums">
                    {settings.perChapter} 条
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={settings.perChapter}
                  onChange={(e) => onUpdateSettings({ perChapter: Number(e.target.value) })}
                  className="mg-slider"
                />
                <p className="text-[12px] text-[#8C8C94]">
                  平均分散在段落末尾，建议 3–6 条
                </p>
              </div>

              <div className="pt-4 border-t border-[#F0F0F1] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-medium text-[#111114]">每条段评人数</span>
                  <span className="px-2 py-0.5 rounded-full bg-[#F5F5F6] text-[12px] font-semibold text-[#111114] tabular-nums">
                    {settings.perThread} 人
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={5}
                  step={1}
                  value={settings.perThread}
                  onChange={(e) => onUpdateSettings({ perThread: Number(e.target.value) })}
                  className="mg-slider"
                />
              </div>
            </section>

            {/* 自由设定：这些人会说些什么 */}
            <section className="rounded-[16px] border border-[#ECECEF] bg-[#FFFFFF] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-[14px] font-medium text-[#111114]">
                  这些人会说些什么
                </label>
                <button
                  type="button"
                  onClick={() => setExamplesOpen(true)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#55555E] hover:text-[#111114]"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>查看示例</span>
                </button>
              </div>
              <textarea
                rows={6}
                value={settings.freeform}
                onChange={(e) => onUpdateSettings({ freeform: e.target.value })}
                placeholder="可自由描述读者群像、语气、偏好、梗或吐槽方向。例如：像追更的读者在讨论剧情，语气轻松日常，喜欢给男主起外号，会偶尔吐槽反派智商不在线，不剧透后续内容……"
                className="w-full p-3 rounded-[12px] border border-[#ECECEF] bg-[#F5F5F6] text-[13px] leading-[1.65] text-[#111114] placeholder:text-[#8C8C94] resize-y"
              />
            </section>

            {/* 世界书参考 / 点赞数 / 静默模式 */}
            <section className="rounded-[16px] border border-[#ECECEF] bg-[#FFFFFF] divide-y divide-[#F0F0F1]">
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[#111114]">段评参考世界书</div>
                  <div className="mt-0.5 text-[12px] text-[#8C8C94]">
                    开启后，评论者了解作品基础设定与世界观专有名词，不会说外行话
                  </div>
                </div>
                <Switch
                  checked={settings.useWorldbook}
                  onChange={(next) => onUpdateSettings({ useWorldbook: next })}
                  ariaLabel="段评参考世界书"
                />
              </div>

              <div className="p-4 flex items-center justify-between gap-3">
                <div className="text-[14px] font-medium text-[#111114]">显示点赞数</div>
                <Switch
                  checked={settings.showLikes}
                  onChange={(next) => onUpdateSettings({ showLikes: next })}
                  ariaLabel="显示点赞数"
                />
              </div>

              <div className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[#111114]">
                    生成时静默进行，不打断阅读
                  </div>
                  <div className="mt-0.5 text-[12px] text-[#8C8C94]">
                    关闭后，开始与完成生成时将在底部弹出轻提示
                  </div>
                </div>
                <Switch
                  checked={settings.silent}
                  onChange={(next) => onUpdateSettings({ silent: next })}
                  ariaLabel="静默生成段评"
                />
              </div>
            </section>
          </div>

          <p className="px-1 text-[12px] text-[#8C8C94] leading-relaxed">
            开启后，每次进入未生成过段评的章节会自动调用一次 AI 接口，请注意额度消耗。
          </p>
        </div>
      </main>

      {/* 示例模板选择弹层 */}
      {examplesOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-end lg:items-center justify-center"
          onClick={() => setExamplesOpen(false)}
        >
          <div className="fixed inset-0 bg-black/30 animate-backdrop-enter" />
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full lg:max-w-[440px] bg-[#FFFFFF] rounded-t-[16px] lg:rounded-[16px] border border-[#ECECEF] p-4 pb-[calc(16px+env(safe-area-inset-bottom))] space-y-3 animate-sheet-enter"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[#111114]">读者群像风格示例</h3>
              <button
                type="button"
                onClick={() => setExamplesOpen(false)}
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#8C8C94] hover:bg-[#F5F5F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 max-h-[55vh] overflow-y-auto">
              {SEG_COMMENT_PROMPT_EXAMPLES.map((ex) => (
                <button
                  key={ex.title}
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ freeform: ex.prompt });
                    setExamplesOpen(false);
                    onToast(`已填入「${ex.title}」`);
                  }}
                  className="w-full text-left p-3 rounded-[12px] border border-[#ECECEF] bg-[#F5F5F6] hover:bg-[#EDEDEF] space-y-1 transition-colors"
                >
                  <div className="text-[13px] font-semibold text-[#111114]">{ex.title}</div>
                  <div className="text-[12px] text-[#55555E] leading-relaxed">{ex.prompt}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={clearConfirmOpen}
        title="清除本章段评？"
        description={`将删除《${activeChapterTitle || '当前章'}》已保存的全部段落评论，下次进入且开启段评时会重新生成。`}
        confirmLabel="确认清除"
        cancelLabel="取消"
        onConfirm={async () => {
          setClearConfirmOpen(false);
          await onClearActiveChapter();
          onToast('已清除本章段评');
        }}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
};
