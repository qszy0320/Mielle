import React, { useMemo, useRef, useState } from 'react';
import { Copy, Download, Edit3, Globe, Plus, Trash2, Upload } from 'lucide-react';
import { BottomSheet, ConfirmDialog } from '../components/ui/CommonUI';
import { SubPageTopBar, ThreeDotsIcon } from '../components/ui/TopBar';
import { useApp } from '../context/AppContext';
import { WorldBook } from '../types/models';
import { uid } from '../utils/format';
import {
  exportWorldBookFile,
  getWorldBookDepthStats,
  getWorldBookSummary,
  parseImportedWorldBooks,
  sortWorldBooks,
} from '../utils/worldbook';

interface WorldBookListViewProps {
  onBack: () => void;
  onCreate: () => void;
  onEdit: (worldBookId: string) => void;
}

export const WorldBookListView: React.FC<WorldBookListViewProps> = ({
  onBack,
  onCreate,
  onEdit,
}) => {
  const { worldBooks, saveWorldBook, deleteWorldBook, showToast } = useApp();
  const [menuTarget, setMenuTarget] = useState<WorldBook | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorldBook | null>(null);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingConflicts, setPendingConflicts] = useState<
    { incoming: WorldBook; existing: WorldBook }[]
  >([]);
  const [pendingCleanImports, setPendingCleanImports] = useState<WorldBook[]>([]);

  const sortedBooks = useMemo(() => sortWorldBooks(worldBooks), [worldBooks]);

  const handleDuplicate = async (wb: WorldBook) => {
    const now = Date.now();
    const copyName = `${wb.name.slice(0, 26)} 副本`;
    const duplicated: WorldBook = {
      ...wb,
      id: uid('wb'),
      name: copyName,
      isGlobal: false,
      entries: wb.entries.map((e, i) => ({
        ...e,
        id: uid('wbe'),
        order: i,
      })),
      createdAt: now,
      updatedAt: now,
    };
    await saveWorldBook(duplicated);
    setMenuTarget(null);
    showToast(`已复制「${duplicated.name}」`);
  };

  const handleToggleGlobal = async (wb: WorldBook) => {
    await saveWorldBook({
      ...wb,
      isGlobal: !wb.isGlobal,
      updatedAt: Date.now(),
    });
    setMenuTarget(null);
    showToast(wb.isGlobal ? '已取消全局启用' : '已设为全局世界书');
  };

  const handleExport = (wb: WorldBook) => {
    exportWorldBookFile(wb);
    setMenuTarget(null);
    showToast('已导出世界书 JSON');
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const importedList = parseImportedWorldBooks(text);
      if (importedList.length === 0) {
        showToast('文件中没有可导入的世界书');
        return;
      }

      const conflicts: { incoming: WorldBook; existing: WorldBook }[] = [];
      const clean: WorldBook[] = [];

      for (const incoming of importedList) {
        const existing = worldBooks.find(
          (w) => w.id === incoming.id || w.name.trim() === incoming.name.trim()
        );
        if (existing) {
          conflicts.push({ incoming, existing });
        } else {
          clean.push(incoming);
        }
      }

      if (conflicts.length > 0) {
        setPendingCleanImports(clean);
        setPendingConflicts(conflicts);
      } else {
        for (const wb of clean) {
          await saveWorldBook(wb);
        }
        showToast(`成功导入 ${clean.length} 本世界书`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败，请检查 JSON 格式');
    }
  };

  const resolveConflict = async (action: 'overwrite' | 'rename' | 'skip') => {
    const current = pendingConflicts[0];
    if (!current) return;
    const rest = pendingConflicts.slice(1);

    if (action === 'overwrite') {
      await saveWorldBook({
        ...current.incoming,
        id: current.existing.id,
        updatedAt: Date.now(),
      });
    } else if (action === 'rename') {
      const now = Date.now();
      await saveWorldBook({
        ...current.incoming,
        id: uid('wb'),
        name: `${current.incoming.name.slice(0, 24)}(导入)`,
        entries: current.incoming.entries.map((e, i) => ({ ...e, id: uid('wbe'), order: i })),
        createdAt: now,
        updatedAt: now,
      });
    }

    if (rest.length > 0) {
      setPendingConflicts(rest);
    } else {
      for (const wb of pendingCleanImports) {
        await saveWorldBook(wb);
      }
      setPendingConflicts([]);
      setPendingCleanImports([]);
      showToast('世界书导入完成');
    }
  };

  const currentConflict = pendingConflicts[0];

  return (
    <div className="min-h-screen bg-[var(--bg)] flex flex-col">
      <SubPageTopBar
        title="世界书"
        onBack={onBack}
        rightAction="custom"
        rightNode={
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              aria-label="导入世界书"
              title="导入世界书 JSON"
              className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] transition-colors"
            >
              <Upload className="w-[18px] h-[18px] stroke-[1.5]" />
            </button>
            <button
              type="button"
              onClick={onCreate}
              aria-label="新建世界书"
              className="w-[36px] h-[36px] rounded-full flex items-center justify-center hover:bg-[var(--surface-2)] transition-colors"
            >
              <Plus className="w-[22px] h-[22px] stroke-[1.5]" />
            </button>
          </div>
        }
      />

      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportFiles}
      />

      <main className="flex-1 px-4 py-4 max-w-2xl mx-auto w-full pb-12">
        <p className="text-[13px] text-[#8C8C94] leading-relaxed mb-3 px-0.5">
          世界书可被多本书共用，开启全局后所有作品生成时都会读取
        </p>

        {sortedBooks.length === 0 ? (
          <div className="mt-16 flex flex-col items-center justify-center text-center px-6">
            <div className="w-16 h-16 rounded-2xl bg-[var(--surface-2)] border border-[var(--border)] flex items-center justify-center text-[#B4B4BA] mb-4">
              <svg
                width="32"
                height="32"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v7" />
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H11" />
                <circle cx="17" cy="17" r="2.2" />
                <path d="M17 12.8v1.3M17 19.9v1.3M12.8 17h1.3M19.9 17h1.3M14 14l.9.9M19.1 19.1l.9.9M20 14l-.9.9M14.9 19.1l-.9.9" />
              </svg>
            </div>
            <p className="text-[14px] text-[#8C8C94] mb-5">还没有世界书</p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onCreate}
                className="h-[42px] px-6 rounded-full bg-[#111114] text-white text-[14px] font-semibold pressable"
              >
                新建世界书
              </button>
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="h-[42px] px-5 rounded-full border border-[var(--border-deep)] bg-[var(--surface)] text-[14px] font-medium text-[var(--text-2)] pressable"
              >
                导入 JSON
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {sortedBooks.map((wb) => {
              const stats = getWorldBookDepthStats(wb);
              return (
                <div
                  key={wb.id}
                  onClick={() => onEdit(wb.id)}
                  className="bg-[var(--surface)] border border-[#ECECEF] rounded-[16px] p-4 cursor-pointer hover:bg-[var(--surface-hover)] transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <h3 className="text-[16px] font-semibold text-[var(--text-1)] truncate">
                      {wb.name}
                    </h3>
                    {wb.isGlobal && (
                      <span className="px-2 py-0.5 rounded-full bg-[#F0F0F2] text-[#55555E] text-[11px] font-medium shrink-0">
                        全局
                      </span>
                    )}
                    <span className="ml-auto text-[11px] text-[#B4B4BA] tabular-nums shrink-0">
                      {wb.entries.length} 条
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuTarget(wb);
                      }}
                      aria-label="更多操作"
                      className="w-7 h-7 -mr-1 rounded-full flex items-center justify-center text-[var(--text-3)] hover:bg-[var(--surface-2)] shrink-0"
                    >
                      <ThreeDotsIcon />
                    </button>
                  </div>
                  <p className="mt-1.5 text-[13px] text-[#8C8C94] truncate">
                    {getWorldBookSummary(wb)}
                  </p>
                  <p className="mt-2 text-[11px] text-[#B4B4BA] tabular-nums">
                    高 {stats.high} · 中 {stats.mid} · 低 {stats.low}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <BottomSheet
        open={Boolean(menuTarget)}
        onClose={() => setMenuTarget(null)}
        title={menuTarget?.name || '世界书操作'}
      >
        {menuTarget && (
          <div className="space-y-1 pb-2">
            <button
              type="button"
              onClick={() => {
                const id = menuTarget.id;
                setMenuTarget(null);
                onEdit(id);
              }}
              className="w-full h-[46px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <Edit3 className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>编辑</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDuplicate(menuTarget)}
              className="w-full h-[46px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <Copy className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>复制</span>
            </button>
            <button
              type="button"
              onClick={() => void handleToggleGlobal(menuTarget)}
              className="w-full h-[46px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <Globe className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>{menuTarget.isGlobal ? '取消全局' : '设为全局'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExport(menuTarget)}
              className="w-full h-[46px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <Download className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>导出 JSON</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuTarget;
                setMenuTarget(null);
                setDeleteTarget(target);
              }}
              className="w-full h-[46px] px-3 rounded-[10px] flex items-center gap-3 text-[14px] text-[var(--text-1)] hover:bg-[var(--surface-2)]"
            >
              <Trash2 className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>删除</span>
            </button>
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除世界书"
        description={`确定要删除世界书「${deleteTarget?.name || ''}」吗？删除后将同时解除与所有作品的关联。`}
        confirmLabel="确认删除"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          const id = deleteTarget.id;
          setDeleteTarget(null);
          await deleteWorldBook(id);
          showToast('已删除世界书');
        }}
      />

      <BottomSheet
        open={Boolean(currentConflict)}
        onClose={() => {
          setPendingConflicts([]);
          setPendingCleanImports([]);
        }}
        title="发现同名或同 ID 世界书"
      >
        {currentConflict && (
          <div className="space-y-4 pb-2">
            <p className="text-[13px] text-[var(--text-2)] leading-relaxed">
              导入的「{currentConflict.incoming.name}」与本地已有世界书「
              {currentConflict.existing.name}」冲突，请选择处理方式：
            </p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void resolveConflict('overwrite')}
                className="h-[40px] rounded-[10px] bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold"
              >
                覆盖
              </button>
              <button
                type="button"
                onClick={() => void resolveConflict('rename')}
                className="h-[40px] rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] text-[13px] font-medium text-[var(--text-1)]"
              >
                重命名导入
              </button>
              <button
                type="button"
                onClick={() => void resolveConflict('skip')}
                className="h-[40px] rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] text-[13px] text-[var(--text-3)]"
              >
                跳过
              </button>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  );
};
