import React, { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  Feather,
  FileText,
  MoreHorizontal,
  Search,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { BottomSheet, Card, ConfirmDialog } from '../components/ui/CommonUI';
import { SubPageTopBar } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { WritingStyle } from '../types/models';
import { uid } from '../utils/format';

interface StyleListViewProps {
  onBack: () => void;
  onNewStyle: () => void;
  onEditStyle: (style: WritingStyle) => void;
}

interface ParsedImportStyle {
  name: string;
  content: string;
  example?: string;
  isDefault?: boolean;
}

function downloadFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatDateYmd(ts = Date.now()): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function parseStyleText(raw: string, fallbackName = '导入文风'): ParsedImportStyle[] {
  const text = raw.trim();
  if (!text) return [];

  // 尝试 JSON 解析
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const json = JSON.parse(text);
      const arr = Array.isArray(json) ? json : Array.isArray(json.styles) ? json.styles : [];
      if (arr.length > 0) {
        return arr
          .filter((item: any) => item && typeof item.content === 'string' && item.content.trim())
          .map((item: any, idx: number) => ({
            name: String(item.name || `${fallbackName} ${idx + 1}`).trim().slice(0, 30),
            content: String(item.content).trim(),
            example: typeof item.example === 'string' ? item.example.trim() : undefined,
            isDefault: Boolean(item.isDefault),
          }));
      }
    } catch {
      // 按纯文本继续解析
    }
  }

  // 解析 # name \n --- \n content \n\n 【示例】 \n example
  const lines = text.split(/\r?\n/);
  let name = fallbackName;
  let bodyStart = 0;

  if (lines[0].startsWith('#')) {
    name = lines[0].replace(/^#+\s*/, '').trim() || fallbackName;
    bodyStart = 1;
    if (lines[1] && /^-{3,}$/.test(lines[1].trim())) {
      bodyStart = 2;
    }
  }

  const body = lines.slice(bodyStart).join('\n').trim();
  const exIdx = body.indexOf('【示例】');
  let content = body;
  let example: string | undefined;
  if (exIdx >= 0) {
    content = body.slice(0, exIdx).trim();
    example = body.slice(exIdx + 4).trim() || undefined;
  }

  if (!content && example) {
    content = example;
    example = undefined;
  }

  if (!content) return [];
  return [{ name: name.slice(0, 30), content, example }];
}

