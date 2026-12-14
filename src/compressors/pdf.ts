import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument } from 'pdf-lib';
import type { CompressionSettings } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfCompressionResult {
  blob: Blob;
  outputName: string;
  pageCount: number;
  keptOriginal: boolean;
}

function replacePdfExt(filename: string): string {
  const idx = filename.lastIndexOf('.');
  const base = idx > 0 ? filename.slice(0, idx) : filename;
  return `${base}-compressed.pdf`;
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode PDF page to JPEG'));
          return;
        }
        resolve(new Uint8Array(await blob.arrayBuffer()));
      },
      'image/jpeg',
      quality,
    );
  });
}

interface RenderedPage {
  canvas: HTMLCanvasElement;
  ptWidth: number;
  ptHeight: number;
}

async function buildPdfFromPages(
  pages: RenderedPage[],
  quality: number,
  scaleFactor = 1,
): Promise<Blob> {
  const outPdf = await PDFDocument.create();
  const tempCanvas = scaleFactor < 1 ? document.createElement('canvas') : null;
  const tempCtx = tempCanvas?.getContext('2d') ?? null;

  for (const page of pages) {
    let source = page.canvas;
    if (tempCanvas && tempCtx && scaleFactor < 1) {
      tempCanvas.width = Math.max(1, Math.round(page.canvas.width * scaleFactor));
      tempCanvas.height = Math.max(1, Math.round(page.canvas.height * scaleFactor));
      tempCtx.imageSmoothingEnabled = true;
      tempCtx.imageSmoothingQuality = 'high';
      tempCtx.drawImage(page.canvas, 0, 0, tempCanvas.width, tempCanvas.height);
      source = tempCanvas;
    }

    const jpgBytes = await canvasToJpegBytes(source, quality);
    const jpgImage = await outPdf.embedJpg(jpgBytes);
    const outPage = outPdf.addPage([page.ptWidth, page.ptHeight]);
    outPage.drawImage(jpgImage, {
      x: 0,
      y: 0,
      width: page.ptWidth,
      height: page.ptHeight,
    });
  }

  if (tempCanvas) {
    tempCanvas.width = 0;
    tempCanvas.height = 0;
  }

  const outBytes = await outPdf.save({ useObjectStreams: true });
  return new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' });
}

export async function compressPdf(
  file: File,
  settings: CompressionSettings,
  onProgress?: (page: number, totalPages: number) => void,
): Promise<PdfCompressionResult> {
  const sourceBytes = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(sourceBytes) });
  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;

  if (settings.targetSizeBytes && file.size <= settings.targetSizeBytes) {
    await pdfDoc.destroy();
    return {
      blob: file,
      outputName: file.name,
      pageCount: totalPages,
      keptOriginal: true,
    };
  }

  const scale = settings.pdfDpi / 72;
  const rendered: RenderedPage[] = [];

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      onProgress?.(pageNum, totalPages);
      const page = await pdfDoc.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const renderViewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(renderViewport.width));
      canvas.height = Math.max(1, Math.floor(renderViewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas context unavailable');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        viewport: renderViewport,
      }).promise;

      rendered.push({
        canvas,
        ptWidth: baseViewport.width,
        ptHeight: baseViewport.height,
      });
      page.cleanup();
    }

    let outBlob: Blob;

    if (settings.targetSizeBytes) {
      const targetBytes = settings.targetSizeBytes;
      let bestUnder: Blob | null = null;
      let smallest: Blob | null = null;

      for (const scaleFactor of [1, 0.72, 0.5]) {
        let low = 0.08;
        let high = scaleFactor === 1 ? 0.92 : 0.7;

        for (let i = 0; i < 6; i++) {
          const mid = (low + high) / 2;
          const candidate = await buildPdfFromPages(rendered, mid, scaleFactor);
          if (!smallest || candidate.size < smallest.size) smallest = candidate;
          if (candidate.size <= targetBytes) {
            bestUnder = candidate;
            low = mid;
          } else {
            high = mid;
          }
        }
        if (bestUnder) break;
      }
      outBlob = bestUnder ?? smallest!;
    } else {
      outBlob = await buildPdfFromPages(rendered, settings.pdfQuality, 1);
    }

    if (outBlob.size >= file.size) {
      return {
        blob: file,
        outputName: file.name,
        pageCount: totalPages,
        keptOriginal: true,
      };
    }

    return {
      blob: outBlob,
      outputName: replacePdfExt(file.name),
      pageCount: totalPages,
      keptOriginal: false,
    };
  } finally {
    for (const p of rendered) {
      p.canvas.width = 0;
      p.canvas.height = 0;
    }
    await pdfDoc.destroy();
  }
}
