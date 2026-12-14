# ShrinkPress

**100% Client-Side Image & PDF Compressor, Strict Target-Size Tuner, and Passport/ID Photo Resizer.**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-ff4d00?style=flat-square)](https://iamsouviki.github.io/shrinkpress/)
[![Zero Backend](https://img.shields.io/badge/Backend-0%20KB%20Uploaded-137a47?style=flat-square)](#-privacy--zero-backend-guarantee)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6.4-646cff?style=flat-square)](https://vitejs.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-141413?style=flat-square)](./LICENSE)

> **Live App:** https://iamsouviki.github.io/shrinkpress/

ShrinkPress shrinks images (`JPG`, `JPEG`, `PNG`, `WebP`) and `PDF` documents directly inside your browser. No file ever leaves your device—there is no backend server, no cloud queue, and no file retention.

---

## 🔒 Privacy & Zero-Backend Guarantee

Our "server" is an empty cardboard box. We literally cannot see, save, log, or sell your passport photos, ID scans, or PDFs:

- All decoding, canvas rendering, binary-search quality tuning, and PDF reconstruction happen in **browser memory (RAM & local cache)**.
- The `pdfjs-dist` worker is bundled locally with the app—no third-party processing APIs are called.
- Close the browser tab and everything in memory is gone.

---

## ✨ Features

### 1. Precision Image Compression & Format Conversion
- **Formats supported:** `JPEG` (`.jpeg`), `JPG` (`.jpg`), `PNG` (`.png` lossless), `WEBP` (`.webp` modern), and `Auto` (`PNG → WebP`, keeping `JPG`/`WebP`).
- **Smart guard:** If a compressed file ends up larger than the original (when dimensions are unchanged), ShrinkPress automatically keeps the original file.
- **Interactive Compare Modal:** Inspect compressed images side-by-side against the original using a draggable split-slider (`0%–100%`).

### 2. Client-Side PDF Compression
- Renders PDF pages locally using `pdfjs-dist` with a bundled web worker (`pdf.worker.min.mjs`).
- Re-encodes page bitmaps at configurable **Render Resolution (`72–200 DPI`)** and **Page JPEG Quality (`30%–92%`)**.
- Rebuilds a compact PDF with `pdf-lib` (`useObjectStreams: true`) while preserving original page dimensions in PDF points.
- Reports real-time per-page progress (`Page X/Y`) and keeps the original if the compressed output is not smaller.

### 3. Step 1: Dimensions, Units, DPI & Passport Presets
Built-in **300 DPI** presets and custom unit conversion (`px`, `in`, `cm`, `mm`):

| Preset | Dimensions | Use Case |
| :--- | :--- | :--- |
| **US Passport / Visa** | `600 × 600 px` | 2×2 in at 300 DPI |
| **India / EU / UK Passport** | `413 × 531 px` | 35×45 mm at 300 DPI |
| **PAN Card India** | `295 × 413 px` | 25×35 mm at 300 DPI |
| **Square** | `1080 × 1080 px` | Social / profile |
| **HD 16:9** | `1920 × 1080 px` | Widescreen display |
| **A4 Portrait (150 DPI)** | `1240 × 1754 px` | Document / print |
| **Custom Width × Height** | Any `W × H` | `px`, `in`, `cm`, `mm` + custom `DPI` |

- **Fit Modes:** `Crop to fill (exact W×H)` (`cover`, center-cropped) or `Fit inside (no crop)` (`contain`).

### 4. Step 2: Strict File Size Limit (Optional)
- Enter any target limit in **`KB`** or **`MB`** (e.g., `200 KB`, `1.5 MB`).
- **Images:** Runs a 10-step binary search over encoding quality (`0.01–1.0`) to lock output size right under your target limit; if no exact dimension lock is active and quality alone isn't enough, progressively scales dimensions (`×0.78`). When a Passport/ID or custom `W × H` is active, exact pixel dimensions are preserved.
- **PDFs:** Renders pages once and binary-searches JPEG quality (`0.08–0.92`) across scale factors (`1.0`, `0.72`, `0.5`) to meet the target limit.

### 5. Batch Workflow & Shortcuts
- **Drag & Drop**, **File Picker**, or **Clipboard Paste (`⌘V` / `Ctrl+V`)** for images.
- **Quick Presets:** `Extreme`, `Balanced`, `High`, and `Custom`.
- **Apply Changes & Save:** Re-run the entire queue with updated settings via `Apply Changes`, download single files directly, or bundle multiple outputs into `shrinkpress-bundle.zip` via `JSZip`.

---

## 🏗 Architecture

```mermaid
flowchart LR
    A["Drop / Paste / Select Files"] --> B{"File Type"}
    B -- "JPG / PNG / WebP" --> C["Image Engine (src/compressors/image.ts)"]
    B -- "PDF" --> D["PDF Engine (src/compressors/pdf.ts)"]
    C --> C1["createImageBitmap + Canvas"]
    C1 --> C2["Unit/DPI Resize & Crop + Binary Search"]
    D --> D1["pdfjs-dist Local Worker"]
    D1 --> D2["Canvas JPEG Encode + pdf-lib Rebuild"]
    C2 --> E["In-Memory Blob + Telemetry"]
    D2 --> E
    E --> F["Compare Modal / Download / JSZip Bundle"]
```

---

## 🚀 Local Development

### Prerequisites
- **Node.js** `>= 20` (tested on `v26.8.1`)
- **npm** `>= 10`

### Setup & Run

```bash
git clone https://github.com/iamsouviki/shrinkpress.git
cd shrinkpress
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

### Production Build

```bash
npm run build
npm run preview
```

---

## 📁 Project Structure

```text
shrinkpress/
├── .github/workflows/
│   └── deploy.yml              # GitHub Pages CI/CD workflow
├── public/
│   ├── robots.txt              # Search engine crawl rules
│   └── sitemap.xml             # Sitemap for GitHub Pages URL
├── src/
│   ├── compressors/
│   │   ├── image.ts            # Canvas resize, crop, unit/DPI math, target-size search
│   │   └── pdf.ts              # pdfjs-dist render + pdf-lib rebuild + target-size search
│   ├── main.ts                 # UI rendering, queue orchestration, compare modal, ZIP export
│   ├── style.css               # Industrial/utilitarian design system
│   ├── types.ts                # TypeScript interfaces & presets
│   └── vite-env.d.ts           # Vite client asset types (?url)
├── index.html                  # SEO meta tags, Open Graph, Twitter Card, JSON-LD
├── package.json
├── tsconfig.json
├── vite.config.ts              # Relative base ('./') for GitHub Pages
└── LICENSE
```

---

## 🛠 Tech Stack

- **[Vite](https://vitejs.dev/)** + **[TypeScript](https://www.typescriptlang.org/)** — Fast bundler, strict types, zero UI framework overhead
- **[pdf-lib](https://pdf-lib.js.org/)** — Pure-JS PDF document creation & object stream compression
- **[pdfjs-dist](https://mozilla.github.io/pdf.js/)** — Client-side PDF page rendering via bundled Web Worker
- **[JSZip](https://stuk.github.io/jszip/)** — In-browser `.zip` archive generation for batch downloads
- **HTML5 Canvas (`createImageBitmap` / `toBlob`)** — Native hardware-accelerated image resizing and encoding

---

## 🌐 Deployment (GitHub Pages)

This repository includes [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) configured for GitHub Pages:

1. Push changes to a feature branch and open a Pull Request into `main` (`main` is branch-protected).
2. Merging into `main` triggers the workflow: `npm ci` → `npm run build` → `actions/upload-pages-artifact` → `actions/deploy-pages`.
3. Live site updates at https://iamsouviki.github.io/shrinkpress/.

---

## 🤝 Contributing

1. Fork the repository
2. Create your feature branch (`git checkout -b feat/my-feature`)
3. Run `npm run build` to verify TypeScript and production bundling
4. Commit your changes and open a Pull Request against `main`

---

## 📄 License

Distributed under the **MIT License**. See [`LICENSE`](./LICENSE) for details.

---

Created with ♥ by **Souvik**
