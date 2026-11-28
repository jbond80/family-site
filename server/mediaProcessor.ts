import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import exifr from 'exifr';
import sharp from 'sharp';
import { TMP_UPLOAD_DIR } from './db.js';
import { storage } from './storage.js';
import type { MediaKind } from './types.js';

const execFileAsync = promisify(execFile);

export interface ProcessedMedia {
  kind: MediaKind;
  originalFilename: string;
  mimeType: string;
  originalPath: string;
  thumbPath: string | null;
  webPath: string | null;
  largePath: string | null;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  takenAt: string | null;
  cameraMake: string | null;
  cameraModel: string | null;
  lensModel: string | null;
  focalLength: string | null;
  aperture: string | null;
  shutterSpeed: string | null;
  iso: number | null;
  title: string | null;
  caption: string | null;
}

export class MediaValidationError extends Error {
  statusCode = 400;
  constructor(msg: string) {
    super(msg);
    this.name = 'MediaValidationError';
  }
}

// Web renditions: long-edge size and WebP quality
const VARIANTS = [
  { dir: 'thumbs', size: 600, quality: 80 },
  { dir: 'web', size: 1600, quality: 84 },
  { dir: 'large', size: 2400, quality: 88 },
] as const;

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'heif', 'avif']);

interface DetectedType {
  kind: MediaKind;
  mime: string;
  heif?: boolean;
}

async function readHeader(filePath: string, length = 64): Promise<Buffer> {
  const handle = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function startsWith(buf: Buffer, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buf[offset + i] === b);
}

function ascii(buf: Buffer, start: number, end: number): string {
  if (buf.length < end) return '';
  return buf.toString('latin1', start, end);
}

// Never trust file.mimetype: the type comes only from the leading bytes
export function detectMediaType(buf: Buffer): DetectedType {
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { kind: 'photo', mime: 'image/jpeg' };
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'photo', mime: 'image/png' };
  if (ascii(buf, 0, 6) === 'GIF87a' || ascii(buf, 0, 6) === 'GIF89a') return { kind: 'photo', mime: 'image/gif' };
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return { kind: 'photo', mime: 'image/webp' };
  if (ascii(buf, 4, 8) === 'ftyp') {
    const brand = ascii(buf, 8, 12);
    if (HEIF_BRANDS.has(brand)) {
      const heic = brand.startsWith('hei') || brand.startsWith('hev');
      return { kind: 'photo', mime: heic ? 'image/heic' : 'image/heif', heif: true };
    }
    if (brand === 'qt  ') return { kind: 'video', mime: 'video/quicktime' };
    if (brand.startsWith('M4A') || brand.startsWith('M4B')) {
      throw new MediaValidationError('Audio files are not supported');
    }
    return { kind: 'video', mime: 'video/mp4' };
  }
  if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3])) return { kind: 'video', mime: 'video/webm' };
  throw new MediaValidationError('Unsupported file type. Upload JPEG, PNG, WebP, GIF, HEIC, MP4, MOV, or WebM files.');
}

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

