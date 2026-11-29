import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Braces, Info, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { BottomSheet, ConfirmDialog } from '../components/ui/CommonUI';
import { Switch } from '../components/ui/Switch';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import {
  AI_PERSONA_VARIABLES,
  DEFAULT_AI_PERSONA_TEXT,
  estimatePersonaTokens,
} from '../utils/aiPersona';

interface AiPersonaViewProps {
  onBack: () => void;
}

export const AiPersonaView: React.FC<AiPersonaViewProps> = ({ onBack }) => {
  const { aiPersona, saveAiPersona, resetAiPersonaWithUndo, showToast } = useApp();

  const [text, setText] = useState(aiPersona.text);
  const [enabled, setEnabled] = useState(aiPersona.enabled);
  const [fullscreen, setFullscreen] = useState(false);
  const [varPickerOpen, setVarPickerOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setText(aiPersona.text);
    setEnabled(aiPersona.enabled);
  }, [aiPersona]);

  const isDirty = text !== aiPersona.text || enabled !== aiPersona.enabled;
  const approxTokens = useMemo(() => estimatePersonaTokens(text), [text]);

  const handleSave = async () => {
    const cleanText = text.trim() || DEFAULT_AI_PERSONA_TEXT;
    const isDefault = cleanText === DEFAULT_AI_PERSONA_TEXT.trim();
    await saveAiPersona({
      id: 'aiPersona',
      text: cleanText,
      enabled,
      isDefault,
      updatedAt: Date.now(),
    });
    if (enabled && cleanText.length > 3000) {
      showToast('已保存（提示：超过 3000 字，可能占用较多上下文窗口）', { durationMs: 3600 });
    } else {
      showToast('已保存 AI 基础设定');
    }
  };

  const insertVariableAtCursor = (token: string) => {
    const el = textareaRef.current;
    if (!el) {
      setText((prev) => `${prev}${token}`);
      setVarPickerOpen(false);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + token + text.slice(end);
    setText(next);
    setVarPickerOpen(false);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] flex flex-col">
      <SubPageTopBar
        title="AI 基础设定"
        onBack={() => {
          if (isDirty) setConfirmLeaveOpen(true);
          else onBack();
        }}
        rightAction="custom"
        rightNode={
          <button
            type="button"
            disabled={!isDirty}
            onClick={() => void handleSave()}
            className={`px-3.5 h-[32px] rounded-full text-[13px] font-semibold transition-colors ${
              isDirty
                ? 'bg-[#111114] text-white pressable'
                : 'bg-[#F0F0F2] text-[#B4B4BA] cursor-not-allowed'
            }`}
          >
            保存
          </button>
        }
      />

      <main className="flex-1 px-4 py-4 max-w-2xl mx-auto w-full pb-28 space-y-4">
        {/* 说明卡 */}
        <section className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] p-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-1)]">
            <Info className="w-4 h-4 stroke-[1.5] text-[#55555E]" />
            <span>这是什么</span>
          </div>
          <p className="mt-2 text-[13px] text-[#55555E] leading-relaxed">
            AI 基础设定是发送给模型的最顶层系统指令（System Prompt），优先级高于世界书、作品设定集与角色卡。你可以在这里定义文风总纲、叙事纪律与输出格式边界。
          </p>
        </section>

        {/* 启用开关 */}
        <section className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-medium text-[var(--text-1)]">启用自定义设定</div>
              {!enabled && (
                <p className="mt-1 text-[12px] text-[#8C8C94]">
                  已关闭，将使用内置的最简写作指令
                </p>
              )}
            </div>
            <Switch checked={enabled} onChange={setEnabled} ariaLabel="启用自定义设定" />
          </div>
        </section>

        {/* 文本编辑区 */}
        <section className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] p-4 space-y-3">
          <div className="relative">
            <textarea
              ref={textareaRef}
              value={text}
              disabled={!enabled}
              onChange={(e) => setText(e.target.value)}
              placeholder="输入全局系统提示词..."
              className={`w-full min-h-[420px] p-3.5 pr-10 rounded-[12px] border border-[#ECECEF] font-mono text-[13px] leading-[1.9] outline-none resize-y transition-opacity ${
                enabled
                  ? 'bg-[#F5F5F6] text-[#111114] focus:border-[#8C8C94]'
                  : 'bg-[#F5F5F6] text-[#8C8C94] opacity-50 cursor-not-allowed'
              }`}
            />
            <button
              type="button"
              onClick={() => setFullscreen(true)}
              aria-label="全屏编辑"
              className="absolute right-2.5 top-2.5 w-8 h-8 rounded-[8px] flex items-center justify-center text-[#8C8C94] hover:bg-white hover:text-[#111114]"
            >
              <Maximize2 className="w-4 h-4 stroke-[1.5]" />
            </button>
          </div>

          {enabled && text.length > 3000 && (
            <p className="text-[12px] text-[#55555E]">
              提示：当前设定已超过 3000 字，会占用较多上下文窗口，可精简描述但仍可正常保存。
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[12px] text-[#8C8C94] tabular-nums">
              {text.length} 字 · 约 {approxTokens} tokens
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!enabled}
                onClick={() => setVarPickerOpen(true)}
                className="h-[34px] px-3 rounded-[10px] border border-[#ECECEF] bg-[var(--surface-2)] text-[12px] font-medium text-[var(--text-1)] flex items-center gap-1.5 disabled:opacity-45"
              >
                <Braces className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>插入变量</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                className="h-[34px] px-3 rounded-[10px] border border-[#ECECEF] bg-[var(--surface)] text-[12px] text-[#55555E] flex items-center gap-1.5 hover:bg-[var(--surface-2)]"
              >
                <RotateCcw className="w-3.5 h-3.5 stroke-[1.5]" />
                <span>恢复默认</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* 底部固定保存栏 */}
      <div className="fixed bottom-0 inset-x-0 bg-[var(--surface)]/95 backdrop-blur-sm border-t border-[var(--divider)] px-4 py-3 z-30">
        <div className="max-w-2xl mx-auto">
          <button
            type="button"
            disabled={!isDirty}
            onClick={() => void handleSave()}
            className={`w-full h-[44px] rounded-full text-[14px] font-semibold transition-colors ${
              isDirty
                ? 'bg-[#111114] text-white pressable'
                : 'bg-[#F0F0F2] text-[#B4B4BA] cursor-not-allowed'
            }`}
          >
            保存设定
          </button>
        </div>
      </div>

      {/* 全屏编辑器 */}
      {fullscreen && (
        <div className="fixed inset-0 z-[95] bg-[var(--bg)] flex flex-col">
          <header className="h-[56px] px-4 border-b border-[var(--divider)] flex items-center justify-between bg-[var(--surface)]">
            <span className="text-[15px] font-semibold text-[var(--text-1)]">AI 基础设定</span>
            <button
              type="button"
              onClick={() => setFullscreen(false)}
              className="h-[34px] px-3 rounded-full bg-[var(--surface-2)] text-[13px] font-medium text-[var(--text-1)] flex items-center gap-1.5"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>收起</span>
            </button>
          </header>
          <div className="flex-1 p-4 flex flex-col max-w-3xl w-full mx-auto">
            <textarea
              autoFocus
              disabled={!enabled}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="flex-1 w-full p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] font-mono text-[14px] leading-[1.9] text-[var(--text-1)] outline-none resize-none"
            />
            <div className="mt-2 flex items-center justify-between text-[12px] text-[#8C8C94] tabular-nums">
              <span>{text.length} 字 · 约 {approxTokens} tokens</span>
              <button
                type="button"
                disabled={!enabled}
                onClick={() => setVarPickerOpen(true)}
                className="text-[var(--text-1)] font-medium"
              >
                + 插入变量
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 变量选择面板 */}
      <BottomSheet
        open={varPickerOpen}
        onClose={() => setVarPickerOpen(false)}
        title="插入动态变量"
      >
        <div className="space-y-2 pb-2">
          <p className="text-[12px] text-[#8C8C94] mb-2">
            生成时自动替换为当前作品与章节参数，若缺失则替换为空。
          </p>
          {AI_PERSONA_VARIABLES.map((v) => (
            <button
              key={v.token}
              type="button"
              onClick={() => insertVariableAtCursor(v.token)}
              className="w-full h-[46px] px-3.5 rounded-[10px] border border-[#ECECEF] bg-[var(--surface)] flex items-center justify-between hover:bg-[var(--surface-2)]"
            >
              <span className="text-[14px] font-medium text-[var(--text-1)]">{v.label}</span>
              <code className="text-[12px] font-mono text-[#55555E] bg-[#F0F0F2] px-2 py-0.5 rounded">
                {v.token}
              </code>
            </button>
          ))}
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={confirmResetOpen}
        title="恢复默认基础设定"
        description="确定恢复为内置默认文本吗？恢复后可通过底部提示在 10 秒内撤销。"
        confirmLabel="恢复默认"
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={async () => {
          setConfirmResetOpen(false);
          await resetAiPersonaWithUndo();
        }}
      />

      <ConfirmDialog
        open={confirmLeaveOpen}
        title="放弃未保存的修改？"
        description="当前设定尚未保存，离开后修改将丢失。"
        confirmLabel="直接离开"
        cancelLabel="继续编辑"
        onCancel={() => setConfirmLeaveOpen(false)}
        onConfirm={() => {
          setConfirmLeaveOpen(false);
          onBack();
        }}
      />
    </div>
  );
};
