import React from 'react';
import { useApp } from '../../context/AppContext';
import { Book } from '../../types/models';
import { BlobImage } from './BlobImage';

interface BookCoverProps {
  book?: Pick<
    Book,
    | 'title'
    | 'author'
    | 'coverType'
    | 'coverRef'
    | 'coverImageId'
    | 'coverDataUrl'
    | 'coverUrl'
    | 'coverPresetIndex'
  >;
  width?: number;
  height?: number;
  radius?: number;
  className?: string;
  forceOriginalColor?: boolean;
  variant?: 'thumb' | 'full';
}

// 6 套纯黑白灰极简几何封面图集（无任何彩色）
export const COVER_PRESETS = [
  { id: 0, name: '素笺', bg: '#F7F7F8', fg: '#111113', border: '#E8E8EA' },
  { id: 1, name: '墨印', bg: '#18181B', fg: '#F4F4F5', border: '#111113' },
  { id: 2, name: '石碑', bg: '#EBEBED', fg: '#2A2A2E', border: '#DCDCE0' },
  { id: 3, name: '线装', bg: '#FFFFFF', fg: '#111113', border: '#D4D4D8' },
  { id: 4, name: '雾霭', bg: '#DFDFE3', fg: '#1E1E22', border: '#D0D0D6' },
  { id: 5, name: '夜读', bg: '#2A2A2E', fg: '#FFFFFF', border: '#18181B' },
];

