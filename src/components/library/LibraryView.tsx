import React, { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import type { Character, TemplateItem, WritingStyle } from '../../types/mielle';
import { deleteFromStore, putToStore } from '../../db/mielleDb';
import { countChineseWords } from '../../utils/aiClient';
import { BottomSheet } from '../ui/BottomSheet';
import { SegmentedControl } from '../ui/SegmentedControl';
import { useToast } from '../ui/ToastProvider';

interface LibraryViewProps {
  characters: Character[];
  styles: WritingStyle[];
  templates: TemplateItem[];
  onReload: () => Promise<void>;
}

type LibTab = 'characters' | 'styles' | 'templates';

export function LibraryView({
  characters,
  styles,
  templates,
  onReload,
}: LibraryViewProps) {
  const { showToast } = useToast();
  const [tab, setTab] = useState<LibTab>('characters');

  // Character Modal
  const [charSheetOpen, setCharSheetOpen] = useState(false);
  const [editingChar, setEditingChar] = useState<Character | null>(null);
  const [charName, setCharName] = useState('');
  const [charRole, setCharRole] = useState('');
  const [charTraits, setCharTraits] = useState('');
  const [charDesc, setCharDesc] = useState('');

  // Style Modal
  const [styleSheetOpen, setStyleSheetOpen] = useState(false);
  const [editingStyle, setEditingStyle] = useState<WritingStyle | null>(null);
  const [styleName, setStyleName] = useState('');
  const [styleDesc, setStyleDesc] = useState('');
  const [styleSample, setStyleSample] = useState('');
  const [styleDefault, setStyleDefault] = useState(false);

  // Template Modal
  const [tplSheetOpen, setTplSheetOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('世界规则');
  const [tplContent, setTplContent] = useState('');

  const openNewChar = () => {
    setEditingChar(null);
    setCharName('');
    setCharRole('');
    setCharTraits('');
    setCharDesc('');
    setCharSheetOpen(true);
  };

  const openEditChar = (c: Character) => {
    setEditingChar(c);
    setCharName(c.name);
    setCharRole(c.role);
    setCharTraits(c.traits);
    setCharDesc(c.description);
    setCharSheetOpen(true);
  };

  const saveCharacter = async () => {
    if (!charName.trim()) {
      showToast('请输入角色姓名');
      return;
    }
    const now = Date.now();
    const record: Character = {
      id: editingChar?.id || `char-${now}`,
      name: charName.trim(),
      role: charRole.trim(),
      traits: charTraits.trim(),
      description: charDesc.trim(),
      createdAt: editingChar?.createdAt || now,
      updatedAt: now,
    };
    await putToStore('characters', record);
    await onReload();
    setCharSheetOpen(false);
    showToast('人物卡已保存');
  };

  const openNewStyle = () => {
    setEditingStyle(null);
    setStyleName('');
    setStyleDesc('');
    setStyleSample('');
    setStyleDefault(false);
    setStyleSheetOpen(true);
  };

  const openEditStyle = (s: WritingStyle) => {
    setEditingStyle(s);
    setStyleName(s.name);
    setStyleDesc(s.description);
    setStyleSample(s.sample);
    setStyleDefault(s.isDefault);
    setStyleSheetOpen(true);
  };

  const saveStyle = async () => {
    if (!styleName.trim()) {
      showToast('请输入文风名称');
      return;
    }
    const now = Date.now();
    if (styleDefault) {
      for (const s of styles) {
        if (s.isDefault && s.id !== editingStyle?.id) {
          await putToStore('styles', { ...s, isDefault: false });
        }
      }
    }
    const words = countChineseWords(`${styleDesc} ${styleSample}`);
    const record: WritingStyle = {
      id: editingStyle?.id || `style-${now}`,
      name: styleName.trim(),
      description: styleDesc.trim(),
      sample: styleSample.trim(),
      wordCount: words,
      isDefault: styleDefault,
      createdAt: editingStyle?.createdAt || now,
      updatedAt: now,
    };
    await putToStore('styles', record);
    await onReload();
    setStyleSheetOpen(false);
    showToast('文风已保存');
  };

  const saveTemplate = async () => {
    if (!tplName.trim() || !tplContent.trim()) {
      showToast('请填写模板名称和内容');
      return;
    }
    const record: TemplateItem = {
      id: `tpl-${Date.now()}`,
      name: tplName.trim(),
      category: tplCategory.trim() || '通用',
      content: tplContent.trim(),
      createdAt: Date.now(),
    };
    await putToStore('templates', record);
    await onReload();
    setTplSheetOpen(false);
    setTplName('');
    setTplContent('');
    showToast('设定模板已保存');
  };

  return (
    <div className="animate-tab-enter mx-auto max-w-4xl px-4 pb-36 pt-4">
      <div className="flex items-center justify-between pb-4">
        <h1 className="text-[20px] font-semibold tracking-tight text-[var(--text-l3)]">
          素材库
        </h1>
        <button
          type="button"
          onClick={() => {
            if (tab === 'characters') openNewChar();
            else if (tab === 'styles') openNewStyle();
            else setTplSheetOpen(true);
          }}
          className="pressable inline-flex h-9 items-center gap-1 rounded-full bg-[var(--ink-black)] px-3.5 text-[13px] font-medium text-[var(--bg-canvas)]"
        >
          <Plus className="h-4 w-4" />
          <span>新建</span>
        </button>
      </div>

      <SegmentedControl<LibTab>
        value={tab}
        onChange={setTab}
        className="w-full"
        options={[
          { value: 'characters', label: '人物卡' },
          { value: 'styles', label: '文风库' },
          { value: 'templates', label: '设定模板' },
        ]}
      />

      {/* Characters */}
      {tab === 'characters' && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {characters.length === 0 ? (
            <div className="col-span-full rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-l1)] py-12 text-center text-[13px] text-[var(--text-muted)]">
              暂无人物卡
            </div>
          ) : (
            characters.map((c, idx) => (
              <div
                key={c.id}
                style={idx < 8 ? { animationDelay: `${idx * 30}ms` } : undefined}
                className={`card-hover flex flex-col justify-between rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4 ${
                  idx < 8 ? 'animate-list-item' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => openEditChar(c)}
                  className="text-left"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[15px] font-semibold text-[var(--text-l3)]">
                      {c.name}
                    </span>
                    <span className="text-[12px] text-[var(--text-muted)]">
                      {c.role || '角色'}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-[var(--text-l4)]">
                    {c.description || '暂无简介'}
                  </p>
                  {c.traits && (
                    <div className="mt-2 text-[12px] text-[var(--text-muted)]">
                      特征：{c.traits}
                    </div>
                  )}
                </button>
                <div className="mt-3 flex justify-end border-t border-[var(--border-l2)] pt-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteFromStore('characters', c.id);
                      await onReload();
                      showToast('已删除人物卡');
                    }}
                    className="pressable inline-flex items-center gap-1 text-[12px] text-[var(--text-subtle)] hover:text-[var(--text-l3)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>删除</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Writing Styles */}
      {tab === 'styles' && (
        <div className="mt-4 space-y-3">
          {styles.map((s, idx) => (
            <div
              key={s.id}
              style={idx < 8 ? { animationDelay: `${idx * 30}ms` } : undefined}
              className={`card-hover rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4 ${
                idx < 8 ? 'animate-list-item' : ''
              }`}
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => openEditStyle(s)}
                  className="text-left"
                >
                  <span className="text-[15px] font-semibold text-[var(--text-l3)]">
                    {s.name}
                  </span>
                  <span className="font-mono-tabular ml-2 text-[12px] text-[var(--text-muted)]">
                    {s.wordCount} 字{s.isDefault ? ' · 默认' : ''}
                  </span>
                </button>
                <div className="flex items-center gap-2">
                  {!s.isDefault && (
                    <button
                      type="button"
                      onClick={async () => {
                        for (const item of styles) {
                          await putToStore('styles', {
                            ...item,
                            isDefault: item.id === s.id,
                          });
                        }
                        await onReload();
                        showToast(`已将「${s.name}」设为默认文风`);
                      }}
                      className="pressable rounded-full border border-[var(--border-l2)] bg-[var(--bg-l1)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-l4)]"
                    >
                      设为默认
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteFromStore('styles', s.id);
                      await onReload();
                      showToast('已删除文风');
                    }}
                    aria-label="删除文风"
                    className="pressable flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-subtle)] hover:bg-[var(--bg-l1)]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-l4)]">
                {s.description}
              </p>
              {s.sample && (
                <p className="font-serif-editorial mt-2 rounded-[10px] bg-[var(--bg-l1)] p-2.5 text-[12px] leading-relaxed text-[var(--text-muted)]">
                  {s.sample}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Templates */}
      {tab === 'templates' && (
        <div className="mt-4 space-y-3">
          {templates.map((t, idx) => (
            <div
              key={t.id}
              style={idx < 8 ? { animationDelay: `${idx * 30}ms` } : undefined}
              className={`card-hover rounded-[16px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-4 ${
                idx < 8 ? 'animate-list-item' : ''
              }`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-[15px] font-semibold text-[var(--text-l3)]">
                    {t.name}
                  </span>
                  <span className="ml-2 text-[12px] text-[var(--text-muted)]">
                    {t.category}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteFromStore('templates', t.id);
                    await onReload();
                    showToast('已删除模板');
                  }}
                  aria-label="删除模板"
                  className="pressable flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-subtle)] hover:bg-[var(--bg-l1)]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-l4)]">
                {t.content}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Character Sheet */}
      <BottomSheet
        open={charSheetOpen}
        onClose={() => setCharSheetOpen(false)}
        title={editingChar ? '编辑人物卡' : '新建人物卡'}
      >
        <div className="space-y-3 p-4 pb-8">
          <input
            type="text"
            value={charName}
            onChange={(e) => setCharName(e.target.value)}
            placeholder="角色姓名"
            className="h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] outline-none focus:border-[var(--ink-black)]"
          />
          <input
            type="text"
            value={charRole}
            onChange={(e) => setCharRole(e.target.value)}
            placeholder="身份 / 定位（如：主角 / 侦探）"
            className="h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] outline-none focus:border-[var(--ink-black)]"
          />
          <input
            type="text"
            value={charTraits}
            onChange={(e) => setCharTraits(e.target.value)}
            placeholder="性格关键词（逗号分隔）"
            className="h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] outline-none focus:border-[var(--ink-black)]"
          />
          <textarea
            rows={3}
            value={charDesc}
            onChange={(e) => setCharDesc(e.target.value)}
            placeholder="背景经历与外貌描摹…"
            className="w-full resize-none rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3 text-[13px] outline-none focus:border-[var(--ink-black)]"
          />
          <button
            type="button"
            onClick={saveCharacter}
            className="pressable h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)]"
          >
            保存人物卡
          </button>
        </div>
      </BottomSheet>

      {/* Style Sheet */}
      <BottomSheet
        open={styleSheetOpen}
        onClose={() => setStyleSheetOpen(false)}
        title={editingStyle ? '编辑文风' : '新建文风'}
      >
        <div className="space-y-3 p-4 pb-8">
          <input
            type="text"
            value={styleName}
            onChange={(e) => setStyleName(e.target.value)}
            placeholder="文风名称"
            className="h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] outline-none focus:border-[var(--ink-black)]"
          />
          <textarea
            rows={3}
            value={styleDesc}
            onChange={(e) => setStyleDesc(e.target.value)}
            placeholder="文风指令说明（句式、节奏、视角）"
            className="w-full resize-none rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3 text-[13px] outline-none focus:border-[var(--ink-black)]"
          />
          <textarea
            rows={3}
            value={styleSample}
            onChange={(e) => setStyleSample(e.target.value)}
            placeholder="示范段落（可选）"
            className="w-full resize-none rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3 text-[13px] outline-none focus:border-[var(--ink-black)]"
          />
          <button
            type="button"
            onClick={() => setStyleDefault((v) => !v)}
            className="flex items-center gap-2 py-1 text-[13px] text-[var(--text-l3)]"
          >
            <span
              className={`flex h-4 w-4 items-center justify-center rounded border ${
                styleDefault
                  ? 'border-[var(--ink-black)] bg-[var(--ink-black)] text-[var(--bg-canvas)]'
                  : 'border-[var(--border-l2)]'
              }`}
            >
              {styleDefault && <Check className="h-3 w-3 animate-check-pop" />}
            </span>
            <span>设为新建书籍的默认文风</span>
          </button>
          <button
            type="button"
            onClick={saveStyle}
            className="pressable h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)]"
          >
            保存文风
          </button>
        </div>
      </BottomSheet>

      {/* Template Sheet */}
      <BottomSheet
        open={tplSheetOpen}
        onClose={() => setTplSheetOpen(false)}
        title="新建设定模板"
      >
        <div className="space-y-3 p-4 pb-8">
          <input
            type="text"
            value={tplName}
            onChange={(e) => setTplName(e.target.value)}
            placeholder="模板名称"
            className="h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] outline-none focus:border-[var(--ink-black)]"
          />
          <input
            type="text"
            value={tplCategory}
            onChange={(e) => setTplCategory(e.target.value)}
            placeholder="分组（如：世界规则）"
            className="h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] outline-none focus:border-[var(--ink-black)]"
          />
          <textarea
            rows={4}
            value={tplContent}
            onChange={(e) => setTplContent(e.target.value)}
            placeholder="设定正文"
            className="w-full resize-none rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] p-3 text-[13px] outline-none focus:border-[var(--ink-black)]"
          />
          <button
            type="button"
            onClick={saveTemplate}
            className="pressable h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)]"
          >
            保存模板
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}
