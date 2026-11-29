import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ImagePlus, Link2, MoreHorizontal, Plus } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CoverItem } from '../types/models';
import { uid } from '../utils/format';
import { normalizeImageUrl, processImageBatch } from '../utils/image';
import { BlobImage } from '../components/ui/BlobImage';
import { PresetCoverArtwork } from '../components/ui/BookCover';
import { BottomSheet, ConfirmDialog } from '../components/ui/CommonUI';

interface CoverGalleryManagerViewProps {
  onBack: () => void;
}

export const CoverGalleryManagerView: React.FC<CoverGalleryManagerViewProps> = ({ onBack }) => {
  const { covers, books, saveCover, deleteCover, saveBook, showToast } = useApp();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlNameInput, setUrlNameInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');

  const [menuCover, setMenuCover] = useState<CoverItem | null>(null);
  const [assignBookCover, setAssignBookCover] = useState<CoverItem | null>(null);
  const [renameTarget, setRenameTarget] = useState<CoverItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<CoverItem | null>(null);

  const usageCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of books) {
      if (b.coverType === 'gallery' && b.coverRef) {
        map.set(b.coverRef, (map.get(b.coverRef) || 0) + 1);
      }
    }
    return map;
  }, [books]);

  const handleBatchUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setUploadProgressText(`正在处理 1/${files.length}`);

    const { succeeded, failed } = await processImageBatch(
      files,
      'cover-gallery',
      (current, total) => {
        setUploadProgressText(`正在处理 ${current}/${total}`);
      }
    );

    for (let i = 0; i < succeeded.length; i++) {
      const { file, stored } = succeeded[i];
      const baseName =
        file.name.replace(/\.[^/.]+$/, '').trim() || `封面 ${covers.length + i + 1}`;
      const now = Date.now() + i;
      await saveCover({
        id: uid('cov'),
        name: baseName.slice(0, 24),
        sourceType: 'local',
        imageId: stored.id,
        isPreset: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    setUploading(false);
    setUploadProgressText('');
    setAddSheetOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (succeeded.length > 0 && failed.length === 0) {
      showToast(`已添加 ${succeeded.length} 张封面`);
    } else if (succeeded.length > 0 && failed.length > 0) {
      showToast(`${succeeded.length} 张成功，${failed.length} 张失败（原因：${failed[0].reason}）`);
    } else if (failed.length > 0) {
      showToast(`上传失败：${failed[0].reason}`);
    }
  };

  const handleAddUrlCover = async () => {
    const normalized = normalizeImageUrl(urlInput);
    if (!normalized) {
      showToast('请输入图片链接');
      return;
    }
    setUploading(true);
    const loaded = await new Promise<boolean>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = normalized;
    });
    setUploading(false);
    if (!loaded) {
      showToast('图片加载失败，请检查链接或跨域权限');
      return;
    }

    const now = Date.now();
    await saveCover({
      id: uid('cov'),
      name: urlNameInput.trim() || `网络封面 ${covers.length + 1}`,
      sourceType: 'url',
      url: normalized,
      isPreset: false,
      createdAt: now,
      updatedAt: now,
    });
    setUrlInput('');
    setUrlNameInput('');
    setAddSheetOpen(false);
    showToast('已添加到封面图集');
  };

  const handleAssignToBook = async (bookId: string) => {
    if (!assignBookCover) return;
    const book = books.find((b) => b.id === bookId);
    if (!book) return;
    await saveBook({
      ...book,
      coverType: 'gallery',
      coverRef: assignBookCover.id,
      coverImageId: undefined,
      coverDataUrl: undefined,
      coverUrl: undefined,
      updatedAt: Date.now(),
    });
    setAssignBookCover(null);
    showToast(`已设为《${book.title}》封面`);
  };

  const handleConfirmRename = async () => {
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      showToast('名称不能为空');
      return;
    }
    await saveCover({
      ...renameTarget,
      name: trimmed.slice(0, 24),
    });
    setRenameTarget(null);
    showToast('已重命名');
  };

  const handleRequestDelete = async (cover: CoverItem) => {
    if (cover.isPreset) {
      showToast('预置封面不可删除');
      return;
    }
    const used = usageCountMap.get(cover.id) || 0;
    if (used > 0) {
      setDeleteTarget(cover);
      return;
    }
    await deleteCover(cover.id);
    showToast('封面已删除');
  };

  const renderCoverThumb = (item: CoverItem) => {
    if (item.sourceType === 'preset') {
      return <PresetCoverArtwork presetIndex={item.presetIndex ?? 0} className="w-full h-full" />;
    }
    const src = item.dataUrl || item.url;
    if (!item.imageId && !src) return <PresetCoverArtwork presetIndex={0} className="w-full h-full" />;
    return (
      <BlobImage
        imageId={item.imageId}
        srcFallback={src}
        variant="thumb"
        alt={item.name}
        className="w-full h-full object-cover"
      />
    );
  };

  const startLongPress = (item: CoverItem) => {
    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setMenuCover(item);
    }, 480);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  return (
    <div className="min-h-full bg-[var(--bg)] pb-20 animate-subpage-enter">
      {/* 顶部栏 */}
      <header className="sticky top-0 z-20 bg-[var(--bg)]/95 backdrop-blur-[8px] border-b border-[var(--border)] px-4 h-[52px] flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="h-9 px-1 -ml-1 flex items-center gap-1 text-[14px] text-[var(--text-2)] text-btn"
        >
          <ChevronLeft className="w-5 h-5 stroke-[1.75]" />
          <span>返回</span>
        </button>
        <h1 className="text-[16px] font-bold text-[var(--text-1)]">封面图集</h1>
        <button
          type="button"
          onClick={() => setAddSheetOpen(true)}
          aria-label="添加封面"
          className="w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-1)] hover:bg-[var(--surface-2)] pressable"
        >
          <Plus className="w-5 h-5 stroke-[1.75]" />
        </button>
      </header>

      <div className="max-w-[720px] mx-auto px-4 pt-4">
        <div className="grid grid-cols-3 gap-3">
          {covers.map((item) => {
            const usedCount = usageCountMap.get(item.id) || 0;
            return (
              <div
                key={item.id}
                onPointerDown={() => startLongPress(item)}
                onPointerUp={cancelLongPress}
                onPointerCancel={cancelLongPress}
                onPointerLeave={cancelLongPress}
                className="select-none"
              >
                <div className="relative aspect-[3/4] rounded-[6px] overflow-hidden border border-[#ECECEF] bg-[var(--surface-2)]">
                  {renderCoverThumb(item)}
                  <button
                    type="button"
                    aria-label={`${item.name} 操作`}
                    onClick={() => setMenuCover(item)}
                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-[var(--surface)]/90 border border-[var(--border-deep)] flex items-center justify-center text-[var(--text-2)] pressable"
                  >
                    <MoreHorizontal className="w-3.5 h-3.5 stroke-[1.75]" />
                  </button>
                </div>
                <div className="mt-1.5 px-0.5 flex items-center justify-between gap-1">
                  <span className="text-[12px] font-medium text-[var(--text-2)] truncate">
                    {item.name}
                  </span>
                  {item.isPreset && (
                    <span className="text-[10px] text-[var(--text-4)] shrink-0">预置</span>
                  )}
                </div>
                <div className="px-0.5 text-[11px] text-[var(--text-3)] tabular-nums">
                  {usedCount > 0 ? `${usedCount} 本在用` : '未被使用'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 添加封面底部抽屉 */}
      <BottomSheet
        open={addSheetOpen}
        onClose={() => !uploading && setAddSheetOpen(false)}
        title="添加封面到图集"
      >
        <div className="space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
            className="hidden"
            onChange={(e) => handleBatchUpload(e.target.files)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="w-full h-[54px] rounded-[12px] border border-[var(--border-deep)] bg-[var(--surface-2)] px-4 flex items-center justify-center gap-2 text-[14px] font-medium text-[var(--text-1)] pressable"
          >
            <ImagePlus className="w-4 h-4 stroke-[1.5]" />
            <span>{uploading ? uploadProgressText || '处理中…' : '批量上传本地图片（单张压缩 ≤160KB）'}</span>
          </button>

          <div className="pt-2 border-t border-[var(--divider)] space-y-2.5">
            <div className="text-[13px] font-medium text-[var(--text-2)] flex items-center gap-1.5">
              <Link2 className="w-4 h-4 stroke-[1.5] text-[var(--text-3)]" />
              <span>添加网络图片链接</span>
            </div>
            <input
              type="text"
              value={urlNameInput}
              onChange={(e) => setUrlNameInput(e.target.value)}
              placeholder="封面名称（可选）"
              className="w-full h-[40px] rounded-[10px] border border-[var(--border)] bg-[var(--surface)] px-3 text-[13px]"
            />
            <div className="flex gap-2">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="输入 https:// 图片链接"
                className="flex-1 h-[40px] rounded-[10px] border border-[var(--border)] bg-[var(--surface)] px-3 text-[13px]"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={handleAddUrlCover}
                className="h-[40px] px-4 rounded-[10px] bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-semibold pressable shrink-0"
              >
                添加
              </button>
            </div>
          </div>
        </div>
      </BottomSheet>

      {/* 单张封面操作菜单 */}
      <BottomSheet
        open={Boolean(menuCover)}
        onClose={() => setMenuCover(null)}
        title={menuCover?.name || '封面操作'}
      >
        {menuCover && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const target = menuCover;
                setMenuCover(null);
                setAssignBookCover(target);
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)] text-[14px] font-medium text-[var(--text-1)] hover:bg-[var(--surface-hover)] pressable"
            >
              设为某书封面
            </button>
            <button
              type="button"
              onClick={() => {
                const target = menuCover;
                setMenuCover(null);
                setRenameValue(target.name);
                setRenameTarget(target);
              }}
              className="w-full h-[46px] rounded-[12px] border border-[var(--border)] bg-[var(--surface)] text-[14px] font-medium text-[var(--text-1)] hover:bg-[var(--surface-hover)] pressable"
            >
              重命名
            </button>
            {!menuCover.isPreset ? (
              <button
                type="button"
                onClick={() => {
                  const target = menuCover;
                  setMenuCover(null);
                  handleRequestDelete(target);
                }}
                className="w-full h-[46px] rounded-[12px] border border-[var(--border)] bg-[var(--surface-2)] text-[14px] font-medium text-[var(--text-1)] hover:bg-[var(--surface-hover)] pressable"
              >
                删除
              </button>
            ) : (
              <div className="py-2 text-center text-[12px] text-[var(--text-4)]">
                内置预置封面不可删除
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      {/* 选择要应用封面的书籍 */}
      <BottomSheet
        open={Boolean(assignBookCover)}
        onClose={() => setAssignBookCover(null)}
        title="选择要应用的书籍"
      >
        {books.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-3)]">暂无书籍</div>
        ) : (
          <div className="space-y-2">
            {books.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => handleAssignToBook(b.id)}
                className="w-full px-3.5 py-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)] flex items-center justify-between hover:bg-[var(--surface-hover)] pressable"
              >
                <span className="text-[14px] font-medium text-[var(--text-1)] truncate">
                  {b.title}
                </span>
                <span className="text-[12px] text-[var(--text-3)] shrink-0 ml-2">
                  {b.coverType === 'gallery' && b.coverRef === assignBookCover?.id ? '当前使用' : '选用'}
                </span>
              </button>
            ))}
          </div>
        )}
      </BottomSheet>

      {/* 重命名抽屉 */}
      <BottomSheet
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="重命名封面"
      >
        <div className="space-y-3">
          <input
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            maxLength={24}
            placeholder="输入封面名称"
            className="w-full h-[44px] rounded-[10px] border border-[var(--border-deep)] bg-[var(--surface)] px-3 text-[14px]"
          />
          <button
            type="button"
            onClick={handleConfirmRename}
            className="w-full h-[44px] rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[14px] font-semibold pressable"
          >
            保存名称
          </button>
        </div>
      </BottomSheet>

      {/* 被引用时的删除确认弹窗 */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除封面"
        description={
          deleteTarget
            ? `有 ${usageCountMap.get(deleteTarget.id) || 0} 本书正在使用，删除后这些书将回退为默认封面`
            : ''
        }
        confirmLabel="仍要删除"
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteCover(deleteTarget.id);
            showToast('封面已删除');
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
