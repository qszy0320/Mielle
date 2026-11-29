// 全局统一的图片压缩、裁剪、Blob 存储与空闲迁移管线
import { dbApi, isQuotaError, StorageQuotaError } from '../db/indexedDb';
import { ImageUsage, StoredImage } from '../types/models';
import { uid } from './format';

const MAX_INPUT_FILE_BYTES = 20 * 1024 * 1024; // 20MB

interface TargetRule {
  displayWidth?: number;
  displayHeight?: number;
  maxEdgePx?: number;
  centerCrop: boolean;
  displayMaxBytes: number;
  thumbWidth?: number;
  thumbHeight?: number;
  thumbMaxBytes?: number;
  allowAlphaPng?: boolean;
}

const TARGET_RULES: Record<ImageUsage, TargetRule> = {
  'book-cover': {
    displayWidth: 720,
    displayHeight: 960,
    centerCrop: true,
    displayMaxBytes: 200 * 1024,
    thumbWidth: 320,
    thumbHeight: 427,
    thumbMaxBytes: 60 * 1024,
  },
  'cover-gallery': {
    displayWidth: 600,
    displayHeight: 800,
    centerCrop: true,
    displayMaxBytes: 160 * 1024,
    thumbWidth: 240,
    thumbHeight: 320,
    thumbMaxBytes: 50 * 1024,
  },
  avatar: {
    displayWidth: 400,
    displayHeight: 400,
    centerCrop: true,
    displayMaxBytes: 80 * 1024,
    thumbWidth: 96,
    thumbHeight: 96,
    thumbMaxBytes: 15 * 1024,
    allowAlphaPng: true,
  },
  'app-bg': {
    maxEdgePx: 1600,
    centerCrop: false,
    displayMaxBytes: 500 * 1024,
  },
  'reader-bg': {
    maxEdgePx: 1600,
    centerCrop: false,
    displayMaxBytes: 500 * 1024,
  },
  topbar: {
    displayWidth: 1440,
    displayHeight: 160,
    centerCrop: true,
    displayMaxBytes: 90 * 1024,
  },
  tabbar: {
    displayWidth: 1440,
    displayHeight: 140,
    centerCrop: true,
    displayMaxBytes: 90 * 1024,
  },
  'music-cover': {
    displayWidth: 400,
    displayHeight: 400,
    centerCrop: true,
    displayMaxBytes: 80 * 1024,
    thumbWidth: 96,
    thumbHeight: 96,
    thumbMaxBytes: 15 * 1024,
  },
};

export interface ProcessedImageResult {
  fullBlob: Blob;
  thumbBlob?: Blob;
  width: number;
  height: number;
  bytes: number;
}

export function normalizeImageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function isHeicFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return type.includes('heic') || type.includes('heif') || /\.hei[cf]$/i.test(name);
}

function validateImageInput(file: File): void {
  if (file.size > MAX_INPUT_FILE_BYTES) {
    throw new Error('图片超过 20MB，请先压缩后再上传');
  }
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  const allowedMimes = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
  ];
  const allowedExt = /\.(jpe?g|png|webp|hei[cf])$/i;
  if (type && !allowedMimes.includes(type) && !allowedExt.test(name)) {
    throw new Error('仅支持 jpg / jpeg / png / webp / heic 格式图片');
  }
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageSource(blob: Blob, isHeic: boolean): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            try {
              bitmap.close();
            } catch {
              // ignore
            }
          },
        };
      }
      bitmap.close();
    } catch {
      if (isHeic) {
        throw new Error('该格式暂不支持，请转为 JPG');
      }
    }
  }

  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(new Error(isHeic ? '该格式暂不支持，请转为 JPG' : '图片读取失败，请更换一张'));
      image.src = objUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) {
      throw new Error(isHeic ? '该格式暂不支持，请转为 JPG' : '图片读取失败，请更换一张');
    }
    return {
      source: img,
      width: w,
      height: h,
      cleanup: () => URL.revokeObjectURL(objUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objUrl);
    throw err;
  }
}

function canvasHasTransparency(canvas: HTMLCanvasElement): boolean {
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    const w = canvas.width;
    const h = canvas.height;
    // 抽样检测（最多 256 个点）以避免大画布性能开销
    const stepX = Math.max(1, Math.floor(w / 16));
    const stepY = Math.max(1, Math.floor(h / 16));
    const data = ctx.getImageData(0, 0, w, h).data;
    for (let y = 0; y < h; y += stepY) {
      for (let x = 0; x < w; x += stepX) {
        const alpha = data[(y * w + x) * 4 + 3];
        if (alpha < 250) return true;
      }
    }
  } catch {
    // ignore
  }
  return false;
}

function encodeCanvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

