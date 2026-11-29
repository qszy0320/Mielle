import React, { useEffect, useRef, useState } from 'react';
import { ImageVariant, useImageUrl } from '../../utils/imageUrlCache';

interface BlobImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  imageId?: string;
  srcFallback?: string;
  variant?: ImageVariant;
  lazy?: boolean;
  placeholderClassName?: string;
}

export const BlobImage: React.FC<BlobImageProps> = ({
  imageId,
  srcFallback,
  variant = 'thumb',
  lazy = true,
  alt = '',
  className = '',
  placeholderClassName = 'bg-[var(--surface-2)]',
  ...rest
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(!lazy);

  useEffect(() => {
    if (!lazy || inView) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazy, inView]);

  const blobUrl = useImageUrl(imageId, variant, inView);
  const effectiveSrc = inView ? blobUrl || srcFallback : undefined;

  if (!effectiveSrc) {
    return (
      <div
        ref={containerRef}
        aria-label={alt}
        className={`w-full h-full ${placeholderClassName} ${className}`}
      />
    );
  }

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      {...rest}
    />
  );
};