async function convertHeifToJpeg(inputPath: string, outputPath: string): Promise<void> {
  // macOS sips, then Linux heif-convert (libheif-examples), then ffmpeg as the last resort
  const attempts: [string, string[]][] = [
    ['sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', 'best', inputPath, '--out', outputPath]],
    ['heif-convert', [inputPath, outputPath]],
    ['ffmpeg', ['-y', '-i', inputPath, '-frames:v', '1', '-q:v', '1', outputPath]],
  ];
  let lastError: unknown;
  for (const [cmd, args] of attempts) {
    try {
      await execFileAsync(cmd, args, { timeout: 60000 });
      await fsp.access(outputPath);
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

function colorPipeline(src: string | Buffer): sharp.Sharp {
  // Auto-orient, keep the embedded ICC profile so Lightroom / Photoshop edits stay true-to-edit
  return sharp(src, { failOn: 'error' }).rotate().toColorspace('srgb').keepIccProfile();
}

async function writeVariants(src: string | Buffer, uuid: string, sizes: readonly (typeof VARIANTS)[number][]) {
  const out: Record<string, string> = {};
  for (const v of sizes) {
    const buffer = await colorPipeline(src)
      .resize({ width: v.size, height: v.size, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: v.quality, smartSubsample: true })
      .toBuffer();
    const rel = `${v.dir}/${uuid}.webp`;
    await storage.saveBuffer(rel, buffer);
    out[v.dir] = rel;
  }
  return out;
}

function textValue(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (Array.isArray(value)) return textValue(value[0]);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return textValue(obj.value ?? obj['x-default'] ?? Object.values(obj)[0]);
  }
  return null;
}

function numberValue(value: unknown): number | null {
  if (Array.isArray(value)) return numberValue(value[0]);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function formatFocalLength(value: unknown): string | null {
  const n = numberValue(value);
  return n && n > 0 ? `${Math.round(n)}mm` : null;
}

export function formatAperture(value: unknown): string | null {
  const n = numberValue(value);
  return n && n > 0 ? `f/${n.toFixed(1)}` : null;
}

export function formatShutterSpeed(value: unknown): string | null {
  const n = numberValue(value);
  if (!n || n <= 0) return null;
  if (n >= 1) return `${Number.isInteger(n) ? n : n.toFixed(1)}s`;
  return `1/${Math.round(1 / n)}s`;
}

interface ExtractedMetadata {
  takenAt: string | null;
  cameraMake: string | null;
  cameraModel: string | null;
  lensModel: string | null;
  focalLength: string | null;
  aperture: string | null;
  shutterSpeed: string | null;
  iso: number | null;
  title: string | null;
  caption: string | null;
}

const EMPTY_METADATA: ExtractedMetadata = {
  takenAt: null,
  cameraMake: null,
  cameraModel: null,
  lensModel: null,
  focalLength: null,
  aperture: null,
  shutterSpeed: null,
  iso: null,
  title: null,
  caption: null,
};

async function extractMetadata(filePath: string): Promise<ExtractedMetadata> {
  try {
    const exif = await exifr.parse(filePath, { tiff: true, exif: true, iptc: true, xmp: true, icc: false });
    if (!exif) return { ...EMPTY_METADATA };
    const dt = exif.DateTimeOriginal || exif.CreateDate;
    const iso = numberValue(exif.ISO);
    return {
      takenAt: dt instanceof Date && !Number.isNaN(dt.getTime()) ? dt.toISOString() : null,
      cameraMake: textValue(exif.Make),
      cameraModel: textValue(exif.Model),
      lensModel: textValue(exif.LensModel),
      focalLength: formatFocalLength(exif.FocalLength),
      aperture: formatAperture(exif.FNumber),
      shutterSpeed: formatShutterSpeed(exif.ExposureTime),
      iso: iso === null ? null : Math.round(iso),
      title: textValue(exif.title) ?? textValue(exif.ObjectName),
      caption: textValue(exif.ImageDescription) ?? textValue(exif.Caption) ?? textValue(exif.description),
    };
  } catch {
    // Ignore malformed or missing metadata
    return { ...EMPTY_METADATA };
  }
}

async function extractVideoFrame(videoFilePath: string): Promise<Buffer | null> {
  const tempFrame = path.join(TMP_UPLOAD_DIR, `vframe-${crypto.randomUUID()}.jpg`);
  const tryAt = (timestamp: string) =>
    execFileAsync('ffmpeg', ['-y', '-ss', timestamp, '-i', videoFilePath, '-frames:v', '1', '-q:v', '2', tempFrame], {
      timeout: 30000,
    });
  try {
    try {
      await tryAt('00:00:01');
      await fsp.access(tempFrame);
    } catch {
      await tryAt('00:00:00');
    }
    return await fsp.readFile(tempFrame);
  } catch {
    return null;
  } finally {
    await fsp.unlink(tempFrame).catch(() => {});
  }
}

function orientedSize(meta: sharp.Metadata): { width: number | null; height: number | null } {
  const w = meta.width ?? null;
  const h = meta.height ?? null;
  return (meta.orientation ?? 1) >= 5 ? { width: h, height: w } : { width: w, height: h };
}

// Processes a file on disk into originals/ + WebP renditions. The source file is left untouched.
export async function processMediaFile(sourceFilePath: string, originalFilename: string): Promise<ProcessedMedia> {
  const uuid = crypto.randomUUID();
  const header = await readHeader(sourceFilePath);
  const type = detectMediaType(header);
  const written: string[] = [];

  try {
    if (type.kind === 'video') {
      const originalRel = `originals/${uuid}${EXT_BY_MIME[type.mime]}`;
      await storage.saveFile(originalRel, sourceFilePath);
      written.push(originalRel);
      const stat = await fsp.stat(sourceFilePath);

      let width: number | null = null;
      let height: number | null = null;
      let variants: Record<string, string> = {};
      const frame = await extractVideoFrame(sourceFilePath);
      if (frame) {
        const meta = await sharp(frame).metadata();
        width = meta.width ?? null;
        height = meta.height ?? null;
        variants = await writeVariants(frame, uuid, VARIANTS.slice(0, 2));
        written.push(...Object.values(variants));
      }
      return {
        ...EMPTY_METADATA,
        kind: 'video',
        originalFilename,
        mimeType: type.mime,
        originalPath: originalRel,
        thumbPath: variants.thumbs ?? null,
        webPath: variants.web ?? null,
        largePath: null,
        width,
        height,
        sizeBytes: stat.size,
      };
    }

    const metadata = await extractMetadata(sourceFilePath);

    // Decode with sharp; HEIC/HEIF that sharp can't read is converted to a temporary JPEG
    let decodePath = sourceFilePath;
    let tmpJpg: string | null = null;
    let meta: sharp.Metadata;
    try {
      try {
        meta = await sharp(decodePath, { failOn: 'error' }).metadata();
        if (type.heif) await sharp(decodePath).resize(8, 8).toBuffer();
      } catch {
        if (!type.heif) throw new MediaValidationError('Unable to decode image file');
        tmpJpg = path.join(TMP_UPLOAD_DIR, `heif-${uuid}.jpg`);
        try {
          await convertHeifToJpeg(sourceFilePath, tmpJpg);
          decodePath = tmpJpg;
          meta = await sharp(decodePath).metadata();
        } catch {
          throw new MediaValidationError('Unable to decode HEIC image');
        }
      }

      const mimeType = decodePath === sourceFilePath ? type.mime : 'image/jpeg';
      const originalRel = `originals/${uuid}${EXT_BY_MIME[mimeType]}`;
      await storage.saveFile(originalRel, decodePath);
      written.push(originalRel);

      const variants = await writeVariants(decodePath, uuid, VARIANTS);
      written.push(...Object.values(variants));
      const { width, height } = orientedSize(meta);

      return {
        ...metadata,
        kind: 'photo',
        originalFilename,
        mimeType,
        originalPath: originalRel,
        thumbPath: variants.thumbs,
        webPath: variants.web,
        largePath: variants.large,
        width,
        height,
        sizeBytes: (await fsp.stat(decodePath)).size,
      };
    } finally {
      if (tmpJpg) await fsp.unlink(tmpJpg).catch(() => {});
    }
  } catch (err) {
    await Promise.all(written.map((rel) => storage.deleteFile(rel)));
    if (err instanceof MediaValidationError) throw err;
    if (type.kind === 'photo') throw new MediaValidationError('Unable to decode image file');
    throw err;
  }
}

export async function processUploadedFile(file: Express.Multer.File): Promise<ProcessedMedia> {
  try {
    return await processMediaFile(file.path, file.originalname);
  } finally {
    await fsp.unlink(file.path).catch(() => {});
  }
}

// Remove multer temp files left behind when a request exits before processing them
export async function cleanupUploadedFiles(req: {
  file?: Express.Multer.File;
  files?: Express.Multer.File[] | Record<string, Express.Multer.File[]>;
}): Promise<void> {
  const paths: string[] = [];
  if (req.file?.path) paths.push(req.file.path);
  if (Array.isArray(req.files)) {
    for (const f of req.files) paths.push(f.path);
  } else if (req.files) {
    for (const list of Object.values(req.files)) {
      for (const f of list) paths.push(f.path);
    }
  }
  await Promise.all(paths.map((p) => fsp.unlink(p).catch(() => {})));
}

export async function deletePhotoFiles(photo: {
  original_path: string | null;
  thumb_path: string | null;
  web_path: string | null;
  large_path: string | null;
}): Promise<void> {
  await Promise.all([
    storage.deleteFile(photo.original_path),
    storage.deleteFile(photo.thumb_path),
    storage.deleteFile(photo.web_path),
    storage.deleteFile(photo.large_path),
  ]);
}
