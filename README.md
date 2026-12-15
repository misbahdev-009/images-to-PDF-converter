# Pagestack – Images to PDF

Upload multiple JPG / PNG / WEBP images, reorder them, preview or remove any of them,
adjust compression, page size and orientation, then download a single PDF.

## Run it

```bash
npm install
npm start
# open http://localhost:3000
```
Requires Node.js 18+. Set `PORT` to change the port.

## Features
- Multi-file upload with drag & drop or file picker (JPG, PNG, WEBP)
- Drag-to-reorder plus ← → buttons (works on touch devices and with keyboard)
- Live thumbnails, per-image remove, remove all
- Page size: A3, A4, A5, Letter, Legal, or "match each image"
- Orientation: auto (per image), portrait, landscape; margin: none / small / medium
- Compression: smallest, balanced, high, or original (lossless PNG / high-quality JPEG)
- Upload progress, clear errors, instant download with a custom file name
- Responsive layout, keyboard accessible, light and dark mode

## Project structure
```
server.js          Express API (POST /api/convert) + static hosting
public/index.html  UI
public/styles.css  Styling
public/app.js      Upload, reorder, settings, download logic
```

## Security
- Helmet (strict Content-Security-Policy, nosniff, etc.), `x-powered-by` disabled
- Rate limiting on `/api` (40 requests / 15 min / IP)
- Multer memory storage: nothing is written to disk
- Limits: 15 MB per file, 50 files per request
- MIME-type filter **and** real content validation with sharp (fake images are rejected),
  pixel-count limit against decompression bombs
- Options whitelisted server-side; stack traces never sent to the client
- UI renders file names with `textContent` (no HTML injection)

## Tech
Node.js, Express, Multer, pdf-lib, sharp (decodes WEBP, fixes EXIF rotation, compresses).
