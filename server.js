'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const multer = require('multer');
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');

const PORT = process.env.PORT || 3000;
const MAX_FILES = 50;
const MAX_FILE_MB = 15;
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

// Page sizes in PDF points (portrait)
const PAGE_SIZES = {
  a3: [841.89, 1190.55],
  a4: [595.28, 841.89],
  a5: [419.53, 595.28],
  letter: [612, 792],
  legal: [612, 1008],
};
const MARGINS = { none: 0, small: 18, medium: 36 };
const QUALITY = {
  low: { max: 1200, q: 55 },
  medium: { max: 1800, q: 75 },
  high: { max: 2600, q: 90 },
  original: null,
};

const app = express();
app.disable('x-powered-by');
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'upgrade-insecure-requests': null, // allow plain http on localhost
      },
    },
  })
);

app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many conversions. Please wait a few minutes and try again.' },
}));

// Files stay in memory only; nothing is written to disk.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: MAX_FILES, fields: 10 },
  fileFilter: (_req, file, cb) => {
    // Some systems send webp as octet-stream; real content is verified by sharp afterwards.
    if (!ALLOWED_MIME.has(file.mimetype) && file.mimetype !== 'application/octet-stream') {
      const err = new Error('Only JPG, PNG and WEBP images are allowed.');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

// Validate real content (not just the extension/MIME), fix rotation, compress.
async function prepareImage(buffer, quality) {
  const meta = await sharp(buffer, { limitInputPixels: 80e6 }).metadata();
  if (!ALLOWED_FORMATS.has(meta.format)) throw new Error('Unsupported image content.');

  let pipeline = sharp(buffer, { limitInputPixels: 80e6 }).rotate();
  const preset = QUALITY[quality];
  let type;
  if (preset) {
    pipeline = pipeline
      .resize({ width: preset.max, height: preset.max, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: preset.q, mozjpeg: true });
    type = 'jpg';
  } else if (meta.format === 'jpeg') {
    pipeline = pipeline.jpeg({ quality: 95 });
    type = 'jpg';
  } else {
    pipeline = pipeline.png(); // PNG/WEBP kept lossless (keeps transparency)
    type = 'png';
  }
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  return { data, type, width: info.width, height: info.height };
}

function layoutPage(opts, w, h) {
  const m = MARGINS[opts.margin];
  if (opts.pageSize === 'fit') {
    const scale = Math.min(0.75, 1200 / Math.max(w, h));
    const iw = w * scale, ih = h * scale;
    return { pw: iw + m * 2, ph: ih + m * 2, x: m, y: m, iw, ih };
  }
  let [pw, ph] = PAGE_SIZES[opts.pageSize];
  const landscape = opts.orientation === 'auto' ? w > h : opts.orientation === 'landscape';
  if (landscape) [pw, ph] = [ph, pw];
  const s = Math.min((pw - m * 2) / w, (ph - m * 2) / h);
  const iw = w * s, ih = h * s;
  return { pw, ph, x: (pw - iw) / 2, y: (ph - ih) / 2, iw, ih };
}

app.post('/api/convert', upload.array('images', MAX_FILES), async (req, res, next) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Add at least one image first.' });
    }
    const opts = {
      pageSize: pick(req.body.pageSize, [...Object.keys(PAGE_SIZES), 'fit'], 'a4'),
      orientation: pick(req.body.orientation, ['portrait', 'landscape', 'auto'], 'auto'),
      margin: pick(req.body.margin, Object.keys(MARGINS), 'small'),
      quality: pick(req.body.quality, Object.keys(QUALITY), 'medium'),
    };

    const pdf = await PDFDocument.create();
    pdf.setTitle('Converted images');
    pdf.setProducer('Pagestack');

    for (const file of req.files) {
      let img;
      try {
        img = await prepareImage(file.buffer, opts.quality);
      } catch {
        return res.status(400).json({ error: `"${path.basename(file.originalname)}" is not a valid image.` });
      }
      const embedded = img.type === 'jpg' ? await pdf.embedJpg(img.data) : await pdf.embedPng(img.data);
      const { pw, ph, x, y, iw, ih } = layoutPage(opts, img.width, img.height);
      pdf.addPage([pw, ph]).drawImage(embedded, { x, y, width: iw, height: ih });
    }

    const bytes = await pdf.save();
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="images.pdf"',
      'Cache-Control': 'no-store',
    });
    res.send(Buffer.from(bytes));
  } catch (err) {
    next(err);
  }
});

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

// Error handler (never leaks stack traces)
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const msg = {
      LIMIT_FILE_SIZE: `Each image must be under ${MAX_FILE_MB} MB.`,
      LIMIT_FILE_COUNT: `You can convert up to ${MAX_FILES} images at once.`,
      LIMIT_UNEXPECTED_FILE: 'Unexpected file field.',
    }[err.code] || 'Upload failed.';
    return res.status(400).json({ error: msg });
  }
  if (err.status === 400) return res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong while creating the PDF. Please try again.' });
});

app.listen(PORT, () => console.log(`Pagestack running at http://localhost:${PORT}`));
