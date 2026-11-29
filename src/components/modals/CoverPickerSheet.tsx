import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { CoverItem } from '../../types/models';
import { BlobImage } from '../ui/BlobImage';
import { PresetCoverArtwork } from '../ui/BookCover';
import { BottomSheet } from '../ui/CommonUI';

interface CoverPickerSheetProps {
  open: boolean;
  selectedCoverId?: string;
  onSelect: (coverId: string) => void;
  onClose: () => void;
  onManageGallery: () => void;
}

type GalleryFilter = 'all' | 'preset' | 'mine';

export const CoverPickerSheet: React.FC<CoverPickerSheetProps> = ({
  open,
  selectedCoverId,
  onSelect,
  onClose,
  onManageGallery,
}) => {
  const { covers } = useApp();
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<GalleryFilter>('all');
  const [draftSelectedId, setDraftSelectedId] = useState<string>(selectedCoverId || '');

  useEffect(() => {
    if (open) {
      setDraftSelectedId(selectedCoverId || '');
      setSearch('');
    }
  }, [open, selectedCoverId]);

  const filteredCovers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return covers.filter((item) => {
      if (group === 'preset' && !item.isPreset) return false;
      if (group === 'mine' && item.isPreset) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [covers, group, search]);

  const renderThumbnail = (item: CoverItem) => {
    if (item.sourceType === 'preset') {
      return <PresetCoverArtwork presetIndex={item.presetIndex ?? 0} className="w-full h-full" />;
    }
    const src = item.dataUrl || item.url;
    if (!item.imageId && !src) {
      return <PresetCoverArtwork presetIndex={0} className="w-full h-full" />;
    }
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

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="选择封面"
      maxHeightClass="max-h-[85vh]"
      headerRight={
        <button
          type="button"
          onClick={() => {
            onClose();
            onManageGallery();
          }}
          className="text-[13px] text-[var(--text-3)] hover:text-[var(--text-1)] inline-flex items-center gap-0.5 text-btn whitespace-nowrap"
        >
          <span>管理图集</span>
          <ChevronRight className="w-3.5 h-3.5 stroke-[1.5]" />
        </button>
      }
    >
      <div className="space-y-3">
        {/* 搜索框 */}
        <div className="h-[38px] rounded-[10px] bg-[var(--surface-2)] border border-[var(--border)] px-3 flex items-center gap-2">
          <Search className="w-4 h-4 text-[var(--text-3)] shrink-0 stroke-[1.5]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索封面名称"
            className="w-full bg-transparent text-[13px] text-[var(--text-1)] placeholder:text-[var(--text-4)]"
          />
        </div>

        {/* 分组筛选 */}
        <div className="flex items-center gap-2">
          {(
            [
              { id: 'all', label: '全部' },
              { id: 'preset', label: '预置' },
              { id: 'mine', label: '我的' },
            ] as { id: GalleryFilter; label: string }[]
          ).map((tab) => {
            const active = group === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setGroup(tab.id)}
                className={`h-[30px] px-3.5 rounded-full text-[12px] border pressable ${
                  active
                    ? 'bg-[var(--ink)] text-[var(--on-ink)] border-[var(--ink)] font-medium'
                    : 'bg-[var(--surface)] text-[var(--text-3)] border-[var(--border-deep)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* 内容网格或空状态 */}
        {covers.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <div className="text-[13px] text-[var(--text-3)]">图集为空，去添加封面</div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onManageGallery();
              }}
              className="h-[36px] px-5 rounded-full bg-[var(--ink)] text-[var(--on-ink)] text-[13px] font-medium pressable"
            >
              去添加封面
            </button>
          </div>
        ) : filteredCovers.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <div className="text-[13px] text-[var(--text-3)]">
              {group === 'mine' && !search.trim() ? '暂无自定义封面' : '未找到匹配的封面'}
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onManageGallery();
              }}
              className="h-[34px] px-4 rounded-full border border-[var(--border-deep)] text-[12px] text-[var(--text-2)] pressable"
            >
              前往封面图集添加
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2.5">
            {filteredCovers.map((item) => {
              const selected = draftSelectedId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDraftSelectedId(item.id)}
                  className="text-left group pressable"
                >
                  <div
                    className={`relative aspect-[3/4] rounded-[6px] overflow-hidden bg-[var(--surface-2)] ${
                      selected
                        ? 'border-2 border-[#111114]'
                        : 'border border-[#ECECEF]'
                    }`}
                  >
                    {renderThumbnail(item)}
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-[#111114] border border-white animate-check-pop"
                      />
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--text-3)] truncate px-0.5">
                    {item.name}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* 底部确定按钮 */}
        <div className="pt-2">
          <button
            type="button"
            disabled={!draftSelectedId}
            onClick={() => {
              if (!draftSelectedId) return;
              onSelect(draftSelectedId);
              onClose();
            }}
            className={`w-full h-[44px] rounded-full text-[14px] font-semibold pressable ${
              draftSelectedId
                ? 'bg-[var(--ink)] text-[var(--on-ink)]'
                : 'bg-[var(--surface-2)] text-[var(--text-4)] cursor-not-allowed'
            }`}
          >
            确定
          </button>
        </div>
      </div>
    </BottomSheet>
  );
};
