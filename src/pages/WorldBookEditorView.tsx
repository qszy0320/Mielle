import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Maximize2,
  Minimize2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { BottomSheet, ConfirmDialog } from '../components/ui/CommonUI';
import { Switch } from '../components/ui/Switch';
import { SubPageTopBar, ThreeDotsIcon } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { WorldBook, WorldBookDepth, WorldBookEntry, WorldBookTrigger } from '../types/models';
import { uid } from '../utils/format';
import { createEmptyWorldBookEntry, MAX_WORLDBOOK_ENTRIES } from '../utils/worldbook';

interface WorldBookEditorViewProps {
  worldBookId: string | null;
  focusEntryId?: string | null;
  onBack: () => void;
}

export const WorldBookEditorView: React.FC<WorldBookEditorViewProps> = ({
  worldBookId,
  focusEntryId,
  onBack,
}) => {
  const { worldBooks, saveWorldBook, deleteWorldBook, showToast } = useApp();

  const existing = useMemo(
    () => (worldBookId ? worldBooks.find((w) => w.id === worldBookId) : undefined),
    [worldBookId, worldBooks]
  );

  const [name, setName] = useState(existing?.name || '');
  const [description, setDescription] = useState(existing?.description || '');
  const [isGlobal, setIsGlobal] = useState(existing?.isGlobal ?? false);
  const [entries, setEntries] = useState<WorldBookEntry[]>(() =>
    existing?.entries?.length
      ? existing.entries.map((e, i) => ({ ...e, order: i }))
      : [createEmptyWorldBookEntry(0)]
  );
  const [keywordDrafts, setKeywordDrafts] = useState<Record<string, string>>({});
  const [entryMenuId, setEntryMenuId] = useState<string | null>(null);
  const [fullscreenEntryId, setFullscreenEntryId] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmUnsavedOpen, setConfirmUnsavedOpen] = useState(false);

  // 动态适配软键盘弹出后的可视区域高度，确保底栏「保存」不被键盘或文本域遮挡
  const [viewportHeight, setViewportHeight] = useState<number | null>(() =>
    typeof window !== 'undefined' && window.visualViewport ? window.visualViewport.height : null
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const syncHeight = () => {
      setViewportHeight(vv.height);
    };
    syncHeight();
    vv.addEventListener('resize', syncHeight);
    vv.addEventListener('scroll', syncHeight);
    return () => {
      vv.removeEventListener('resize', syncHeight);
      vv.removeEventListener('scroll', syncHeight);
    };
  }, []);

  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const entryRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const titleInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusNewIdRef = useRef<string | null>(null);

  // 仅从右上角手柄长按 400ms 触发的拖拽排序状态（移动 > 10px 立即取消，不阻塞页面滚动）
  const [draggingEntryId, setDraggingEntryId] = useState<string | null>(null);
  const dragPressRef = useRef<{
    entryId: string;
    startX: number;
    startY: number;
    timer: number | null;
    active: boolean;
  } | null>(null);

  useEffect(() => {
    if (focusEntryId && entryRefs.current[focusEntryId]) {
      entryRefs.current[focusEntryId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusEntryId]);

  useEffect(() => {
    const targetId = pendingFocusNewIdRef.current;
    if (!targetId) return;
    pendingFocusNewIdRef.current = null;
    requestAnimationFrame(() => {
      const card = entryRefs.current[targetId];
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      const input = titleInputRefs.current[targetId];
      if (input) {
        input.focus({ preventScroll: true });
      }
    });
  }, [entries]);

  const clearDragPress = useCallback(() => {
    if (dragPressRef.current?.timer) {
      window.clearTimeout(dragPressRef.current.timer);
    }
    dragPressRef.current = null;
    setDraggingEntryId(null);
  }, []);

  const reorderDraggingTarget = useCallback((clientY: number) => {
    const press = dragPressRef.current;
    if (!press || !press.active) return;
    const draggedId = press.entryId;

    setEntries((prev) => {
      const curIdx = prev.findIndex((e) => e.id === draggedId);
      if (curIdx < 0) return prev;

      let targetIdx = curIdx;
      for (let i = 0; i < prev.length; i++) {
        if (i === curIdx) continue;
        const el = entryRefs.current[prev[i].id];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        if (i < curIdx && clientY < midY) {
          targetIdx = i;
          break;
        }
        if (i > curIdx && clientY > midY) {
          targetIdx = i;
        }
      }

      if (targetIdx === curIdx) return prev;
      const copy = [...prev];
      const [item] = copy.splice(curIdx, 1);
      copy.splice(targetIdx, 0, item);
      setDirty(true);
      return copy.map((e, idx) => ({ ...e, order: idx }));
    });
  }, []);

  useEffect(() => {
    const onWindowTouchMove = (e: TouchEvent) => {
      const press = dragPressRef.current;
      if (!press) return;
      const t = e.touches[0];
      if (!t) return;
      if (!press.active) {
        const dist = Math.hypot(t.clientX - press.startX, t.clientY - press.startY);
        if (dist > 10) {
          // 手指移动超过 10px 视为滚动意图，立即取消拖拽预备，不做 preventDefault
          clearDragPress();
        }
        return;
      }
      e.preventDefault();
      reorderDraggingTarget(t.clientY);
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const press = dragPressRef.current;
      if (!press) return;
      if (!press.active) {
        const dist = Math.hypot(e.clientX - press.startX, e.clientY - press.startY);
        if (dist > 10) clearDragPress();
        return;
      }
      reorderDraggingTarget(e.clientY);
    };

    const onWindowEnd = () => {
      if (dragPressRef.current) clearDragPress();
    };

    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowEnd);
    window.addEventListener('touchcancel', onWindowEnd);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowEnd);
    window.addEventListener('pointercancel', onWindowEnd);
    return () => {
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('touchend', onWindowEnd);
      window.removeEventListener('touchcancel', onWindowEnd);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowEnd);
      window.removeEventListener('pointercancel', onWindowEnd);
    };
  }, [clearDragPress, reorderDraggingTarget]);

  const startHandleTouch = (entryId: string, clientX: number, clientY: number) => {
    clearDragPress();
    const timer = window.setTimeout(() => {
      if (dragPressRef.current && dragPressRef.current.entryId === entryId) {
        dragPressRef.current.active = true;
        setDraggingEntryId(entryId);
      }
    }, 400);
    dragPressRef.current = {
      entryId,
      startX: clientX,
      startY: clientY,
      timer,
      active: false,
    };
  };

  const scrollFocusedFieldIntoView = (el: HTMLElement) => {
    window.setTimeout(() => {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 120);
  };

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      showToast('请填写世界书名称');
      return;
    }
    const now = Date.now();
    const nextBook: WorldBook = {
      id: existing?.id || uid('wb'),
      name: trimmedName.slice(0, 30),
      description: description.trim(),
      isGlobal,
      entries: entries.map((e, idx) => ({
        ...e,
        title: e.title.trim(),
        order: idx,
      })),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    await saveWorldBook(nextBook);
    setDirty(false);
    showToast('已保存世界书');
    onBack();
  };

  const handleAddEntry = () => {
    if (entries.length >= MAX_WORLDBOOK_ENTRIES) {
      showToast(`每本世界书最多支持 ${MAX_WORLDBOOK_ENTRIES} 条条目`);
      return;
    }
    const nextEntry = createEmptyWorldBookEntry(entries.length);
    pendingFocusNewIdRef.current = nextEntry.id;
    setEntries((prev) => [...prev, nextEntry]);
    setDirty(true);
  };

  const updateEntry = (id: string, patch: Partial<WorldBookEntry>) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    setDirty(true);
  };

  const moveEntry = (id: string, dir: -1 | 1) => {
    setEntries((prev) => {
      const idx = prev.findIndex((e) => e.id === id);
      const targetIdx = idx + dir;
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, item);
      return copy.map((e, i) => ({ ...e, order: i }));
    });
    setDirty(true);
    setEntryMenuId(null);
  };

  const duplicateEntry = (id: string) => {
    if (entries.length >= MAX_WORLDBOOK_ENTRIES) {
      showToast(`每本世界书最多支持 ${MAX_WORLDBOOK_ENTRIES} 条条目`);
      return;
    }
    setEntries((prev) => {
      const idx = prev.findIndex((e) => e.id === id);
      if (idx < 0) return prev;
      const source = prev[idx];
      const copy: WorldBookEntry = {
        ...source,
        id: uid('wbe'),
        title: source.title ? `${source.title} 副本` : '副本条目',
      };
      pendingFocusNewIdRef.current = copy.id;
      return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)].map((e, i) => ({
        ...e,
        order: i,
      }));
    });
    setDirty(true);
    setEntryMenuId(null);
  };

  const deleteEntry = (id: string) => {
    setEntries((prev) => prev.filter((e) => e.id !== id).map((e, i) => ({ ...e, order: i })));
    setDirty(true);
    setEntryMenuId(null);
  };

  const commitKeyword = (entry: WorldBookEntry, rawInput: string) => {
    const tokens = rawInput
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;
    const merged = Array.from(new Set([...entry.keywords, ...tokens]));
    updateEntry(entry.id, { keywords: merged });
    setKeywordDrafts((prev) => ({ ...prev, [entry.id]: '' }));
  };

  const removeKeyword = (entry: WorldBookEntry, kw: string) => {
    updateEntry(entry.id, {
      keywords: entry.keywords.filter((k) => k !== kw),
    });
  };

  const fullscreenEntry = entries.find((e) => e.id === fullscreenEntryId);

  return (
    <div
      style={{ height: viewportHeight ? `${viewportHeight}px` : '100dvh' }}
      className="w-full overflow-hidden flex flex-col bg-[var(--bg)]"
    >
      <SubPageTopBar
        title={existing ? existing.name : '新建世界书'}
        onBack={() => {
          if (dirty) setConfirmUnsavedOpen(true);
          else onBack();
        }}
        rightAction="custom"
        rightNode={
          <button
            type="button"
            onClick={() => void handleSave()}
            className="px-3.5 h-[32px] rounded-full bg-[#111114] text-white text-[13px] font-semibold pressable"
          >
            保存
          </button>
        }
      />

      <main
        ref={scrollContainerRef}
        style={{
          WebkitOverflowScrolling: 'touch',
          touchAction: draggingEntryId ? 'none' : 'pan-y',
        }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 pb-8"
      >
        <div className="max-w-2xl mx-auto w-full space-y-4">
          {/* 基础信息 */}
          <section className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4 space-y-3.5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[13px] font-medium text-[var(--text-1)]">名称 *</label>
                <span className="text-[11px] text-[#B4B4BA] tabular-nums">{name.length}/30</span>
              </div>
              <input
                type="text"
                maxLength={30}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                }}
                onFocus={(e) => scrollFocusedFieldIntoView(e.currentTarget)}
                placeholder="例如：赛博都市通用规则 / 修真境界与宗门设定"
                className="w-full h-[42px] px-3 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[14px] text-[var(--text-1)] placeholder:text-[var(--text-4)] outline-none focus:border-[var(--border-deep)]"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium text-[var(--text-1)] mb-1.5">
                简介（选填）
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setDirty(true);
                }}
                onFocus={(e) => scrollFocusedFieldIntoView(e.currentTarget)}
                placeholder="仅用于列表展示，不参与 AI 生成注入"
                className="w-full px-3 py-2.5 rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text-1)] placeholder:text-[var(--text-4)] outline-none focus:border-[var(--border-deep)] resize-none overflow-y-auto overscroll-contain"
              />
            </div>
          </section>

          {/* 全局开关 */}
          <section className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[14px] font-medium text-[var(--text-1)]">全局启用</span>
              <Switch
                checked={isGlobal}
                onChange={(val) => {
                  setIsGlobal(val);
                  setDirty(true);
                }}
                ariaLabel="全局启用"
              />
            </div>
            <p className="mt-2 text-[12px] text-[#8C8C94] leading-relaxed">
              开启后，所有作品在生成时都会自动读取本世界书；关闭则只在选用了它的作品里生效。
            </p>
          </section>

          {/* 条目区 */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-baseline gap-2">
                <h3 className="text-[17px] font-semibold text-[var(--text-1)]">条目</h3>
                <span className="text-[12px] text-[#B4B4BA] tabular-nums">
                  {entries.length}/{MAX_WORLDBOOK_ENTRIES}
                </span>
              </div>
              <button
                type="button"
                onClick={handleAddEntry}
                className="h-[34px] px-3.5 rounded-full bg-[#111114] text-white text-[12px] font-semibold flex items-center gap-1 pressable"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2]" />
                <span>添加条目</span>
              </button>
            </div>

            {/* 深度说明卡 */}
            <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[12px] p-3 text-[12px] text-[#55555E] space-y-1 leading-relaxed">
              <div className="flex items-center gap-2">
                <span className="inline-block w-[6px] h-[6px] rounded-full bg-[#111114] shrink-0" />
                <span>
                  <strong className="text-[var(--text-1)]">高</strong>：核心硬规则，置顶注入且绝不截断
                </span>
              </div>
              <div className="pl-[14px]">
                <strong className="text-[var(--text-1)]">中</strong>：常用设定，常规注入（超窗时最后适度精简尾部，至少保留 70%）
              </div>
              <div className="pl-[14px]">
                <strong className="text-[var(--text-1)]">低</strong>：补充背景，超窗时优先整条省略
              </div>
            </div>

            {entries.length === 0 ? (
              <div className="bg-[var(--surface)] border border-[var(--border)] rounded-[16px] p-8 text-center">
                <p className="text-[13px] text-[#8C8C94] mb-3">暂无设定条目</p>
                <button
                  type="button"
                  onClick={handleAddEntry}
                  className="h-[36px] px-4 rounded-full border border-[var(--border-deep)] text-[13px] font-medium text-[var(--text-1)]"
                >
                  添加第一条设定
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {entries.map((entry, idx) => {
                  const isFocused = focusEntryId === entry.id;
                  const isDragging = draggingEntryId === entry.id;
                  const kwDraft = keywordDrafts[entry.id] ?? '';
                  return (
                    <div
                      key={entry.id}
                      ref={(el) => {
                        entryRefs.current[entry.id] = el;
                      }}
                      style={{
                        touchAction: isDragging ? 'none' : 'pan-y',
                      }}
                      className={`bg-[#F5F5F6] rounded-[12px] p-3.5 border space-y-3 transition-transform duration-150 ${
                        isDragging
                          ? 'border-[#111114] scale-[1.01] shadow-[0_8px_20px_rgba(0,0,0,0.08)]'
                          : isFocused
                          ? 'border-[#111114]'
                          : 'border-[#ECECEF]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-[#8C8C94] tabular-nums shrink-0">
                          #{idx + 1}
                        </span>
                        <input
                          ref={(el) => {
                            titleInputRefs.current[entry.id] = el;
                          }}
                          type="text"
                          value={entry.title}
                          onChange={(e) => updateEntry(entry.id, { title: e.target.value })}
                          onFocus={(e) => scrollFocusedFieldIntoView(e.currentTarget)}
                          placeholder="条目标题（如：货币体系 / 魔法代价）"
                          className="flex-1 min-w-0 h-[36px] px-2.5 rounded-[8px] bg-white border border-[#ECECEF] text-[14px] font-medium text-[var(--text-1)] placeholder:text-[#B4B4BA] outline-none focus:border-[#8C8C94]"
                        />
                        <button
                          type="button"
                          onClick={() => setEntryMenuId(entry.id)}
                          aria-label="条目操作"
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[#55555E] hover:bg-[#ECECEF] shrink-0"
                        >
                          <ThreeDotsIcon />
                        </button>
                        {/* 六点拖拽手柄：仅由此热区长按 400ms 触发排序 */}
                        <button
                          type="button"
                          aria-label="长按拖拽排序"
                          style={{
                            touchAction: isDragging ? 'none' : 'pan-y',
                          }}
                          onTouchStart={(e) => {
                            const t = e.touches[0];
                            if (t) startHandleTouch(entry.id, t.clientX, t.clientY);
                          }}
                          onPointerDown={(e) => {
                            if (e.pointerType === 'touch') return;
                            startHandleTouch(entry.id, e.clientX, e.clientY);
                          }}
                          className={`w-[28px] h-[28px] min-w-[24px] min-h-[24px] rounded-[6px] flex items-center justify-center shrink-0 select-none ${
                            isDragging
                              ? 'bg-[#111114] text-white cursor-grabbing'
                              : 'text-[#8C8C94] hover:bg-[#ECECEF] hover:text-[#111114] cursor-grab'
                          }`}
                        >
                          <GripVertical className="w-4 h-4 stroke-[1.5]" />
                        </button>
                      </div>

                      <div>
                        <div className="relative">
                          <textarea
                            rows={4}
                            value={entry.content}
                            onChange={(e) => updateEntry(entry.id, { content: e.target.value })}
                            onFocus={(e) => scrollFocusedFieldIntoView(e.currentTarget)}
                            placeholder="输入硬性规则或背景细节..."
                            className="w-full max-h-[260px] px-3 py-2.5 pr-9 rounded-[8px] bg-white border border-[#ECECEF] font-mono text-[13px] leading-[1.7] text-[var(--text-1)] placeholder:text-[#B4B4BA] outline-none focus:border-[#8C8C94] resize-y overflow-y-auto overscroll-contain"
                          />
                          <button
                            type="button"
                            onClick={() => setFullscreenEntryId(entry.id)}
                            aria-label="全屏编辑条目"
                            className="absolute right-2 top-2 w-7 h-7 rounded-[6px] flex items-center justify-center text-[#8C8C94] hover:bg-[#F0F0F2] hover:text-[#111114]"
                          >
                            <Maximize2 className="w-3.5 h-3.5 stroke-[1.5]" />
                          </button>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-[#8C8C94]">
                          <span>
                            {entry.content.length > 800
                              ? '当前超过 800 字，过长可能挤占正文生成窗口'
                              : '建议单条控制在 800 字以内'}
                          </span>
                          <span className="tabular-nums">{entry.content.length} 字</span>
                        </div>
                      </div>

                      {/* 注入深度 + 触发方式 */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <span className="block text-[11px] text-[#8C8C94] mb-1">注入深度</span>
                          <div className="grid grid-cols-3 bg-white border border-[#ECECEF] rounded-[8px] p-0.5">
                            {(['high', 'mid', 'low'] as WorldBookDepth[]).map((d) => {
                              const active = entry.depth === d;
                              const label = d === 'high' ? '高' : d === 'mid' ? '中' : '低';
                              return (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => updateEntry(entry.id, { depth: d })}
                                  className={`h-[30px] rounded-[6px] text-[12px] flex items-center justify-center gap-1.5 transition-colors ${
                                    active
                                      ? 'bg-[#111114] text-white font-semibold'
                                      : 'text-[#55555E] hover:bg-[#F5F5F6]'
                                  }`}
                                >
                                  {d === 'high' && (
                                    <span
                                      className={`w-[6px] h-[6px] rounded-full ${
                                        active ? 'bg-white' : 'bg-[#111114]'
                                      }`}
                                    />
                                  )}
                                  <span>{label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <span className="block text-[11px] text-[#8C8C94] mb-1">触发方式</span>
                          <div className="grid grid-cols-2 bg-white border border-[#ECECEF] rounded-[8px] p-0.5">
                            {(['always', 'keyword'] as WorldBookTrigger[]).map((t) => {
                              const active = entry.trigger === t;
                              return (
                                <button
                                  key={t}
                                  type="button"
                                  onClick={() => updateEntry(entry.id, { trigger: t })}
                                  className={`h-[30px] rounded-[6px] text-[12px] transition-colors ${
                                    active
                                      ? 'bg-[#111114] text-white font-semibold'
                                      : 'text-[#55555E] hover:bg-[#F5F5F6]'
                                  }`}
                                >
                                  {t === 'always' ? '常驻' : '关键词'}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* 关键词标签区 */}
                      {entry.trigger === 'keyword' && (
                        <div className="bg-white border border-[#ECECEF] rounded-[8px] p-2.5 space-y-2">
                          {entry.keywords.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {entry.keywords.map((kw) => (
                                <span
                                  key={kw}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F0F0F2] text-[#111114] text-[12px]"
                                >
                                  <span>{kw}</span>
                                  <button
                                    type="button"
                                    onClick={() => removeKeyword(entry, kw)}
                                    className="text-[#8C8C94] hover:text-[#111114]"
                                    aria-label={`移除关键词 ${kw}`}
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                          <input
                            type="text"
                            value={kwDraft}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (/[,，]$/.test(val)) {
                                commitKeyword(entry, val);
                              } else {
                                setKeywordDrafts((prev) => ({ ...prev, [entry.id]: val }));
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitKeyword(entry, kwDraft);
                              }
                            }}
                            onFocus={(e) => scrollFocusedFieldIntoView(e.currentTarget)}
                            onBlur={() => {
                              if (kwDraft.trim()) commitKeyword(entry, kwDraft);
                            }}
                            placeholder="输入关键词后按回车或逗号添加"
                            className="w-full h-[32px] px-2 text-[12px] text-[var(--text-1)] placeholder:text-[#B4B4BA] outline-none"
                          />
                          <p className="text-[11px] text-[#8C8C94]">
                            当近期前文（末 1500 字）或本次创作指令包含任意关键词（不区分大小写）时自动注入
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {existing && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="w-full h-[44px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)] text-[14px] text-[#55555E] hover:bg-[var(--surface-hover)]"
              >
                删除此世界书
              </button>
            </div>
          )}
        </div>
      </main>

      {/* 固定底栏保存按钮（flex-none 随可视区高度自适应上移） */}
      <div className="flex-none bg-[var(--surface)] border-t border-[var(--divider)] px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] z-30">
        <div className="max-w-2xl mx-auto">
          <button
            type="button"
            onClick={() => void handleSave()}
            className="w-full h-[44px] rounded-full bg-[#111114] text-white text-[14px] font-semibold pressable"
          >
            保存世界书
          </button>
        </div>
      </div>

      {/* 条目菜单 */}
      <BottomSheet
        open={Boolean(entryMenuId)}
        onClose={() => setEntryMenuId(null)}
        title="条目操作"
      >
        {entryMenuId && (
          <div className="space-y-1 pb-2">
            <button
              type="button"
              onClick={() => moveEntry(entryMenuId, -1)}
              className="w-full h-[44px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <ArrowUp className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>上移</span>
            </button>
            <button
              type="button"
              onClick={() => moveEntry(entryMenuId, 1)}
              className="w-full h-[44px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <ArrowDown className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>下移</span>
            </button>
            <button
              type="button"
              onClick={() => duplicateEntry(entryMenuId)}
              className="w-full h-[44px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <Copy className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>复制</span>
            </button>
            <button
              type="button"
              onClick={() => deleteEntry(entryMenuId)}
              className="w-full h-[44px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <Trash2 className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>删除</span>
            </button>
          </div>
        )}
      </BottomSheet>

      {/* 全屏编辑条目正文 */}
      {fullscreenEntry && (
        <div className="fixed inset-0 z-[95] bg-[var(--bg)] flex flex-col">
          <header className="h-[56px] px-4 border-b border-[var(--divider)] flex items-center justify-between bg-[var(--surface)] flex-none">
            <span className="text-[15px] font-semibold text-[var(--text-1)] truncate">
              {fullscreenEntry.title || '编辑条目正文'}
            </span>
            <button
              type="button"
              onClick={() => setFullscreenEntryId(null)}
              className="h-[34px] px-3 rounded-full bg-[var(--surface-2)] text-[13px] font-medium text-[var(--text-1)] flex items-center gap-1.5"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>收起</span>
            </button>
          </header>
          <div className="flex-1 min-h-0 p-4 flex flex-col max-w-3xl w-full mx-auto">
            <textarea
              autoFocus
              value={fullscreenEntry.content}
              onChange={(e) => updateEntry(fullscreenEntry.id, { content: e.target.value })}
              placeholder="输入条目详细设定..."
              className="flex-1 min-h-0 w-full p-4 rounded-[12px] bg-[var(--surface)] border border-[var(--border)] font-mono text-[14px] leading-[1.85] text-[var(--text-1)] outline-none resize-none overflow-y-auto"
            />
            <div className="mt-2 flex items-center justify-between text-[12px] text-[#8C8C94] flex-none">
              <span>
                {fullscreenEntry.content.length > 800
                  ? '提示：已超过 800 字，过长可能挤占生成窗口'
                  : '建议控制在 800 字以内'}
              </span>
              <span className="tabular-nums">{fullscreenEntry.content.length} 字</span>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="删除世界书"
        description={`确定要删除世界书「${existing?.name || ''}」吗？`}
        confirmLabel="确认删除"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={async () => {
          if (!existing) return;
          setConfirmDeleteOpen(false);
          await deleteWorldBook(existing.id);
          showToast('已删除世界书');
          onBack();
        }}
      />

      <ConfirmDialog
        open={confirmUnsavedOpen}
        title="放弃未保存的修改？"
        description="当前世界书内容尚未保存，确定直接离开吗？"
        confirmLabel="直接离开"
        cancelLabel="继续编辑"
        onCancel={() => setConfirmUnsavedOpen(false)}
        onConfirm={() => {
          setConfirmUnsavedOpen(false);
          onBack();
        }}
      />
    </div>
  );
};