let webpSupportedCache: boolean | null = null;
async function isWebpEncodeSupported(): Promise<boolean> {
  if (webpSupportedCache !== null) return webpSupportedCache;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const blob = await encodeCanvasToBlob(c, 'image/webp', 0.8);
    c.width = 0;
    c.height = 0;
    webpSupportedCache = Boolean(blob && blob.type === 'image/webp');
  } catch {
    webpSupportedCache = false;
  }
  return webpSupportedCache;
}

function renderToCanvas(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  centerCrop: boolean
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(targetW));
  canvas.height = Math.max(1, Math.round(targetH));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('画布初始化失败');

  if (centerCrop) {
    // 仅缩小不放大：若原图更小，按 target 比例裁剪后直接输出源尺寸或限制尺寸
    const targetRatio = canvas.width / canvas.height;
    const srcRatio = srcW / srcH;
    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (srcRatio > targetRatio) {
      sw = srcH * targetRatio;
      sx = (srcW - sw) / 2;
    } else if (srcRatio < targetRatio) {
      sh = srcW / targetRatio;
      sy = (srcH - sh) / 2;
    }
    // 禁止放大：如果裁剪区域本身比目标宽高更小，把画布缩回裁剪尺寸
    if (sw < canvas.width && sh < canvas.height) {
      canvas.width = Math.max(1, Math.round(sw));
      canvas.height = Math.max(1, Math.round(sh));
    }
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  } else {
    ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, canvas.width, canvas.height);
  }

  return canvas;
}

async function compressCanvasUnderLimit(
  initialCanvas: HTMLCanvasElement,
  maxBytes: number,
  preferPngAlpha: boolean
): Promise<{ blob: Blob; width: number; height: number }> {
  const useWebp = await isWebpEncodeSupported();
  const hasAlpha = preferPngAlpha && canvasHasTransparency(initialCanvas);

  let workingCanvas = initialCanvas;
  let finalW = workingCanvas.width;
  let finalH = workingCanvas.height;

  const tryEncode = async (canvas: HTMLCanvasElement, q: number): Promise<Blob> => {
    if (hasAlpha && !useWebp) {
      const pngBlob = await encodeCanvasToBlob(canvas, 'image/png');
      if (pngBlob) return pngBlob;
    }
    if (useWebp) {
      const webpBlob = await encodeCanvasToBlob(canvas, 'image/webp', q);
      if (webpBlob && webpBlob.type === 'image/webp') return webpBlob;
    }
    const jpegBlob = await encodeCanvasToBlob(canvas, 'image/jpeg', q);
    if (jpegBlob) return jpegBlob;
    const fallbackPng = await encodeCanvasToBlob(canvas, 'image/png');
    if (fallbackPng) return fallbackPng;
    throw new Error('图片编码失败');
  };

  try {
    let bestBlob = await tryEncode(workingCanvas, useWebp ? 0.82 : 0.85);
    if (bestBlob.size <= maxBytes) {
      return { blob: bestBlob, width: finalW, height: finalH };
    }

    for (const q of [0.7, 0.6]) {
      bestBlob = await tryEncode(workingCanvas, q);
      if (bestBlob.size <= maxBytes) {
        return { blob: bestBlob, width: finalW, height: finalH };
      }
    }

    // 仍超上限则整体缩放尺寸 0.7 倍再试
    for (const scale of [0.7, 0.5]) {
      const scaled = document.createElement('canvas');
      scaled.width = Math.max(1, Math.round(workingCanvas.width * scale));
      scaled.height = Math.max(1, Math.round(workingCanvas.height * scale));
      const sctx = scaled.getContext('2d');
      if (sctx) {
        sctx.drawImage(workingCanvas, 0, 0, scaled.width, scaled.height);
        const scaledBlob = await tryEncode(scaled, 0.68);
        finalW = scaled.width;
        finalH = scaled.height;
        scaled.width = 0;
        scaled.height = 0;
        if (scaledBlob.size <= maxBytes || scale === 0.5) {
          return { blob: scaledBlob, width: finalW, height: finalH };
        }
        bestBlob = scaledBlob;
      }
    }

    return { blob: bestBlob, width: finalW, height: finalH };
  } finally {
    workingCanvas.width = 0;
    workingCanvas.height = 0;
  }
}

