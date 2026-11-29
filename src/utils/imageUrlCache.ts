import { useEffect, useState } from 'react';
import { dbApi } from '../db/indexedDb';

export type ImageVariant = 'thumb' | 'full';

interface CacheEntry {
  url: string;
  refs: number;
  createdAt: number;
}

const urlCache = new Map<string, CacheEntry>();
const pendingLoads = new Map<string, Promise<string | null>>();

function cacheKey(imageId: string, variant: ImageVariant): string {
  return `${imageId}:${variant}`;
}

export async function acquireImageUrl(
  imageId: string,
  variant: ImageVariant = 'full'
): Promise<string | null> {
  if (!imageId) return null;
  const key = cacheKey(imageId, variant);
  const existing = urlCache.get(key);
  if (existing) {
    existing.refs += 1;
    return existing.url;
  }

  let loader = pendingLoads.get(key);
  if (!loader) {
    loader = (async () => {
      try {
        const stored = await dbApi.getImage(imageId);
        if (!stored) return null;
        const blob =
          variant === 'thumb'
            ? stored.thumbBlob || stored.fullBlob
            : stored.fullBlob || stored.thumbBlob;
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        const nowEntry = urlCache.get(key);
        if (nowEntry) {
          URL.revokeObjectURL(url);
          return nowEntry.url;
        }
        urlCache.set(key, { url, refs: 0, createdAt: Date.now() });
        return url;
      } catch {
        return null;
      } finally {
        pendingLoads.delete(key);
      }
    })();
    pendingLoads.set(key, loader);
  }

  const url = await loader;
  if (!url) return null;
  const entry = urlCache.get(key);
  if (entry) {
    entry.refs += 1;
    return entry.url;
  }
  return url;
}

export function releaseImageUrl(imageId: string, variant: ImageVariant = 'full'): void {
  if (!imageId) return;
  const key = cacheKey(imageId, variant);
  const entry = urlCache.get(key);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs === 0) {
    urlCache.delete(key);
    try {
      URL.revokeObjectURL(entry.url);
    } catch {
      // ignore
    }
  }
}

export function useImageUrl(
  imageId?: string,
  variant: ImageVariant = 'full',
  enabled = true
): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!imageId || !enabled) {
      setUrl(undefined);
      return;
    }

    let cancelled = false;
    let acquired = false;

    void acquireImageUrl(imageId, variant).then((resolved) => {
      if (cancelled) {
        if (resolved) releaseImageUrl(imageId, variant);
        return;
      }
      if (resolved) {
        acquired = true;
        setUrl(resolved);
      } else {
        setUrl(undefined);
      }
    });

    return () => {
      cancelled = true;
      if (acquired) {
        releaseImageUrl(imageId, variant);
      }
    };
  }, [imageId, variant, enabled]);

  return url;
}
