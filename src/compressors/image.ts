import type {
  CompressionSettings,
  DimensionUnit,
  ImageFitMode,
  ImageOutputFormat,
  ImageResizePreset,
} from '../types';

export interface ImageCompressionResult {
  blob: Blob;
  outputName: string;
  width: number;
  height: number;
  keptOriginal: boolean;
}

const EXACT_SIZE_PRESETS: Partial<Record<ImageResizePreset, { width: number; height: number }>> = {
  'passport-us': { width: 600, height: 600 },
  'passport-eu-in': { width: 413, height: 531 },
  'pan-in': { width: 295, height: 413 },
  'square-1080': { width: 1080, height: 1080 },
  'hd-1080': { width: 1920, height: 1080 },
  'a4-150': { width: 1240, height: 1754 },
};

const MIME_BY_FORMAT: Record<Exclude<ImageOutputFormat, 'auto'>, string> = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  png: 'image/png',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/png': 'png',
};

function resolveOutputExt(mime: string, format: ImageOutputFormat): string {
  if (format === 'jpeg') return 'jpeg';
  if (format === 'jpg') return 'jpg';
  return EXT_BY_MIME[mime] ?? 'jpg';
}

export function unitToPixels(value: number, unit: DimensionUnit, dpi: number): number {
  const safeDpi = Math.max(1, dpi || 300);
  if (unit === 'in') return Math.max(1, Math.round(value * safeDpi));
  if (unit === 'cm') return Math.max(1, Math.round((value / 2.54) * safeDpi));
  if (unit === 'mm') return Math.max(1, Math.round((value / 25.4) * safeDpi));
  return Math.max(1, Math.round(value));
}

function resolveTargetMime(file: File, format: ImageOutputFormat): string {
  if (format !== 'auto') return MIME_BY_FORMAT[format];
  if (file.type === 'image/png') return 'image/webp';
  if (file.type === 'image/webp') return 'image/webp';
  return 'image/jpeg';
}