export async function processImageBlob(
  inputBlob: Blob,
  target: ImageUsage,
  isHeic = false
): Promise<ProcessedImageResult> {
  const rule = TARGET_RULES[target];
  const decoded = await decodeImageSource(inputBlob, isHeic);

  try {
    let targetW = decoded.width;
    let targetH = decoded.height;

    if (rule.centerCrop && rule.displayWidth && rule.displayHeight) {
      targetW = rule.displayWidth;
      targetH = rule.displayHeight;
    } else if (rule.maxEdgePx) {
      const maxEdge = Math.max(decoded.width, decoded.height);
      if (maxEdge > rule.maxEdgePx) {
        const ratio = rule.maxEdgePx / maxEdge;
        targetW = Math.max(1, Math.round(decoded.width * ratio));
        targetH = Math.max(1, Math.round(decoded.height * ratio));
      }
    }

    const displayCanvas = renderToCanvas(
      decoded.source,
      decoded.width,
      decoded.height,
      targetW,
      targetH,
      rule.centerCrop
    );
    const fullRes = await compressCanvasUnderLimit(
      displayCanvas,
      rule.displayMaxBytes,
      Boolean(rule.allowAlphaPng)
    );

    let thumbBlob: Blob | undefined;
    if (rule.thumbWidth && rule.thumbHeight && rule.thumbMaxBytes) {
      const thumbCanvas = renderToCanvas(
        decoded.source,
        decoded.width,
        decoded.height,
        rule.thumbWidth,
        rule.thumbHeight,
        true
      );
      const thumbRes = await compressCanvasUnderLimit(
        thumbCanvas,
        rule.thumbMaxBytes,
        Boolean(rule.allowAlphaPng)
      );
      thumbBlob = thumbRes.blob;
    }

    return {
      fullBlob: fullRes.blob,
      thumbBlob,
      width: fullRes.width,
      height: fullRes.height,
      bytes: fullRes.blob.size + (thumbBlob?.size || 0),
    };
  } finally {
    decoded.cleanup();
  }
}

export async function processImage(file: File, target: ImageUsage): Promise<ProcessedImageResult> {
  validateImageInput(file);
  return processImageBlob(file, target, isHeicFile(file));
}

export async function processAndSaveImage(file: File, target: ImageUsage): Promise<StoredImage> {
  const processed = await processImage(file, target);
  const record: StoredImage = {
    id: uid('img'),
    usage: target,
    fullBlob: processed.fullBlob,
    thumbBlob: processed.thumbBlob,
    width: processed.width,
    height: processed.height,
    bytes: processed.bytes,
    createdAt: Date.now(),
  };
  try {
    await dbApi.saveImage(record);
  } catch (err) {
    if (isQuotaError(err)) {
      throw new StorageQuotaError();
    }
    throw err;
  }
  return record;
}

export interface BatchImageFailure {
  fileName: string;
  reason: string;
}

export async function processImageBatch(
  files: FileList | File[],
  target: ImageUsage,
  onProgress?: (current: number, total: number, fileName: string) => void
): Promise<{
  succeeded: { file: File; stored: StoredImage }[];
  failed: BatchImageFailure[];
}> {
  const list = Array.from(files);
  const succeeded: { file: File; stored: StoredImage }[] = [];
  const failed: BatchImageFailure[] = [];

  for (let i = 0; i < list.length; i++) {
    const file = list[i];
    onProgress?.(i + 1, list.length, file.name);
    try {
      const stored = await processAndSaveImage(file, target);
      succeeded.push({ file, stored });
    } catch (err) {
      const reason =
        isQuotaError(err)
          ? '存储空间不足，请清理缓存后重试'
          : err instanceof Error
          ? err.message
          : '处理失败';
      failed.push({ fileName: file.name, reason });
      if (isQuotaError(err)) {
        // 存储已满则停止后续写入并汇报当前结果
        break;
      }
    }
  }

  return { succeeded, failed };
}

// 启动时空闲任务：静默将旧版 Base64 图片迁移为 Blob 存至 images store 并回写 imageId
let idleMigrationStarted = false;

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

