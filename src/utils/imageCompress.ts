/**
 * Compress a user-uploaded image file to <= 400KB JPEG/WebP DataURL.
 */
export async function compressCoverImage(file: File, maxBytes = 400 * 1024): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择有效的图片文件');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  if (file.size <= maxBytes && (file.type === 'image/jpeg' || file.type === 'image/webp')) {
    return dataUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片解码失败'));
    image.src = dataUrl;
  });

  const maxWidth = 900;
  const maxHeight = 1200;
  let width = img.naturalWidth || 600;
  let height = img.naturalHeight || 800;

  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  width = Math.max(1, Math.round(width * scale));
  height = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('浏览器不支持画布压缩');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.88;
  let result = canvas.toDataURL('image/jpeg', quality);

  while (estimateDataUrlBytes(result) > maxBytes && quality > 0.35) {
    quality -= 0.08;
    result = canvas.toDataURL('image/jpeg', quality);
  }

  // If still oversized, scale down dimensions further
  let downscale = 0.85;
  while (estimateDataUrlBytes(result) > maxBytes && downscale >= 0.4) {
    canvas.width = Math.max(240, Math.round(width * downscale));
    canvas.height = Math.max(320, Math.round(height * downscale));
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    result = canvas.toDataURL('image/jpeg', 0.72);
    downscale -= 0.15;
  }

  return result;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return Math.floor((base64.length * 3) / 4);
}

export function buildPresetSvgDataUrl(
  pattern: 'lines' | 'frame' | 'gradient' | 'grid' | 'split' | 'circle'
): string {
  const svgMap: Record<typeof pattern, string> = {
    lines: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 400'><rect width='300' height='400' fill='#F5F5F6'/><line x1='64' y1='48' x2='64' y2='352' stroke='#2E2E34' stroke-width='1.5'/><line x1='80' y1='48' x2='80' y2='352' stroke='#B4B4BA' stroke-width='1'/><line x1='236' y1='140' x2='236' y2='352' stroke='#D0D0D6' stroke-width='1'/></svg>`,
    frame: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 400'><rect width='300' height='400' fill='#ECECEF'/><rect x='36' y='44' width='228' height='312' fill='#FFFFFF' stroke='#2E2E34' stroke-width='1.2'/><rect x='54' y='64' width='192' height='192' fill='#F5F5F6' stroke='#D4D4DA' stroke-width='1'/></svg>`,
    gradient: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 400'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0%' stop-color='#FFFFFF'/><stop offset='55%' stop-color='#EAEAEF'/><stop offset='100%' stop-color='#CFCFD6'/></linearGradient></defs><rect width='300' height='400' fill='url(#g)'/><line x1='40' y1='260' x2='260' y2='260' stroke='#55555E' stroke-width='1'/></svg>`,
    grid: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 400'><rect width='300' height='400' fill='#F7F7F8'/><line x1='150' y1='32' x2='150' y2='368' stroke='#D8D8DE' stroke-width='1'/><line x1='32' y1='200' x2='268' y2='200' stroke='#D8D8DE' stroke-width='1'/><rect x='110' y='160' width='80' height='80' fill='none' stroke='#2E2E34' stroke-width='1.4'/></svg>`,
    split: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 400'><rect width='300' height='400' fill='#FFFFFF'/><rect x='0' y='0' width='112' height='400' fill='#2E2E34'/><line x1='148' y1='72' x2='264' y2='72' stroke='#2E2E34' stroke-width='1.5'/><line x1='148' y1='90' x2='220' y2='90' stroke='#B4B4BA' stroke-width='1.2'/></svg>`,
    circle: `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 400'><rect width='300' height='400' fill='#E5E5E9'/><circle cx='150' cy='180' r='74' fill='#F5F5F6' stroke='#2E2E34' stroke-width='1.2'/><circle cx='150' cy='180' r='44' fill='none' stroke='#B4B4BA' stroke-width='1'/><line x1='90' y1='310' x2='210' y2='310' stroke='#55555E' stroke-width='1.2'/></svg>`,
  };
  return `data:image/svg+xml;utf8,${encodeURIComponent(svgMap[pattern])}`;
}
