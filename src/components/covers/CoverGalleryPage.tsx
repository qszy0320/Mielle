import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, Link2, MoreHorizontal, Plus, Upload } from 'lucide-react';
import type { Book, CoverItem } from '../../types/mielle';
import { deleteFromStore, putToStore, saveBookSafe } from '../../db/mielleDb';
import { compressCoverImage } from '../../utils/imageCompress';
import { BottomSheet } from '../ui/BottomSheet';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useToast } from '../ui/ToastProvider';

interface CoverGalleryPageProps {
  covers: CoverItem[];
  books: Book[];
  grayscaleCovers?: boolean;
  onBack: () => void;
  onReload: () => Promise<void>;
}

export function CoverGalleryPage({
  covers,
  books,
  grayscaleCovers = false,
  onBack,
  onReload,
}: CoverGalleryPageProps) {
  const { showToast } = useToast();
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlNameInput, setUrlNameInput] = useState('');
  const [menuCover, setMenuCover] = useState<CoverItem | null>(null);
  const [renameCover, setRenameCover] = useState<CoverItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [assignBookCover, setAssignBookCover] = useState<CoverItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    cover: CoverItem;
    refCount: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const refCountMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const b of books) {
      if (b.coverType === 'gallery' && b.coverRef) {
        map[b.coverRef] = (map[b.coverRef] || 0) + 1;
      }
    }
    return map;
  }, [books]);

  const handleBatchUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    let added = 0;
    for (const file of Array.from(files)) {
      try {
        const compressed = await compressCoverImage(file, 400 * 1024);
        const item: CoverItem = {
          id: `cover-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name.replace(/\.[^.]+$/, '') || '自定义封面',
          group: 'mine',
          dataUrl: compressed,
          isPreset: false,
          createdAt: Date.now() + added,
        };
        await putToStore('covers', item);
        added += 1;
      } catch (err) {
        showToast(err instanceof Error ? err.message : `上传 ${file.name} 失败`);
      }
    }
    if (added > 0) {
      await onReload();
      setAddSheetOpen(false);
      showToast(`已添加 ${added} 张封面`);
    }
  };

  const handleAddUrlCover = async () => {
    const url = urlInput.trim();
    if (!/^https?:\/\//i.test(url)) {
      showToast('请输入以 http:// 或 https:// 开头的图片链接');
      return;
    }
    const item: CoverItem = {
      id: `cover-url-${Date.now()}`,
      name: urlNameInput.trim() || '网络封面',
      group: 'mine',
      dataUrl: url,
      isPreset: false,
      createdAt: Date.now(),
    };
    await putToStore('covers', item);
    await onReload();
    setUrlInput('');
    setUrlNameInput('');
    setAddSheetOpen(false);
    showToast('已添加网络封面');
  };

  const executeDeleteCover = async (cover: CoverItem) => {
    // Books pointing to this coverRef will automatically fall back to grayscale placeholder
    await deleteFromStore('covers', cover.id);
    await onReload();
    showToast('封面已删除');
  };

  const startLongPress = (cover: CoverItem) => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setMenuCover(cover);
    }, 480);
  };
  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  return (
    <div className="animate-subpage-enter mx-auto max-w-4xl px-4 pb-32 pt-2">
      <header className="sticky top-0 z-20 -mx-4 flex items-center justify-between border-b border-[var(--border-l2)] bg-[var(--bg-canvas)]/90 px-4 py-3 backdrop-blur-md">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回"
          className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <h1 className="text-[17px] font-semibold text-[var(--text-l3)]">封面图集</h1>
        <button
          type="button"
          onClick={() => setAddSheetOpen(true)}
          aria-label="添加封面"
          className="pressable flex h-9 w-9 items-center justify-center rounded-full text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
        >
          <Plus className="h-5 w-5" />
        </button>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handleBatchUpload(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5">
        {covers.map((cover, idx) => {
          const refCount = refCountMap[cover.id] || 0;
          return (
            <div
              key={cover.id}
              style={idx < 8 ? { animationDelay: `${idx * 30}ms` } : undefined}
              className={idx < 8 ? 'animate-list-item' : ''}
              onPointerDown={() => startLongPress(cover)}
              onPointerUp={cancelLongPress}
              onPointerLeave={cancelLongPress}
            >
              <div className="group relative aspect-[3/4] w-full overflow-hidden rounded-[6px] border border-[var(--border-l2)] bg-[var(--bg-l1)]">
                <img
                  src={cover.dataUrl}
                  alt={cover.name}
                  referrerPolicy="no-referrer"
                  className={`h-full w-full object-cover ${
                    grayscaleCovers ? 'grayscale' : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setMenuCover(cover)}
                  aria-label="封面操作"
                  className="pressable absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-l2)] bg-[var(--bg-canvas)]/90 text-[var(--text-l3)]"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-1.5 truncate text-[12px] font-medium text-[var(--text-l3)]">
                {cover.name}
              </div>
              <div className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                {refCount} 本在用{cover.isPreset ? ' · 预置' : ''}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Cover Sheet */}
      <BottomSheet
        open={addSheetOpen}
        onClose={() => setAddSheetOpen(false)}
        title="添加封面"
      >
        <div className="space-y-4 p-4 pb-8">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="pressable flex h-12 w-full items-center justify-center gap-2 rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] text-[14px] font-medium text-[var(--text-l3)]"
          >
            <Upload className="h-4 w-4" />
            <span>批量上传本地图片（单张自动压缩 ≤ 400KB）</span>
          </button>

          <div className="space-y-2 rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] p-3.5">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-l3)]">
              <Link2 className="h-4 w-4" />
              <span>添加网络链接</span>
            </div>
            <input
              type="text"
              value={urlNameInput}
              onChange={(e) => setUrlNameInput(e.target.value)}
              placeholder="封面名称（可选）"
              className="h-9 w-full rounded-[8px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[13px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
            />
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://example.com/cover.jpg"
              className="h-9 w-full rounded-[8px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[13px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
            />
            <button
              type="button"
              onClick={handleAddUrlCover}
              className="pressable h-10 w-full rounded-[10px] bg-[var(--ink-black)] text-[13px] font-medium text-[var(--bg-canvas)]"
            >
              添加到图集
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* Cover Context Menu Sheet */}
      <BottomSheet
        open={menuCover !== null}
        onClose={() => setMenuCover(null)}
        title={menuCover?.name || '封面操作'}
      >
        {menuCover && (
          <div className="space-y-2 p-4 pb-8">
            <button
              type="button"
              onClick={() => {
                setAssignBookCover(menuCover);
                setMenuCover(null);
              }}
              className="pressable w-full rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4 py-3 text-left text-[14px] text-[var(--text-l3)]"
            >
              设为某书封面
            </button>
            <button
              type="button"
              onClick={() => {
                setRenameCover(menuCover);
                setRenameValue(menuCover.name);
                setMenuCover(null);
              }}
              className="pressable w-full rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4 py-3 text-left text-[14px] text-[var(--text-l3)]"
            >
              重命名
            </button>
            {!menuCover.isPreset ? (
              <button
                type="button"
                onClick={() => {
                  const count = refCountMap[menuCover.id] || 0;
                  const target = menuCover;
                  setMenuCover(null);
                  if (count > 0) {
                    setDeleteTarget({ cover: target, refCount: count });
                  } else {
                    executeDeleteCover(target);
                  }
                }}
                className="pressable w-full rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-4 py-3 text-left text-[14px] font-medium text-[var(--text-l3)]"
              >
                删除
              </button>
            ) : (
              <div className="rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-4 py-3 text-[13px] text-[var(--text-muted)]">
                内置预置灰阶封面不可删除
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      {/* Assign to Book Sheet */}
      <BottomSheet
        open={assignBookCover !== null}
        onClose={() => setAssignBookCover(null)}
        title="设为某书封面"
      >
        <div className="space-y-2 p-4 pb-8">
          {books.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              暂无书籍可设置
            </p>
          ) : (
            books.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={async () => {
                  if (!assignBookCover) return;
                  await saveBookSafe(
                    {
                      ...b,
                      coverType: 'gallery',
                      coverRef: assignBookCover.id,
                    },
                    b.updatedAt
                  );
                  await onReload();
                  setAssignBookCover(null);
                  showToast(`已设为《${b.title}》封面`);
                }}
                className="pressable flex w-full items-center justify-between rounded-[12px] border border-[var(--border-l2)] bg-[var(--bg-canvas)] px-4 py-3 text-left text-[14px] text-[var(--text-l3)] hover:bg-[var(--bg-l1)]"
              >
                <span className="truncate font-medium">{b.title}</span>
                <span className="text-[12px] text-[var(--text-muted)]">选择</span>
              </button>
            ))
          )}
        </div>
      </BottomSheet>

      {/* Rename Sheet */}
      <BottomSheet
        open={renameCover !== null}
        onClose={() => setRenameCover(null)}
        title="重命名封面"
      >
        <div className="space-y-3 p-4 pb-8">
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            className="h-10 w-full rounded-[10px] border border-[var(--border-l2)] bg-[var(--bg-l1)] px-3 text-[14px] text-[var(--text-l3)] outline-none focus:border-[var(--ink-black)]"
          />
          <button
            type="button"
            onClick={async () => {
              if (!renameCover || !renameValue.trim()) return;
              await putToStore('covers', {
                ...renameCover,
                name: renameValue.trim(),
              });
              await onReload();
              setRenameCover(null);
              showToast('已重命名');
            }}
            className="pressable h-11 w-full rounded-[12px] bg-[var(--ink-black)] text-[14px] font-medium text-[var(--bg-canvas)]"
          >
            保存
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="确认删除封面"
        description={`有 ${deleteTarget?.refCount ?? 0} 本书正在使用，删除后这些书将回退为默认封面。`}
        confirmLabel="删除"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await executeDeleteCover(deleteTarget.cover);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