export const PresetCoverArtwork: React.FC<{
  presetIndex: number;
  className?: string;
}> = ({ presetIndex, className = '' }) => {
  const idx = ((presetIndex % 6) + 6) % 6;

  if (idx === 0) {
    return (
      <svg viewBox="0 0 120 160" className={`w-full h-full block ${className}`} preserveAspectRatio="none">
        <rect width="120" height="160" fill="#F7F7F8" />
        <line x1="24" y1="20" x2="24" y2="140" stroke="#D4D4D8" strokeWidth="1" />
        <line x1="29" y1="20" x2="29" y2="96" stroke="#111114" strokeWidth="1.2" opacity="0.55" />
        <circle cx="96" cy="28" r="2.5" fill="#111114" opacity="0.55" />
      </svg>
    );
  }
  if (idx === 1) {
    return (
      <svg viewBox="0 0 120 160" className={`w-full h-full block ${className}`} preserveAspectRatio="none">
        <rect width="120" height="160" fill="#18181B" />
        <rect x="16" y="18" width="88" height="124" fill="none" stroke="#52525B" strokeWidth="0.9" />
        <rect x="26" y="34" width="68" height="68" fill="none" stroke="#F4F4F5" strokeWidth="1" opacity="0.7" />
        <line x1="26" y1="122" x2="64" y2="122" stroke="#F4F4F5" strokeWidth="1.2" opacity="0.6" />
      </svg>
    );
  }
  if (idx === 2) {
    return (
      <svg viewBox="0 0 120 160" className={`w-full h-full block ${className}`} preserveAspectRatio="none">
        <rect width="120" height="160" fill="#EBEBED" />
        <rect x="0" y="96" width="120" height="22" fill="#DFDFE3" />
        <rect x="0" y="118" width="120" height="20" fill="#D4D4D8" />
        <rect x="0" y="138" width="120" height="22" fill="#C4C4CA" />
        <line x1="20" y1="36" x2="72" y2="36" stroke="#2A2A2E" strokeWidth="1.4" opacity="0.7" />
        <line x1="20" y1="44" x2="48" y2="44" stroke="#2A2A2E" strokeWidth="1" opacity="0.35" />
      </svg>
    );
  }
  if (idx === 3) {
    return (
      <svg viewBox="0 0 120 160" className={`w-full h-full block ${className}`} preserveAspectRatio="none">
        <rect width="120" height="160" fill="#FFFFFF" />
        <line x1="16" y1="0" x2="16" y2="160" stroke="#D4D4D8" strokeWidth="1" />
        <line x1="10" y1="32" x2="16" y2="32" stroke="#55555E" strokeWidth="1.2" />
        <line x1="10" y1="64" x2="16" y2="64" stroke="#55555E" strokeWidth="1.2" />
        <line x1="10" y1="96" x2="16" y2="96" stroke="#55555E" strokeWidth="1.2" />
        <line x1="10" y1="128" x2="16" y2="128" stroke="#55555E" strokeWidth="1.2" />
        <rect x="74" y="22" width="24" height="72" fill="none" stroke="#111114" strokeWidth="1" opacity="0.7" />
      </svg>
    );
  }
  if (idx === 4) {
    return (
      <svg viewBox="0 0 120 160" className={`w-full h-full block ${className}`} preserveAspectRatio="none">
        <rect width="120" height="160" fill="#DFDFE3" />
        <circle cx="98" cy="134" r="76" fill="none" stroke="#1E1E22" strokeWidth="0.9" opacity="0.22" />
        <circle cx="98" cy="134" r="52" fill="none" stroke="#1E1E22" strokeWidth="0.9" opacity="0.34" />
        <circle cx="98" cy="134" r="28" fill="none" stroke="#1E1E22" strokeWidth="1" opacity="0.48" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 120 160" className={`w-full h-full block ${className}`} preserveAspectRatio="none">
      <rect width="120" height="160" fill="#2A2A2E" />
      <line x1="0" y1="54" x2="120" y2="54" stroke="#FFFFFF" strokeWidth="0.8" opacity="0.24" />
      <line x1="42" y1="0" x2="42" y2="160" stroke="#FFFFFF" strokeWidth="0.8" opacity="0.24" />
      <rect x="42" y="54" width="38" height="52" fill="none" stroke="#FFFFFF" strokeWidth="1.1" opacity="0.55" />
    </svg>
  );
};

export const BookCover: React.FC<BookCoverProps> = ({
  book,
  width = 80,
  height = 104,
  radius = 8,
  className = '',
  variant,
}) => {
  const { covers } = useApp();
  const resolvedVariant = variant || (width >= 100 ? 'full' : 'thumb');

  const style: React.CSSProperties = {
    width,
    height,
    borderRadius: radius,
  };

  const galleryItem =
    book?.coverType === 'gallery' && book.coverRef
      ? covers.find((c) => c.id === book.coverRef)
      : undefined;

  if (galleryItem && galleryItem.sourceType === 'preset') {
    const presetIdx = galleryItem.presetIndex ?? 0;
    const preset = COVER_PRESETS[presetIdx % COVER_PRESETS.length];
    const isCompact = width <= 44;
    return (
      <div
        style={{
          ...style,
          borderColor: preset.border,
          color: preset.fg,
        }}
        className={`relative shrink-0 overflow-hidden border select-none ${className}`}
      >
        <PresetCoverArtwork presetIndex={presetIdx} className="absolute inset-0" />
        <div
          className={`relative z-10 h-full flex flex-col justify-between ${
            isCompact ? 'p-1.5' : 'p-2.5'
          }`}
        >
          <div className="my-auto">
            <div
              className={`font-bold leading-tight break-all line-clamp-3 ${
                isCompact ? 'text-[8px]' : width >= 88 ? 'text-[13px]' : 'text-[11px]'
              }`}
            >
              {book?.title || '未命名'}
            </div>
          </div>
          {!isCompact && book?.author && (
            <div className="text-[9px] truncate opacity-70" style={{ color: preset.fg }}>
              {book.author}
            </div>
          )}
        </div>
      </div>
    );
  }

  const imageId =
    galleryItem && galleryItem.sourceType !== 'preset'
      ? galleryItem.imageId
      : book?.coverType === 'gallery'
      ? undefined
      : book?.coverImageId;

  const imgSrcFallback =
    galleryItem && galleryItem.sourceType !== 'preset'
      ? galleryItem.dataUrl || galleryItem.url
      : book?.coverType === 'gallery'
      ? undefined
      : book?.coverDataUrl || book?.coverUrl;

  if (imageId || imgSrcFallback) {
    return (
      <div
        style={style}
        className={`relative shrink-0 overflow-hidden border border-[#ECECEF] bg-[var(--surface-2)] ${className}`}
      >
        <BlobImage
          imageId={imageId}
          srcFallback={imgSrcFallback}
          variant={resolvedVariant}
          alt={book?.title || '封面'}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  const preset = COVER_PRESETS[(book?.coverPresetIndex ?? 0) % COVER_PRESETS.length];
  const isCompact = width <= 44;

  return (
    <div
      style={{
        ...style,
        backgroundColor: preset.bg,
        color: preset.fg,
        borderColor: preset.border,
      }}
      className={`relative shrink-0 overflow-hidden border select-none flex flex-col justify-between ${
        isCompact ? 'p-1.5' : 'p-2.5'
      } ${className}`}
    >
      {!isCompact && (
        <div
          className="w-3 h-[1.5px] opacity-40"
          style={{ backgroundColor: preset.fg }}
        />
      )}
      <div className="my-auto">
        <div
          className={`font-bold leading-tight break-all line-clamp-3 ${
            isCompact ? 'text-[8px]' : width >= 88 ? 'text-[13px]' : 'text-[11px]'
          }`}
        >
          {book?.title || '未命名'}
        </div>
      </div>
      {!isCompact && book?.author && (
        <div
          className="text-[9px] truncate opacity-60"
          style={{ color: preset.fg }}
        >
          {book.author}
        </div>
      )}
    </div>
  );
};
