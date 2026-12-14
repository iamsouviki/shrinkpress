import './style.css';
import JSZip from 'jszip';
import { compressImage, unitToPixels } from './compressors/image';
import { compressPdf } from './compressors/pdf';
import type {
  CompressionSettings,
  DimensionUnit,
  FileKind,
  ImageFitMode,
  ImageOutputFormat,
  ImageResizePreset,
  PresetLevel,
  QueueItem,
} from './types';

const PRESETS: Record<
  Exclude<PresetLevel, 'custom'>,
  Omit<
    CompressionSettings,
    | 'preset'
    | 'targetSizeBytes'
    | 'imageCustomWidth'
    | 'imageCustomHeight'
    | 'imageDimensionUnit'
    | 'imageDpi'
    | 'imageFitMode'
  >
> = {
  extreme: {
    imageQuality: 0.55,
    imageMaxDimension: 1600,
    imageResizePreset: 'max-1920',
    imageFormat: 'auto',
    pdfDpi: 72,
    pdfQuality: 0.52,
  },
  balanced: {
    imageQuality: 0.76,
    imageMaxDimension: 2560,
    imageResizePreset: 'max-2560',
    imageFormat: 'auto',
    pdfDpi: 110,
    pdfQuality: 0.68,
  },
  high: {
    imageQuality: 0.88,
    imageMaxDimension: 0,
    imageResizePreset: 'original',
    imageFormat: 'auto',
    pdfDpi: 150,
    pdfQuality: 0.82,
  },
};

let targetInput = '';
let targetUnit: 'KB' | 'MB' = 'KB';

let settings: CompressionSettings = {
  preset: 'balanced',
  ...PRESETS.balanced,
  imageCustomWidth: 912,
  imageCustomHeight: 569,
  imageDimensionUnit: 'px',
  imageDpi: 300,
  imageFitMode: 'cover',
  targetSizeBytes: null,
};

const queue: QueueItem[] = [];
let isProcessing = false;
let inspectingId: string | null = null;
let splitPercent = 50;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function detectKind(file: File): FileKind | null {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) return 'pdf';
  if (file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(file.name)) return 'image';
  return null;
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function enqueueFiles(files: FileList | File[]): void {
  let added = false;
  for (const file of Array.from(files)) {
    const kind = detectKind(file);
    if (!kind) continue;
    const item: QueueItem = {
      id: crypto.randomUUID(),
      file,
      kind,
      status: 'queued',
      progress: 0,
      originalSize: file.size,
      previewOriginalUrl: kind === 'image' ? URL.createObjectURL(file) : undefined,
    };
    queue.push(item);
    added = true;
  }
  if (added) {
    render();
    void processQueue();
  }
}