function replaceExt(filename: string, ext: string): string {
  const idx = filename.lastIndexOf('.');
  const base = idx > 0 ? filename.slice(0, idx) : filename;
  return `${base}-min.${ext}`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Canvas encoding failed for ${mime}`));
      },
      mime,
      mime === 'image/png' ? undefined : quality,
    );
  });
}

async function renderAndEncode(
  bitmap: ImageBitmap,
  w: number,
  h: number,
  mime: string,
  quality: number,
  fit: ImageFitMode | null = null,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');

  if (mime === 'image/jpeg' || fit === 'contain') {
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (fit === 'cover') {
    const scale = Math.max(w / bitmap.width, h / bitmap.height);
    const drawW = bitmap.width * scale;
    const drawH = bitmap.height * scale;
    const dx = (w - drawW) / 2;
    const dy = (h - drawH) / 2;
    ctx.drawImage(bitmap, dx, dy, drawW, drawH);
  } else if (fit === 'contain') {
    const scale = Math.min(w / bitmap.width, h / bitmap.height);
    const drawW = bitmap.width * scale;
    const drawH = bitmap.height * scale;
    const dx = (w - drawW) / 2;
    const dy = (h - drawH) / 2;
    ctx.drawImage(bitmap, dx, dy, drawW, drawH);
  } else {
    ctx.drawImage(bitmap, 0, 0, w, h);
  }

  return canvasToBlob(canvas, mime, quality);
}

async function compressToTargetSize(
  bitmap: ImageBitmap,
  startW: number,
  startH: number,
  mime: string,
  targetBytes: number,
  fit: ImageFitMode | null,
  lockDimensions: boolean,
): Promise<{ blob: Blob; width: number; height: number }> {
  let w = startW;
  let h = startH;
  let smallest: { blob: Blob; width: number; height: number } | null = null;
  const maxScaleSteps = lockDimensions ? 1 : 6;

  for (let scaleStep = 0; scaleStep < maxScaleSteps; scaleStep++) {
    let low = 0.01;
    let high = scaleStep === 0 ? 1.0 : 0.85;
    let bestUnder: Blob | null = null;

    for (let i = 0; i < 10; i++) {
      const mid = (low + high) / 2;
      const blob = await renderAndEncode(bitmap, w, h, mime, mid, fit);
      if (!smallest || blob.size < smallest.blob.size) {
        smallest = { blob, width: w, height: h };
      }
      if (blob.size <= targetBytes) {
        bestUnder = blob;
        low = mid;
      } else {
        high = mid;
      }
    }

    if (bestUnder) {
      return { blob: bestUnder, width: w, height: h };
    }

    w = Math.max(16, Math.round(w * 0.78));
    h = Math.max(16, Math.round(h * 0.78));
  }

  return smallest!;
}

function resolveExactTarget(settings: CompressionSettings): { width: number; height: number } | null {
  if (settings.imageResizePreset === 'custom-wh') {
    const wPx = unitToPixels(settings.imageCustomWidth || 912, settings.imageDimensionUnit, settings.imageDpi);
    const hPx = unitToPixels(settings.imageCustomHeight || 569, settings.imageDimensionUnit, settings.imageDpi);
    return {
      width: Math.max(16, wPx),
      height: Math.max(16, hPx),
    };
  }
  return EXACT_SIZE_PRESETS[settings.imageResizePreset] ?? null;
}

export async function compressImage(
  file: File,
  settings: CompressionSettings,
): Promise<ImageCompressionResult> {
  const exactTarget = resolveExactTarget(settings);
  const targetBytes = settings.targetSizeBytes;

  if (targetBytes && !exactTarget && file.size <= targetBytes && settings.imageMaxDimension === 0) {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    bitmap.close();
    return {
      blob: file,
      outputName: file.name,
      width,
      height,
      keptOriginal: true,
    };
  }

  const bitmap = await createImageBitmap(file);
  try {
    let targetW = bitmap.width;
    let targetH = bitmap.height;
    let fit: ImageFitMode | null = null;

    if (exactTarget) {
      targetW = exactTarget.width;
      targetH = exactTarget.height;
      fit = settings.imageFitMode;
    } else {
      const maxDim = settings.imageMaxDimension;
      if (maxDim > 0 && (targetW > maxDim || targetH > maxDim)) {
        const ratio = Math.min(maxDim / targetW, maxDim / targetH);
        targetW = Math.max(1, Math.round(targetW * ratio));
        targetH = Math.max(1, Math.round(targetH * ratio));
      }
    }

    let targetMime = resolveTargetMime(file, settings.imageFormat);
    if (targetBytes && targetMime === 'image/png') {
      targetMime = 'image/webp';
    }

    if (targetBytes) {
      const res = await compressToTargetSize(
        bitmap,
        targetW,
        targetH,
        targetMime,
        targetBytes,
        fit,
        Boolean(exactTarget),
      );
      if (!exactTarget && res.blob.size >= file.size && settings.imageMaxDimension === 0) {
        return {
          blob: file,
          outputName: file.name,
          width: bitmap.width,
          height: bitmap.height,
          keptOriginal: true,
        };
      }
      const ext = resolveOutputExt(targetMime, settings.imageFormat);
      return {
        blob: res.blob,
        outputName: replaceExt(file.name, ext),
        width: res.width,
        height: res.height,
        keptOriginal: false,
      };
    }

    const blob = await renderAndEncode(
      bitmap,
      targetW,
      targetH,
      targetMime,
      settings.imageQuality,
      fit,
    );

    if (!exactTarget && blob.size >= file.size && settings.imageMaxDimension === 0) {
      return {
        blob: file,
        outputName: file.name,
        width: bitmap.width,
        height: bitmap.height,
        keptOriginal: true,
      };
    }

    const ext = resolveOutputExt(targetMime, settings.imageFormat);
    return {
      blob,
      outputName: replaceExt(file.name, ext),
      width: targetW,
      height: targetH,
      keptOriginal: false,
    };
  } finally {
    bitmap.close();
  }
}