export function scheduleLegacyImageIdleMigration(onMigrated?: () => void): void {
  if (idleMigrationStarted) return;
  idleMigrationStarted = true;

  const scheduleNext = (fn: () => void) => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    if (typeof ric === 'function') {
      ric(fn, { timeout: 2000 });
    } else {
      window.setTimeout(fn, 180);
    }
  };

  scheduleNext(async () => {
    try {
      const [books, covers, chars, schemes] = await Promise.all([
        dbApi.getBooks(),
        dbApi.getCovers(),
        dbApi.getCharacters(),
        dbApi.getAppearanceSchemes(),
      ]);

      type TaskFn = () => Promise<void>;
      const tasks: TaskFn[] = [];

      for (const b of books) {
        if (b.coverDataUrl && b.coverDataUrl.startsWith('data:image/') && !b.coverImageId) {
          tasks.push(async () => {
            const blob = await dataUrlToBlob(b.coverDataUrl!);
            const res = await processImageBlob(blob, 'book-cover');
            const imgId = uid('img');
            await dbApi.saveImage({
              id: imgId,
              usage: 'book-cover',
              fullBlob: res.fullBlob,
              thumbBlob: res.thumbBlob,
              width: res.width,
              height: res.height,
              bytes: res.bytes,
              createdAt: Date.now(),
            });
            await dbApi.saveBook({
              ...b,
              coverImageId: imgId,
              coverDataUrl: undefined,
            });
          });
        }
      }

      for (const c of covers) {
        if (c.dataUrl && c.dataUrl.startsWith('data:image/') && !c.imageId) {
          tasks.push(async () => {
            const blob = await dataUrlToBlob(c.dataUrl!);
            const res = await processImageBlob(blob, 'cover-gallery');
            const imgId = uid('img');
            await dbApi.saveImage({
              id: imgId,
              usage: 'cover-gallery',
              fullBlob: res.fullBlob,
              thumbBlob: res.thumbBlob,
              width: res.width,
              height: res.height,
              bytes: res.bytes,
              createdAt: Date.now(),
            });
            await dbApi.saveCover({
              ...c,
              imageId: imgId,
              dataUrl: undefined,
            });
          });
        }
      }

      for (const ch of chars) {
        if (
          ch.avatar &&
          ch.avatar.startsWith('data:image/') &&
          !ch.avatar.startsWith('data:image/svg+xml') &&
          !ch.avatarImageId
        ) {
          tasks.push(async () => {
            const blob = await dataUrlToBlob(ch.avatar!);
            const res = await processImageBlob(blob, 'avatar');
            const imgId = uid('img');
            await dbApi.saveImage({
              id: imgId,
              usage: 'avatar',
              fullBlob: res.fullBlob,
              thumbBlob: res.thumbBlob,
              width: res.width,
              height: res.height,
              bytes: res.bytes,
              createdAt: Date.now(),
            });
            await dbApi.saveCharacter({
              ...ch,
              avatarImageId: imgId,
              avatar: undefined,
            });
          });
        }
      }

      for (const s of schemes) {
        const hasBgData = Boolean(s.background.imageData?.startsWith('data:image/') && !s.background.imageId);
        const hasTopData = Boolean(s.topbar.imageData?.startsWith('data:image/') && !s.topbar.imageId);
        const hasTabData = Boolean(s.tabbar.imageData?.startsWith('data:image/') && !s.tabbar.imageId);
        if (hasBgData || hasTopData || hasTabData) {
          tasks.push(async () => {
            let nextBg = s.background;
            let nextTop = s.topbar;
            let nextTab = s.tabbar;
            if (hasBgData && s.background.imageData) {
              const blob = await dataUrlToBlob(s.background.imageData);
              const res = await processImageBlob(blob, 'app-bg');
              const imgId = uid('img');
              await dbApi.saveImage({
                id: imgId,
                usage: 'app-bg',
                fullBlob: res.fullBlob,
                width: res.width,
                height: res.height,
                bytes: res.bytes,
                createdAt: Date.now(),
              });
              nextBg = { ...s.background, imageId: imgId, imageData: undefined };
            }
            if (hasTopData && s.topbar.imageData) {
              const blob = await dataUrlToBlob(s.topbar.imageData);
              const res = await processImageBlob(blob, 'topbar');
              const imgId = uid('img');
              await dbApi.saveImage({
                id: imgId,
                usage: 'topbar',
                fullBlob: res.fullBlob,
                width: res.width,
                height: res.height,
                bytes: res.bytes,
                createdAt: Date.now(),
              });
              nextTop = { ...s.topbar, imageId: imgId, imageData: undefined };
            }
            if (hasTabData && s.tabbar.imageData) {
              const blob = await dataUrlToBlob(s.tabbar.imageData);
              const res = await processImageBlob(blob, 'tabbar');
              const imgId = uid('img');
              await dbApi.saveImage({
                id: imgId,
                usage: 'tabbar',
                fullBlob: res.fullBlob,
                width: res.width,
                height: res.height,
                bytes: res.bytes,
                createdAt: Date.now(),
              });
              nextTab = { ...s.tabbar, imageId: imgId, imageData: undefined };
            }
            await dbApi.saveAppearanceScheme({
              ...s,
              background: nextBg,
              topbar: nextTop,
              tabbar: nextTab,
            });
          });
        }
      }

      if (tasks.length === 0) return;

      const runNext = (idx: number) => {
        if (idx >= tasks.length) {
          onMigrated?.();
          return;
        }
        scheduleNext(async () => {
          try {
            await tasks[idx]();
          } catch {
            // 静默跳过单条迁移异常
          }
          runNext(idx + 1);
        });
      };

      runNext(0);
    } catch {
      // ignore idle migration errors
    }
  });
}