async function processQueue(): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;

  try {
    while (true) {
      const next = queue.find((item) => item.status === 'queued');
      if (!next) break;

      next.status = 'processing';
      next.progress = next.kind === 'image' ? 35 : 5;
      next.progressLabel = next.kind === 'image' ? 'Encoding…' : 'Loading PDF…';
      render();

      try {
        if (next.kind === 'image') {
          const res = await compressImage(next.file, settings);
          next.compressedBlob = res.blob;
          next.compressedSize = res.blob.size;
          next.outputName = res.outputName;
          next.keptOriginal = res.keptOriginal;
          next.dimensions = { width: res.width, height: res.height };
          if (next.previewCompressedUrl) URL.revokeObjectURL(next.previewCompressedUrl);
          next.previewCompressedUrl = URL.createObjectURL(res.blob);
        } else {
          const res = await compressPdf(next.file, settings, (page, total) => {
            next.progress = Math.round((page / total) * 90);
            next.progressLabel = `Page ${page}/${total}`;
            render();
          });
          next.compressedBlob = res.blob;
          next.compressedSize = res.blob.size;
          next.outputName = res.outputName;
          next.keptOriginal = res.keptOriginal;
          next.pageCount = res.pageCount;
        }
        next.status = 'done';
        next.progress = 100;
        next.progressLabel = undefined;
      } catch (err) {
        next.status = 'error';
        next.error = err instanceof Error ? err.message : 'Compression failed';
      }
      render();
    }
  } finally {
    isProcessing = false;
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadAllZip(): Promise<void> {
  const doneItems = queue.filter((i) => i.status === 'done' && i.compressedBlob);
  if (doneItems.length === 0) return;
  const zip = new JSZip();
  const usedNames = new Set<string>();

  for (const item of doneItems) {
    let name = item.outputName ?? item.file.name;
    if (usedNames.has(name)) {
      const dot = name.lastIndexOf('.');
      const suffix = `-${item.id.slice(0, 4)}`;
      name = dot > 0 ? `${name.slice(0, dot)}${suffix}${name.slice(dot)}` : `${name}${suffix}`;
    }
    usedNames.add(name);
    zip.file(name, item.compressedBlob!);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(zipBlob, 'shrinkpress-bundle.zip');
}

function recompressAll(): void {
  for (const item of queue) {
    if (item.status === 'processing') continue;
    item.status = 'queued';
    item.progress = 0;
    item.error = undefined;
    item.keptOriginal = undefined;
  }
  render();
  void processQueue();
}

function removeItem(id: string): void {
  const idx = queue.findIndex((i) => i.id === id);
  if (idx === -1) return;
  const [item] = queue.splice(idx, 1);
  if (item.previewOriginalUrl) URL.revokeObjectURL(item.previewOriginalUrl);
  if (item.previewCompressedUrl) URL.revokeObjectURL(item.previewCompressedUrl);
  if (inspectingId === id) inspectingId = null;
  render();
}

function clearQueue(): void {
  for (const item of queue) {
    if (item.previewOriginalUrl) URL.revokeObjectURL(item.previewOriginalUrl);
    if (item.previewCompressedUrl) URL.revokeObjectURL(item.previewCompressedUrl);
  }
  queue.length = 0;
  inspectingId = null;
  render();
}

function syncTargetBytes(): void {
  const num = Number(targetInput);
  if (!targetInput.trim() || !Number.isFinite(num) || num <= 0) {
    settings.targetSizeBytes = null;
    return;
  }
  const mult = targetUnit === 'MB' ? 1024 * 1024 : 1024;
  settings.targetSizeBytes = Math.round(num * mult);
}

function applyPreset(preset: Exclude<PresetLevel, 'custom'>): void {
  settings = {
    preset,
    ...PRESETS[preset],
    imageCustomWidth: settings.imageCustomWidth,
    imageCustomHeight: settings.imageCustomHeight,
    imageDimensionUnit: settings.imageDimensionUnit,
    imageDpi: settings.imageDpi,
    imageFitMode: settings.imageFitMode,
    targetSizeBytes: settings.targetSizeBytes,
  };
  render();
}

async function saveAndDownload(): Promise<void> {
  const doneItems = queue.filter((i) => i.status === 'done' && i.compressedBlob);
  if (doneItems.length === 0) return;
  if (doneItems.length === 1) {
    const item = doneItems[0];
    downloadBlob(item.compressedBlob!, item.outputName ?? item.file.name);
    return;
  }
  await downloadAllZip();
}

function computeTotals(): { original: number; compressed: number; savedPct: number } {
  const done = queue.filter((i) => i.status === 'done' && i.compressedSize !== undefined);
  const original = done.reduce((acc, i) => acc + i.originalSize, 0);
  const compressed = done.reduce((acc, i) => acc + (i.compressedSize ?? i.originalSize), 0);
  const savedPct = original > 0 ? Math.round(((original - compressed) / original) * 100) : 0;
  return { original, compressed, savedPct };
}

function renderModal(): string {
  if (!inspectingId) return '';
  const item = queue.find((i) => i.id === inspectingId);
  if (!item || !item.previewOriginalUrl || !item.previewCompressedUrl) return '';

  const origLabel = `ORIGINAL · ${formatBytes(item.originalSize)}`;
  const compLabel = `COMPRESSED · ${formatBytes(item.compressedSize ?? item.originalSize)}`;

  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true" aria-label="Image comparison">
        <div class="modal-head">
          <span>COMPARE // ${escapeHtml(item.file.name)}</span>
          <button class="btn btn-sm" id="close-modal">Close [ESC]</button>
        </div>
        <div class="compare-stage">
          <div class="compare-layer">
            <img src="${item.previewOriginalUrl}" alt="Original" />
          </div>
          <div class="compare-layer" id="compare-top" style="clip-path: inset(0 0 0 ${splitPercent}%);">
            <img src="${item.previewCompressedUrl}" alt="Compressed" />
          </div>
          <div class="compare-divider" id="compare-line" style="left: ${splitPercent}%;"></div>
          <span class="compare-label left">${origLabel}</span>
          <span class="compare-label right">${compLabel}</span>
        </div>
        <div class="modal-foot">
          <span>SPLIT</span>
          <input type="range" id="split-slider" min="0" max="100" value="${splitPercent}" />
          <span id="split-val">${splitPercent}%</span>
        </div>
      </div>
    </div>
  `;
}

function renderQueueItem(item: QueueItem): string {
  const isPdf = item.kind === 'pdf';
  const badgeText = isPdf ? 'PDF' : 'IMG';
  const subMeta = isPdf
    ? item.pageCount
      ? `${item.pageCount} pg`
      : 'PDF'
    : item.dimensions
      ? `${item.dimensions.width}×${item.dimensions.height}`
      : 'Image';

  let statsHtml = `<span>${formatBytes(item.originalSize)}</span><span>·</span><span>${subMeta}</span>`;

  if (item.status === 'processing') {
    statsHtml += `<span>·</span><span>${escapeHtml(item.progressLabel ?? 'Processing…')}</span>`;
  } else if (item.status === 'done' && item.compressedSize !== undefined) {
    const diff = item.originalSize - item.compressedSize;
    const pct = item.originalSize > 0 ? Math.round((diff / item.originalSize) * 100) : 0;
    const badgeClass = item.keptOriginal ? 'warn' : 'ok';
    const badgeLabel = item.keptOriginal ? 'KEPT ORIGINAL (ALREADY OPTIMAL)' : `-${pct}%`;
    statsHtml = `
      <span>${formatBytes(item.originalSize)} → <strong>${formatBytes(item.compressedSize)}</strong></span>
      <span class="delta-badge ${badgeClass}">${badgeLabel}</span>
      <span>${subMeta}</span>
    `;
  } else if (item.status === 'error') {
    statsHtml += `<span class="delta-badge err">${escapeHtml(item.error ?? 'Error')}</span>`;
  }

  const progressBar =
    item.status === 'processing'
      ? `<div class="progress-track"><div class="progress-fill" style="width:${item.progress}%"></div></div>`
      : '';

  const inspectBtn =
    item.status === 'done' && item.kind === 'image' && !item.keptOriginal
      ? `<button class="btn btn-sm" data-action="inspect" data-id="${item.id}">Compare</button>`
      : '';

  const downloadBtn =
    item.status === 'done' && item.compressedBlob
      ? `<button class="btn btn-sm btn-primary" data-action="download" data-id="${item.id}">Save</button>`
      : '';

  return `
    <div class="item-card">
      <div class="kind-badge ${item.kind}">${badgeText}</div>
      <div class="item-meta">
        <div class="item-name" title="${escapeHtml(item.file.name)}">${escapeHtml(item.file.name)}</div>
        <div class="item-stats">${statsHtml}</div>
        ${progressBar}
      </div>
      <div class="item-actions">
        ${inspectBtn}
        ${downloadBtn}
        <button class="btn btn-sm" data-action="remove" data-id="${item.id}" title="Remove">×</button>
      </div>
    </div>
  `;
}

function render(): void {
  const app = document.querySelector<HTMLDivElement>('#app')!;
  const totals = computeTotals();
  const doneCount = queue.filter((i) => i.status === 'done').length;

  app.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <div class="brand-mark">SP</div>
          <div>
            <div class="brand-title">
              ShrinkPress
              <span class="brand-sub">// v1.0</span>
            </div>
          </div>
        </div>
        <div class="telemetry">
          <span class="pill"><span class="pill-dot"></span>No Server · Browser Cache Only</span>
          <div class="stat-readout">
            <span>SAVED:</span>
            <strong>${totals.original > 0 ? `${formatBytes(totals.original - totals.compressed)} (-${totals.savedPct}%)` : '—'}</strong>
          </div>
        </div>
      </header>

      <main class="workspace">
        <aside class="panel">
          <div class="panel-head">
            <span>Resizer Options</span>
            <span>${settings.preset.toUpperCase()}</span>
          </div>
          <div class="panel-body">
            <span class="field-hint">Configure custom dimensions and strict file size targets permanently visible at maximum clarity.</span>

            <div class="preset-grid">
              <button class="preset-btn ${settings.preset === 'extreme' ? 'active' : ''}" data-preset="extreme">
                <span class="preset-name">Extreme</span>
                <span class="preset-desc">Smallest file</span>
              </button>
              <button class="preset-btn ${settings.preset === 'balanced' ? 'active' : ''}" data-preset="balanced">
                <span class="preset-name">Balanced</span>
                <span class="preset-desc">Recommended</span>
              </button>
              <button class="preset-btn ${settings.preset === 'high' ? 'active' : ''}" data-preset="high">
                <span class="preset-name">High</span>
                <span class="preset-desc">Crisp detail</span>
              </button>
              <button class="preset-btn ${settings.preset === 'custom' ? 'active' : ''}" data-preset="custom">
                <span class="preset-name">Custom</span>
                <span class="preset-desc">Manual tune</span>
              </button>
            </div>

            <div class="control-group">
              <div class="group-label">📐 Step 1: Dimensions</div>
              <div class="field">
                <div class="field-row">
                  <span>Preset / Standard</span>
                </div>
                <select id="img-dim">
                  <optgroup label="Scale">
                    <option value="original" ${settings.imageResizePreset === 'original' ? 'selected' : ''}>Original dimensions</option>
                    <option value="max-2560" ${settings.imageResizePreset === 'max-2560' ? 'selected' : ''}>Max 2560 px (2.5K)</option>
                    <option value="max-1920" ${settings.imageResizePreset === 'max-1920' ? 'selected' : ''}>Max 1920 px (Full HD)</option>
                    <option value="max-1280" ${settings.imageResizePreset === 'max-1280' ? 'selected' : ''}>Max 1280 px (Web)</option>
                  </optgroup>
                  <optgroup label="Passport & ID (300 DPI)">
                    <option value="passport-us" ${settings.imageResizePreset === 'passport-us' ? 'selected' : ''}>US Passport / Visa (600×600)</option>
                    <option value="passport-eu-in" ${settings.imageResizePreset === 'passport-eu-in' ? 'selected' : ''}>India / EU / UK Passport (413×531)</option>
                    <option value="pan-in" ${settings.imageResizePreset === 'pan-in' ? 'selected' : ''}>PAN Card India (295×413)</option>
                  </optgroup>
                  <optgroup label="Standard Web & Print">
                    <option value="square-1080" ${settings.imageResizePreset === 'square-1080' ? 'selected' : ''}>Square (1080×1080)</option>
                    <option value="hd-1080" ${settings.imageResizePreset === 'hd-1080' ? 'selected' : ''}>HD 16:9 (1920×1080)</option>
                    <option value="a4-150" ${settings.imageResizePreset === 'a4-150' ? 'selected' : ''}>A4 Portrait 150 DPI (1240×1754)</option>
                    <option value="custom-wh" ${settings.imageResizePreset === 'custom-wh' ? 'selected' : ''}>Custom Width × Height</option>
                  </optgroup>
                </select>
              </div>

              <div class="wh-row">
                <div class="field">
                  <div class="field-row"><span>Width</span></div>
                  <input id="img-custom-w" type="number" min="1" step="any" value="${settings.imageCustomWidth}" placeholder="912" />
                </div>
                <div class="field">
                  <div class="field-row"><span>Height</span></div>
                  <input id="img-custom-h" type="number" min="1" step="any" value="${settings.imageCustomHeight}" placeholder="569" />
                </div>
              </div>

              <div class="wh-row">
                <div class="field">
                  <div class="field-row"><span>Unit</span></div>
                  <select id="img-unit">
                    <option value="px" ${settings.imageDimensionUnit === 'px' ? 'selected' : ''}>Pixels (px)</option>
                    <option value="in" ${settings.imageDimensionUnit === 'in' ? 'selected' : ''}>Inches (in)</option>
                    <option value="cm" ${settings.imageDimensionUnit === 'cm' ? 'selected' : ''}>Centimeters (cm)</option>
                    <option value="mm" ${settings.imageDimensionUnit === 'mm' ? 'selected' : ''}>Millimeters (mm)</option>
                  </select>
                </div>
                <div class="field">
                  <div class="field-row"><span>DPI (Print Quality)</span></div>
                  <input id="img-dpi" type="number" min="72" max="1200" value="${settings.imageDpi}" />
                </div>
              </div>
              <span class="field-hint">${
                settings.imageResizePreset === 'custom-wh'
                  ? `Output: ${unitToPixels(settings.imageCustomWidth, settings.imageDimensionUnit, settings.imageDpi)}×${unitToPixels(settings.imageCustomHeight, settings.imageDimensionUnit, settings.imageDpi)} px`
                  : 'Edit Width/Height to apply custom dimensions'
              }</span>

              <div class="field">
                <div class="field-row"><span>Fit Mode</span></div>
                <select id="img-fit">
                  <option value="cover" ${settings.imageFitMode === 'cover' ? 'selected' : ''}>Crop to fill (exact W×H)</option>
                  <option value="contain" ${settings.imageFitMode === 'contain' ? 'selected' : ''}>Fit inside (no crop)</option>
                </select>
              </div>
            </div>

            <div class="control-group">
              <div class="group-label">💾 Step 2: Strict File Size Limit (Optional)</div>
              <div class="target-row">
                <div class="field">
                  <div class="field-row"><span>Target Limit</span></div>
                  <input
                    id="target-size"
                    type="number"
                    min="1"
                    step="any"
                    placeholder="e.g., 200"
                    value="${escapeHtml(targetInput)}"
                  />
                </div>
                <div class="field">
                  <div class="field-row"><span>Unit</span></div>
                  <select id="target-unit">
                    <option value="KB" ${targetUnit === 'KB' ? 'selected' : ''}>KB</option>
                    <option value="MB" ${targetUnit === 'MB' ? 'selected' : ''}>MB</option>
                  </select>
                </div>
              </div>
              <span class="field-hint">⚡ Precision targeting locks your file size right under this limit (between 90% and 100% of target value).</span>
            </div>

            <div class="control-group">
              <div class="group-label">Save As Format</div>
              <div class="format-grid">
                <button class="format-btn ${settings.imageFormat === 'jpeg' ? 'active' : ''}" data-format="jpeg" type="button">
                  <span class="format-name">JPEG</span>
                  <span class="format-desc">Standard</span>
                </button>
                <button class="format-btn ${settings.imageFormat === 'jpg' ? 'active' : ''}" data-format="jpg" type="button">
                  <span class="format-name">JPG</span>
                  <span class="format-desc">Classic</span>
                </button>
                <button class="format-btn ${settings.imageFormat === 'png' ? 'active' : ''}" data-format="png" type="button">
                  <span class="format-name">PNG</span>
                  <span class="format-desc">Lossless</span>
                </button>
                <button class="format-btn ${settings.imageFormat === 'webp' || settings.imageFormat === 'auto' ? 'active' : ''}" data-format="webp" type="button">
                  <span class="format-name">WEBP</span>
                  <span class="format-desc">Modern</span>
                </button>
              </div>

              <div class="field">
                <div class="field-row">
                  <span>Image Quality</span>
                  <span class="field-val">${Math.round(settings.imageQuality * 100)}%</span>
                </div>
                <input id="img-quality" type="range" min="15" max="95" value="${Math.round(settings.imageQuality * 100)}" />
              </div>
            </div>

            <div class="control-group">
              <div class="group-label">PDF Controls</div>
              <div class="field">
                <div class="field-row">
                  <span>Render Resolution</span>
                  <span class="field-val">${settings.pdfDpi} DPI</span>
                </div>
                <input id="pdf-dpi" type="range" min="72" max="200" step="2" value="${settings.pdfDpi}" />
              </div>

              <div class="field">
                <div class="field-row">
                  <span>Page JPEG Quality</span>
                  <span class="field-val">${Math.round(settings.pdfQuality * 100)}%</span>
                </div>
                <input id="pdf-quality" type="range" min="30" max="92" value="${Math.round(settings.pdfQuality * 100)}" />
              </div>
            </div>

            <div class="deck-actions">
              <button class="btn" id="apply-changes-btn" type="button" ${queue.length === 0 || isProcessing ? 'disabled' : ''}>Apply Changes</button>
              <button class="btn btn-primary" id="save-download-btn" type="button" ${doneCount === 0 ? 'disabled' : ''}>Save &amp; Download</button>
            </div>
          </div>
        </aside>

        <section class="stage">
          <div class="dropzone" id="dropzone" tabindex="0" role="button" aria-label="Drop images or PDFs">
            <div class="drop-icon">↓</div>
            <div class="drop-title">Drop Images or PDFs here</div>
            <div class="drop-sub">JPG, PNG, WebP, PDF · Paste image (⌘V) · Batch supported</div>
            <button class="btn btn-primary" type="button" id="browse-btn">Select Files</button>
            <input id="file-input" type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf" hidden />
          </div>

          <div class="privacy-banner">
            <span class="privacy-tag">ZERO BACKEND</span>
            <span>Our "server" is an empty cardboard box. We literally can't see, save, or sell your files — everything is crunched inside your browser's own RAM &amp; cache. Close the tab and poof, gone forever.</span>
          </div>

          ${
            queue.length > 0
              ? `
            <div class="queue-bar">
              <span class="group-label">${queue.length} file${queue.length === 1 ? '' : 's'} · ${doneCount} ready</span>
              <div class="queue-actions">
                <button class="btn btn-sm" id="recompress-btn" ${isProcessing ? 'disabled' : ''}>Re-run All</button>
                ${
                  doneCount >= 2
                    ? `<button class="btn btn-sm btn-primary" id="zip-btn">Download All (.zip)</button>`
                    : ''
                }
                <button class="btn btn-sm" id="clear-btn">Clear</button>
              </div>
            </div>
            <div class="queue-list">
              ${queue.map(renderQueueItem).join('')}
            </div>
          `
              : ''
          }
        </section>
      </main>

      <footer class="site-footer">
        <span>Created with <span class="footer-heart" aria-label="love">♥</span> by <strong>Souvik</strong></span>
        <a href="https://github.com/iamsouviki/shrinkpress" target="_blank" rel="noopener noreferrer">GitHub // iamsouviki/shrinkpress</a>
      </footer>
    </div>
    ${renderModal()}
  `;

  bindEvents();
}

function bindEvents(): void {
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input') as HTMLInputElement | null;
  const browseBtn = document.getElementById('browse-btn');

  browseBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput?.click();
  });

  dropzone?.addEventListener('click', () => fileInput?.click());

  dropzone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragging');
  });

  dropzone?.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragging');
  });

  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragging');
    if (e.dataTransfer?.files.length) enqueueFiles(e.dataTransfer.files);
  });

  fileInput?.addEventListener('change', () => {
    if (fileInput.files?.length) enqueueFiles(fileInput.files);
    fileInput.value = '';
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset as PresetLevel;
      if (p === 'custom') {
        settings.preset = 'custom';
        render();
      } else {
        applyPreset(p);
      }
    });
  });

  const targetSizeEl = document.getElementById('target-size') as HTMLInputElement | null;
  targetSizeEl?.addEventListener('input', () => {
    targetInput = targetSizeEl.value;
    syncTargetBytes();
  });

  const targetUnitEl = document.getElementById('target-unit') as HTMLSelectElement | null;
  targetUnitEl?.addEventListener('change', () => {
    targetUnit = targetUnitEl.value as 'KB' | 'MB';
    syncTargetBytes();
    render();
  });

  const imgQuality = document.getElementById('img-quality') as HTMLInputElement | null;
  imgQuality?.addEventListener('input', () => {
    settings.preset = 'custom';
    settings.imageQuality = Number(imgQuality.value) / 100;
    const valEl = imgQuality.previousElementSibling?.querySelector('.field-val');
    if (valEl) valEl.textContent = `${imgQuality.value}%`;
  });
  imgQuality?.addEventListener('change', () => render());

  const PRESET_DIMS: Partial<Record<ImageResizePreset, { w: number; h: number }>> = {
    'passport-us': { w: 600, h: 600 },
    'passport-eu-in': { w: 413, h: 531 },
    'pan-in': { w: 295, h: 413 },
    'square-1080': { w: 1080, h: 1080 },
    'hd-1080': { w: 1920, h: 1080 },
    'a4-150': { w: 1240, h: 1754 },
  };

  const imgDim = document.getElementById('img-dim') as HTMLSelectElement | null;
  imgDim?.addEventListener('change', () => {
    settings.preset = 'custom';
    const val = imgDim.value as ImageResizePreset;
    settings.imageResizePreset = val;
    if (val === 'original') settings.imageMaxDimension = 0;
    else if (val === 'max-2560') settings.imageMaxDimension = 2560;
    else if (val === 'max-1920') settings.imageMaxDimension = 1920;
    else if (val === 'max-1280') settings.imageMaxDimension = 1280;
    else {
      settings.imageMaxDimension = 0;
      const d = PRESET_DIMS[val];
      if (d) {
        settings.imageCustomWidth = d.w;
        settings.imageCustomHeight = d.h;
        settings.imageDimensionUnit = 'px';
      }
    }
    render();
  });

  const imgCustomW = document.getElementById('img-custom-w') as HTMLInputElement | null;
  imgCustomW?.addEventListener('input', () => {
    settings.preset = 'custom';
    settings.imageResizePreset = 'custom-wh';
    settings.imageCustomWidth = Math.max(1, Number(imgCustomW.value) || 912);
  });

  const imgCustomH = document.getElementById('img-custom-h') as HTMLInputElement | null;
  imgCustomH?.addEventListener('input', () => {
    settings.preset = 'custom';
    settings.imageResizePreset = 'custom-wh';
    settings.imageCustomHeight = Math.max(1, Number(imgCustomH.value) || 569);
  });

  const imgUnit = document.getElementById('img-unit') as HTMLSelectElement | null;
  imgUnit?.addEventListener('change', () => {
    settings.preset = 'custom';
    settings.imageResizePreset = 'custom-wh';
    settings.imageDimensionUnit = imgUnit.value as DimensionUnit;
    render();
  });

  const imgDpi = document.getElementById('img-dpi') as HTMLInputElement | null;
  imgDpi?.addEventListener('input', () => {
    settings.preset = 'custom';
    settings.imageDpi = Math.max(72, Number(imgDpi.value) || 300);
  });

  const imgFit = document.getElementById('img-fit') as HTMLSelectElement | null;
  imgFit?.addEventListener('change', () => {
    settings.preset = 'custom';
    settings.imageFitMode = imgFit.value as ImageFitMode;
    render();
  });

  document.querySelectorAll<HTMLButtonElement>('[data-format]').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.preset = 'custom';
      settings.imageFormat = btn.dataset.format as ImageOutputFormat;
      render();
    });
  });

  document.getElementById('apply-changes-btn')?.addEventListener('click', recompressAll);
  document.getElementById('save-download-btn')?.addEventListener('click', () => void saveAndDownload());

  const pdfDpi = document.getElementById('pdf-dpi') as HTMLInputElement | null;
  pdfDpi?.addEventListener('input', () => {
    settings.preset = 'custom';
    settings.pdfDpi = Number(pdfDpi.value);
    const valEl = pdfDpi.previousElementSibling?.querySelector('.field-val');
    if (valEl) valEl.textContent = `${pdfDpi.value} DPI`;
  });
  pdfDpi?.addEventListener('change', () => render());

  const pdfQuality = document.getElementById('pdf-quality') as HTMLInputElement | null;
  pdfQuality?.addEventListener('input', () => {
    settings.preset = 'custom';
    settings.pdfQuality = Number(pdfQuality.value) / 100;
    const valEl = pdfQuality.previousElementSibling?.querySelector('.field-val');
    if (valEl) valEl.textContent = `${pdfQuality.value}%`;
  });
  pdfQuality?.addEventListener('change', () => render());

  document.getElementById('recompress-btn')?.addEventListener('click', recompressAll);
  document.getElementById('zip-btn')?.addEventListener('click', () => void downloadAllZip());
  document.getElementById('clear-btn')?.addEventListener('click', clearQueue);

  document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id!;
      const action = btn.dataset.action!;
      const item = queue.find((i) => i.id === id);
      if (!item) return;

      if (action === 'download' && item.compressedBlob) {
        downloadBlob(item.compressedBlob, item.outputName ?? item.file.name);
      } else if (action === 'remove') {
        removeItem(id);
      } else if (action === 'inspect') {
        inspectingId = id;
        splitPercent = 50;
        render();
      }
    });
  });

  document.getElementById('close-modal')?.addEventListener('click', () => {
    inspectingId = null;
    render();
  });

  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      inspectingId = null;
      render();
    }
  });

  const splitSlider = document.getElementById('split-slider') as HTMLInputElement | null;
  splitSlider?.addEventListener('input', () => {
    splitPercent = Number(splitSlider.value);
    const top = document.getElementById('compare-top');
    const line = document.getElementById('compare-line');
    const val = document.getElementById('split-val');
    if (top) top.style.clipPath = `inset(0 0 0 ${splitPercent}%)`;
    if (line) line.style.left = `${splitPercent}%`;
    if (val) val.textContent = `${splitPercent}%`;
  });
}

window.addEventListener('paste', (e) => {
  const files = e.clipboardData?.files;
  if (files?.length) enqueueFiles(files);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && inspectingId) {
    inspectingId = null;
    render();
  }
});

render();
