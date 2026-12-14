export type FileKind = 'image' | 'pdf';

export type PresetLevel = 'extreme' | 'balanced' | 'high' | 'custom';

export type ImageOutputFormat = 'auto' | 'jpeg' | 'jpg' | 'webp' | 'png';

export type DimensionUnit = 'px' | 'in' | 'cm' | 'mm';

export type ImageResizePreset =
  | 'original'
  | 'max-2560'
  | 'max-1920'
  | 'max-1280'
  | 'passport-us'
  | 'passport-eu-in'
  | 'pan-in'
  | 'square-1080'
  | 'hd-1080'
  | 'a4-150'
  | 'custom-wh';

export type ImageFitMode = 'cover' | 'contain';

export interface CompressionSettings {
  preset: PresetLevel;
  imageQuality: number; // 0.1 - 0.95
  imageMaxDimension: number; // 0 = original
  imageResizePreset: ImageResizePreset;
  imageCustomWidth: number;
  imageCustomHeight: number;
  imageDimensionUnit: DimensionUnit;
  imageDpi: number;
  imageFitMode: ImageFitMode;
  imageFormat: ImageOutputFormat;
  pdfDpi: number; // 72 - 200
  pdfQuality: number; // 0.3 - 0.92
  targetSizeBytes: number | null; // null = disabled
}

export type ItemStatus = 'queued' | 'processing' | 'done' | 'error';

export interface QueueItem {
  id: string;
  file: File;
  kind: FileKind;
  status: ItemStatus;
  progress: number; // 0 - 100
  progressLabel?: string;
  originalSize: number;
  compressedSize?: number;
  compressedBlob?: Blob;
  outputName?: string;
  keptOriginal?: boolean;
  error?: string;
  previewOriginalUrl?: string;
  previewCompressedUrl?: string;
  dimensions?: { width: number; height: number };
  pageCount?: number;
}