export const StyleListView: React.FC<StyleListViewProps> = ({
  onBack,
  onNewStyle,
  onEditStyle,
}) => {
  const { styles, saveStyle, deleteStyle, setDefaultStyle, showToast } = useApp();

  const [query, setQuery] = useState('');
  const [scrolled, setScrolled] = useState(false);
  const [menuTarget, setMenuTarget] = useState<WritingStyle | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WritingStyle | null>(null);

  // 导入抽屉状态
  const [importOpen, setImportOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [parsedItems, setParsedItems] = useState<ParsedImportStyle[]>([]);
  const [conflictPolicy, setConflictPolicy] = useState<'overwrite' | 'rename' | 'skip'>('rename');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredStyles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return styles.filter(
      (s) =>
        !q ||
        (s.name || '').toLowerCase().includes(q) ||
        (s.content || '').toLowerCase().includes(q)
    );
  }, [styles, query]);

  const conflictCount = useMemo(() => {
    const existingNames = new Set(styles.map((s) => s.name));
    return parsedItems.filter((item) => existingNames.has(item.name)).length;
  }, [styles, parsedItems]);

  const handleDuplicate = async (style: WritingStyle) => {
    const now = Date.now();
    await saveStyle({
      ...style,
      id: uid('style'),
      name: `${style.name}（副本）`.slice(0, 30),
      isDefault: false,
      createdAt: now,
      updatedAt: now,
    });
    setMenuTarget(null);
    showToast('已复制文风设定');
  };

  const handleExportOne = (style: WritingStyle) => {
    const safeTitle = style.name || '未命名文风';
    const lines = [`# ${safeTitle}`, '---', style.content || ''];
    if (style.example?.trim()) {
      lines.push('', '【示例】', style.example.trim());
    }
    const safeName = safeTitle.replace(/[\\/:*?"<>|]/g, '_');
    downloadFile(`mielle-style-${safeName}.txt`, lines.join('\n'));
    setMenuTarget(null);
    showToast('已导出文风 .txt');
  };

  const handleExportAll = () => {
    if (styles.length === 0) {
      showToast('暂无可导出的文风设定');
      return;
    }
    const payload = styles.map(({ name, content, example, isDefault }) => ({
      name: name || '未命名文风',
      content: content || '',
      example,
      isDefault,
    }));
    downloadFile(
      `mielle-styles-${formatDateYmd()}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
    showToast(`已导出 ${styles.length} 条文风设定`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast('导入文件不能超过 2MB');
      return;
    }
    try {
      const text = await file.text();
      const baseName = file.name.replace(/\.(txt|md|json)$/i, '') || '导入文风';
      const parsed = parseStyleText(text, baseName);
      if (parsed.length === 0) {
        showToast('未识别到有效的文风内容');
        return;
      }
      setParsedItems(parsed);
    } catch {
      showToast('文件读取失败');
    }
  };

  const handleParsePaste = () => {
    const parsed = parseStyleText(pasteText, '粘贴导入文风');
    if (parsed.length === 0) {
      showToast('请输入有效文风内容后再解析');
      return;
    }
    setParsedItems(parsed);
  };

  const resolveUniqueName = (baseName: string, used: Set<string>): string => {
    let idx = 2;
    let candidate = `${baseName.slice(0, 27)}-${idx}`;
    while (used.has(candidate)) {
      idx += 1;
      candidate = `${baseName.slice(0, 26)}-${idx}`;
    }
    return candidate;
  };

  const handleConfirmImport = async () => {
    if (parsedItems.length === 0) return;
    const now = Date.now();
    const existingByName = new Map(styles.map((s) => [s.name, s]));
    const usedNames = new Set(styles.map((s) => s.name));
    let importedCount = 0;

    for (let i = 0; i < parsedItems.length; i++) {
      const item = parsedItems[i];
      const existing = existingByName.get(item.name);

      if (existing) {
        if (conflictPolicy === 'skip') continue;
        if (conflictPolicy === 'overwrite') {
          await saveStyle({
            ...existing,
            content: item.content,
            example: item.example,
            updatedAt: now + i,
          });
          importedCount++;
          continue;
        }
        const renamed = resolveUniqueName(item.name, usedNames);
        usedNames.add(renamed);
        await saveStyle({
          id: uid('style'),
          name: renamed,
          content: item.content,
          example: item.example,
          isDefault: false,
          createdAt: now + i,
          updatedAt: now + i,
        });
        importedCount++;
      } else {
        usedNames.add(item.name);
        await saveStyle({
          id: uid('style'),
          name: item.name,
          content: item.content,
          example: item.example,
          isDefault: Boolean(item.isDefault) && styles.every((s) => !s.isDefault),
          createdAt: now + i,
          updatedAt: now + i,
        });
        importedCount++;
      }
    }

    setImportOpen(false);
    setPasteText('');
    setParsedItems([]);
    showToast(importedCount > 0 ? `成功导入 ${importedCount} 条文风` : '已跳过重复项');
  };

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-[var(--bg)]">
      <SubPageTopBar
        title="文风设定"
        onBack={onBack}
        rightAction="plus"
        onRightClick={onNewStyle}
        scrolled={scrolled}
      />

      <main
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
      >
        <div className="max-w-[720px] mx-auto w-full px-4 pt-3 pb-[calc(96px+env(safe-area-inset-bottom))] space-y-3">
          <p className="text-[12px] text-[var(--text-3)] px-1">
            用于 AI 创作时的文风约束，可在生成前自由切换
          </p>

          {/* 搜索框 */}
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--text-3)] stroke-[1.5] absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索文风名称或内容"
              className="w-full h-[44px] pl-10 pr-4 rounded-full bg-[var(--surface-2)] text-[14px] text-[var(--text-1)] placeholder:text-[var(--text-4)]"
            />
          </div>

          {filteredStyles.length === 0 ? (
            <Card className="py-14 flex flex-col items-center justify-center text-center">
              <div className="w-12 h-12 rounded-full bg-[var(--surface-2)] flex items-center justify-center text-[var(--text-3)] mb-3">
                <Feather className="w-6 h-6 stroke-[1.5]" />
              </div>
              <p className="text-[15px] font-semibold text-[var(--text-1)]">
                {styles.length === 0 ? '还没有文风设定' : '没有匹配的文风'}
              </p>
              <p className="text-[12px] text-[var(--text-3)] mt-1 mb-5">
                {styles.length === 0
                  ? '沉淀你的叙事腔调、句式节奏与禁忌风格'
                  : '换个关键词试试看'}
              </p>
              {styles.length === 0 && (
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={onNewStyle}
                    className="h-[40px] px-5 rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
                  >
                    新建文风
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setParsedItems([]);
                      setImportOpen(true);
                    }}
                    className="h-[40px] px-4 rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] text-[var(--text-2)]"
                  >
                    导入文风
                  </button>
                </div>
              )}
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredStyles.map((style) => (
                <Card
                  key={style.id}
                  onClick={() => onEditStyle(style)}
                  className="p-[14px]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="text-[16px] font-bold text-[var(--text-1)] truncate">
                        {style.name}
                      </h3>
                      {style.isDefault && (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[10px] font-medium shrink-0">
                          默认
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label="文风更多操作"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuTarget(style);
                      }}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] shrink-0"
                    >
                      <MoreHorizontal className="w-4 h-4 stroke-[1.5]" />
                    </button>
                  </div>

                  <p className="mt-1.5 text-[13px] text-[var(--text-2)] line-clamp-2 leading-relaxed">
                    {style.content || ''}
                  </p>

                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--text-4)] tabular-nums">
                    <span>
                      {(style.content || '').length} 字
                      {style.example ? ' · 含示例' : ''}
                    </span>
                    <span>
                      {new Date(style.updatedAt || style.createdAt || Date.now()).toLocaleDateString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                      })}
                    </span>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* 底部导入导出栏 */}
      <footer className="flex-none border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-[8px] px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] z-40">
        <div className="max-w-[720px] mx-auto w-full grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setParsedItems([]);
              setImportOpen(true);
            }}
            className="h-[44px] rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-2)] flex items-center justify-center gap-1.5 hover:bg-[var(--surface-hover)]"
          >
            <Upload className="w-4 h-4 stroke-[1.5]" />
            <span>导入文风</span>
          </button>
          <button
            type="button"
            onClick={handleExportAll}
            className="h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold flex items-center justify-center gap-1.5 hover:opacity-90"
          >
            <Download className="w-4 h-4 stroke-[1.5]" />
            <span>导出全部</span>
          </button>
        </div>
      </footer>

      {/* 单条操作抽屉 */}
      <BottomSheet
        open={!!menuTarget}
        onClose={() => setMenuTarget(null)}
        title={menuTarget?.name || '文风操作'}
      >
        {menuTarget && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const target = menuTarget;
                setMenuTarget(null);
                onEditStyle(target);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] font-medium text-[var(--text-1)] flex items-center gap-3"
            >
              <FileText className="w-4 h-4 stroke-[1.5]" />
              <span>编辑文风</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const nextId = menuTarget.isDefault ? null : menuTarget.id;
                await setDefaultStyle(nextId);
                setMenuTarget(null);
                showToast(nextId ? '已设为默认文风' : '已取消默认文风');
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] font-medium text-[var(--text-1)] flex items-center gap-3"
            >
              <Star className="w-4 h-4 stroke-[1.5]" />
              <span>{menuTarget.isDefault ? '取消默认文风' : '设为默认文风'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleDuplicate(menuTarget)}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] font-medium text-[var(--text-1)] flex items-center gap-3"
            >
              <Copy className="w-4 h-4 stroke-[1.5]" />
              <span>复制一份</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportOne(menuTarget)}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] font-medium text-[var(--text-1)] flex items-center gap-3"
            >
              <Download className="w-4 h-4 stroke-[1.5]" />
              <span>导出为 .txt</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuTarget;
                setMenuTarget(null);
                setDeleteTarget(target);
              }}
              className="w-full h-[46px] px-4 rounded-[12px] bg-[var(--surface-2)] text-left text-[14px] font-medium text-[var(--text-2)] flex items-center gap-3"
            >
              <Trash2 className="w-4 h-4 stroke-[1.5]" />
              <span>删除文风</span>
            </button>
          </div>
        )}
      </BottomSheet>

      {/* 导入文风抽屉 */}
      <BottomSheet
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="导入文风设定"
      >
        <div className="space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.json,text/plain,application/json"
            className="hidden"
            onChange={handleImportFile}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full h-[44px] rounded-[12px] border border-dashed border-[var(--border-deep)] bg-[var(--surface-2)] text-[13px] font-medium text-[var(--text-1)] flex items-center justify-center gap-2"
          >
            <Upload className="w-4 h-4 stroke-[1.5]" />
            <span>选择本地文件（.txt / .md / .json，≤2MB）</span>
          </button>

          <div>
            <label className="block text-[12px] text-[var(--text-3)] mb-1.5">
              或直接粘贴文本 / JSON
            </label>
            <textarea
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={`# 文风名称\n---\n句式短促冷峻，少用形容词...\n\n【示例】\n夜风穿过空巷。`}
              className="w-full p-3 rounded-[12px] bg-[var(--surface-2)] text-[13px] font-mono text-[var(--text-1)] placeholder:text-[var(--text-4)] resize-none"
            />
            <button
              type="button"
              onClick={handleParsePaste}
              className="mt-2 h-[36px] px-4 rounded-full border border-[var(--border-deep)] text-[12px] font-medium text-[var(--text-2)]"
            >
              解析粘贴内容
            </button>
          </div>

          {parsedItems.length > 0 && (
            <div className="pt-3 border-t border-[var(--divider)] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-[var(--text-1)]">
                  解析预览（{parsedItems.length} 条）
                </span>
                {conflictCount > 0 && (
                  <span className="text-[11px] text-[var(--text-3)]">
                    含 {conflictCount} 条同名冲突
                  </span>
                )}
              </div>

              <div className="max-h-[160px] overflow-y-auto space-y-2">
                {parsedItems.map((item, i) => (
                  <div
                    key={`${item.name}-${i}`}
                    className="p-2.5 rounded-[10px] border border-[var(--border)] bg-[var(--surface)]"
                  >
                    <div className="text-[13px] font-semibold text-[var(--text-1)]">
                      {item.name}
                    </div>
                    <div className="text-[12px] text-[var(--text-3)] line-clamp-2 mt-0.5">
                      {item.content}
                    </div>
                  </div>
                ))}
              </div>

              {conflictCount > 0 && (
                <div>
                  <div className="text-[12px] text-[var(--text-3)] mb-1.5">
                    同名冲突处理（应用到全部冲突项）
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { val: 'rename' as const, label: '重命名 -2' },
                      { val: 'overwrite' as const, label: '覆盖原设定' },
                      { val: 'skip' as const, label: '跳过重复' },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => setConflictPolicy(opt.val)}
                        className={`h-[36px] rounded-[10px] border text-[12px] ${
                          conflictPolicy === opt.val
                            ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--on-ink)] font-semibold'
                            : 'border-[var(--border)] text-[var(--text-2)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleConfirmImport}
                className="w-full h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold"
              >
                确认导入
              </button>
            </div>
          )}
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={!!deleteTarget}
        title="删除文风设定"
        description={`确定删除「${deleteTarget?.name || ''}」吗？删除后无法恢复，已选过该文风的书籍将自动回退默认或无文风。`}
        confirmLabel="删除"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteStyle(deleteTarget.id);
            showToast('已删除文风设定');
          }
          setDeleteTarget(null);
        }}
      />
    </div>
  );
};
