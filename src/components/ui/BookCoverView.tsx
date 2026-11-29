import React from 'react';
import type { Book, CoverItem } from '../../types/mielle';

interface BookCoverViewProps {
  book: Pick<Book, 'title' | 'coverType' | 'coverDataUrl' | 'coverUrl' | 'coverRef'>;
  covers: CoverItem[];
  grayscaleCovers?: boolean;
  className?: string;
}

export function resolveBookCoverSrc(
  book: Pick<Book, 'coverType' | 'coverDataUrl' | 'coverUrl' | 'coverRef'>,
  covers: CoverItem[]
): string | null {
  if (book.coverType === 'local' && book.coverDataUrl) {
    return book.coverDataUrl;
  }
  if (book.coverType === 'url' && book.coverUrl) {
    return book.coverUrl;
  }
  if (book.coverType === 'gallery' && book.coverRef) {
    const found = covers.find((c) => c.id === book.coverRef);
    return found?.dataUrl ?? null;
  }
  return null;
}

export function BookCoverView({
  book,
  covers,
  grayscaleCovers = false,
  className = '',
}: BookCoverViewProps) {
  const [imgError, setImgError] = React.useState(false);
  const src = resolveBookCoverSrc(book, covers);

  React.useEffect(() => {
    setImgError(false);
  }, [src]);

  const initial = (book.title || '墨').trim().slice(0, 1);

  return (
    <div
      className={`relative aspect-[3/4] w-full overflow-hidden rounded-[6px] border border-[var(--border-l2)] bg-[var(--bg-l1)] ${className}`}
    >
      {src && !imgError ? (
        <img
          src={src}
          alt={book.title || '书籍封面'}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={`h-full w-full object-cover ${grayscaleCovers ? 'grayscale' : ''}`}
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between bg-[var(--bg-l1)] p-3">
          <div className="flex items-center justify-between">
            <span className="h-3 w-px bg-[var(--text-subtle)]" />
            <span className="h-px w-5 bg-[var(--border-l2)]" />
          </div>
          <div className="flex flex-col items-center justify-center gap-1.5 text-center">
            <span className="font-serif-editorial text-2xl font-semibold text-[var(--text-l4)]">
              {initial}
            </span>
            <span className="line-clamp-2 text-[11px] font-medium text-[var(--text-muted)]">
              {book.title || '未命名作品'}
            </span>
          </div>
          <div className="h-px w-full bg-[var(--border-l2)]" />
        </div>
      )}
    </div>
  );
}
