import crypto from 'node:crypto';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import { Router, type Request, type Response } from 'express';
import {
  asyncHandler,
  canAccessCollection,
  checkRateLimit,
  clearRateLimit,
  getOrCreateVisitorToken,
  getVisitorToken,
  isAdmin,
  PIN_UNLOCK_DAYS,
  recordFailure,
} from '../auth.js';
import { execute, nowIso, queryAll, queryOne } from '../db.js';
import { storage } from '../storage.js';
import type { CollectionRow, CommentRow, GallerySetRow, PhotoRow, PhotoVariant, PortalRow } from '../types.js';
import { getCollectionWithCount, toPublicCollection, toPublicPhoto } from './collections.js';

export const galleryRouter = Router();

const PIN_MAX_FAILURES = 5;
const PIN_WINDOW_MS = 15 * 60 * 1000;

// Only these types are rendered inline; everything else is forced to download
const SAFE_INLINE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

function contentDisposition(type: 'inline' | 'attachment', filename: string): string {
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\;\r\n]/g, '') || 'download';
  let encoded: string;
  try {
    encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  } catch {
    // Lone surrogates make encodeURIComponent throw; fall back to the ASCII name
    encoded = encodeURIComponent(asciiFallback);
  }
  return `${type}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function parseId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function str(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function findCollection(slug: string): CollectionRow | undefined {
  return queryOne<CollectionRow>('SELECT * FROM collections WHERE slug = ?', slug);
}

// Draft galleries are invisible (404) to everyone but admins
function loadCollectionForRequest(req: Request, res: Response): CollectionRow | null {
  const collection = findCollection(String(req.params.slug));
  if (!collection || (collection.status === 'draft' && !isAdmin(req))) {
    res.status(404).json({ error: 'Gallery not found' });
    return null;
  }
  return collection;
}

function denyAccess(req: Request, res: Response, collection: CollectionRow): void {
  if (collection.access_mode === 'pin') {
    res.status(403).json({ error: 'Enter the gallery PIN to continue', locked: true });
  } else if (!req.user) {
    res.status(401).json({ error: 'Sign in to view this gallery', requiresLogin: true });
  } else {
    res.status(403).json({ error: 'This gallery is limited to immediate family' });
  }
}

// Loads the collection and enforces access; responds with an error and returns null on failure
function requireCollectionAccess(req: Request, res: Response): CollectionRow | null {
  const collection = loadCollectionForRequest(req, res);
  if (!collection) return null;
  if (!canAccessCollection(req, collection)) {
    denyAccess(req, res, collection);
    return null;
  }
  return collection;
}

function myFavoriteIds(req: Request, collectionId: number): number[] {
  if (req.user) {
    return queryAll<{ photo_id: number }>(
      'SELECT photo_id FROM favorites WHERE collection_id = ? AND user_id = ? ORDER BY id',
      collectionId,
      req.user.id
    ).map((r) => r.photo_id);
  }
  const token = getVisitorToken(req);
  if (!token) return [];
  return queryAll<{ photo_id: number }>(
    'SELECT photo_id FROM favorites WHERE collection_id = ? AND user_id IS NULL AND visitor_token = ? ORDER BY id',
    collectionId,
    token
  ).map((r) => r.photo_id);
}

function listComments(collectionId: number, includeHiddenPhotos: boolean, photoId?: number | null): CommentRow[] {
  return queryAll<CommentRow>(
    `SELECT c.id, c.collection_id, c.photo_id, c.user_id, c.author_name, c.body, c.created_at
     FROM comments c
     LEFT JOIN photos p ON p.id = c.photo_id
     WHERE c.collection_id = ?
       ${includeHiddenPhotos ? '' : 'AND (c.photo_id IS NULL OR p.is_hidden = 0)'}
       ${photoId ? 'AND c.photo_id = ?' : ''}
     ORDER BY c.created_at ASC, c.id ASC`,
    collectionId,
    ...(photoId ? [photoId] : [])
  );
}

function publicSummary(req: Request, collection: CollectionRow) {
  const row = getCollectionWithCount(collection.id)!;
  return toPublicCollection(row, { includePin: isAdmin(req) });
}

// ---------- Gallery view ----------

galleryRouter.get('/g/:slug', (req, res) => {
  const collection = loadCollectionForRequest(req, res);
  if (!collection) return;

  if (!canAccessCollection(req, collection)) {
    if (collection.access_mode === 'pin') {
      res.json({
        locked: true,
        collection: toPublicCollection(getCollectionWithCount(collection.id)!),
        sets: [],
        photos: [],
        myFavoriteIds: [],
        comments: [],
      });
      return;
    }
    denyAccess(req, res, collection);
    return;
  }

  const includeHidden = isAdmin(req) && (req.query.includeHidden === '1' || req.query.includeHidden === 'true');
  const sets = queryAll<GallerySetRow>(
    'SELECT * FROM gallery_sets WHERE collection_id = ? ORDER BY sort_order, id',
    collection.id
  );
  const favIds = myFavoriteIds(req, collection.id);
  const favSet = new Set(favIds);
  const photos = queryAll<PhotoRow & { favorite_count: number; set_name: string | null }>(
    `SELECT p.*, s.name AS set_name, (SELECT COUNT(*) FROM favorites f WHERE f.photo_id = p.id) AS favorite_count
     FROM photos p
     LEFT JOIN gallery_sets s ON s.id = p.set_id
     WHERE p.collection_id = ? ${includeHidden ? '' : 'AND p.is_hidden = 0'}
     ORDER BY COALESCE(s.sort_order, -1), p.sort_order, p.id`,
    collection.id
  ).map((row) => toPublicPhoto(row, favSet));
  const visiblePhotoIds = new Set(photos.map((p) => p.id));
  const setCounts = new Map<number, number>();
  for (const p of photos) if (p.set_id) setCounts.set(p.set_id, (setCounts.get(p.set_id) ?? 0) + 1);

  res.json({
    locked: false,
    collection: publicSummary(req, collection),
    sets: sets.map((s) => ({ ...s, photo_count: setCounts.get(s.id) ?? 0 })),
    photos,
    myFavoriteIds: favIds.filter((id) => visiblePhotoIds.has(id)),
    comments: listComments(collection.id, includeHidden),
  });
});

galleryRouter.post('/g/:slug/unlock', (req, res) => {
  const collection = loadCollectionForRequest(req, res);
  if (!collection) return;
  if (collection.access_mode !== 'pin' || !collection.access_pin) {
    res.status(400).json({ error: 'This gallery does not use a PIN' });
    return;
  }

  const limitKey = `${req.ip}:${collection.slug}`;
  const limit = checkRateLimit(limitKey, PIN_MAX_FAILURES, PIN_WINDOW_MS);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({ error: 'Too many PIN attempts. Please try again later.' });
    return;
  }

  const pin = str(req.body?.pin, 64);
  const expected = Buffer.from(collection.access_pin);
  const given = Buffer.from(pin);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    recordFailure(limitKey, PIN_WINDOW_MS);
    res.status(403).json({ error: 'Incorrect PIN' });
    return;
  }
  clearRateLimit(limitKey);

  const token = getOrCreateVisitorToken(req, res);
  const expires = new Date(Date.now() + PIN_UNLOCK_DAYS * 24 * 60 * 60 * 1000).toISOString();
  execute(
    `INSERT INTO pin_unlocks (visitor_token, collection_id, pin_version, expires_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (visitor_token, collection_id) DO UPDATE SET pin_version = excluded.pin_version, expires_at = excluded.expires_at`,
    token,
    collection.id,
    collection.access_pin || '',
    expires
  );
  res.json({ ok: true });
});

// ---------- Favorites ----------

galleryRouter.post('/g/:slug/favorites/toggle', (req, res) => {
  const collection = requireCollectionAccess(req, res);
  if (!collection) return;

  const photoId = parseId(req.body?.photoId);
  const photo = photoId
    ? queryOne<PhotoRow>('SELECT * FROM photos WHERE id = ? AND collection_id = ?', photoId, collection.id)
    : undefined;
  if (!photo || (photo.is_hidden && !isAdmin(req))) {
    res.status(404).json({ error: 'Photo not found' });
    return;
  }

  let favorited: boolean;
  if (req.user) {
    const existing = queryOne<{ id: number }>('SELECT id FROM favorites WHERE photo_id = ? AND user_id = ?', photo.id, req.user.id);
    if (existing) {
      execute('DELETE FROM favorites WHERE id = ?', existing.id);
      favorited = false;
    } else {
      execute(
        'INSERT INTO favorites (collection_id, photo_id, user_id, visitor_name, created_at) VALUES (?, ?, ?, ?, ?)',
        collection.id,
        photo.id,
        req.user.id,
        req.user.display_name,
        nowIso()
      );
      favorited = true;
    }
  } else {
    const token = getOrCreateVisitorToken(req, res);
    const visitorName = str(req.body?.visitorName, 80) || null;
    const existing = queryOne<{ id: number }>(
      'SELECT id FROM favorites WHERE photo_id = ? AND user_id IS NULL AND visitor_token = ?',
      photo.id,
      token
    );
    if (existing) {
      execute('DELETE FROM favorites WHERE id = ?', existing.id);
      favorited = false;
    } else {
      execute(
        'INSERT INTO favorites (collection_id, photo_id, visitor_token, visitor_name, created_at) VALUES (?, ?, ?, ?, ?)',
        collection.id,
        photo.id,
        token,
        visitorName,
        nowIso()
      );
      if (visitorName) {
        execute(
          'UPDATE favorites SET visitor_name = ? WHERE collection_id = ? AND user_id IS NULL AND visitor_token = ?',
          visitorName,
          collection.id,
          token
        );
      }
      favorited = true;
    }
  }

  const count = queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM favorites WHERE photo_id = ?', photo.id);
  res.json({ favorited, favoriteCount: Number(count?.n ?? 0), myFavoriteIds: myFavoriteIds(req, collection.id) });
});

// ---------- Comments ----------

galleryRouter.get('/g/:slug/comments', (req, res) => {
  const collection = requireCollectionAccess(req, res);
  if (!collection) return;
  const photoId = parseId(req.query.photoId);
  res.json({ comments: listComments(collection.id, isAdmin(req), photoId) });
});

galleryRouter.post('/g/:slug/comments', (req, res) => {
  const collection = requireCollectionAccess(req, res);
  if (!collection) return;

  const body = str(req.body?.body, 2000);
  if (!body) {
    res.status(400).json({ error: 'Comment cannot be empty' });
    return;
  }

  let photoId: number | null = null;
  if (req.body?.photoId !== undefined && req.body.photoId !== null && req.body.photoId !== '') {
    photoId = parseId(req.body.photoId);
    const photo = photoId
      ? queryOne<PhotoRow>('SELECT * FROM photos WHERE id = ? AND collection_id = ?', photoId, collection.id)
      : undefined;
    if (!photo || (photo.is_hidden && !isAdmin(req))) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
  }

  const authorName = req.user ? req.user.display_name : str(req.body?.authorName, 80);
  if (!authorName) {
    res.status(400).json({ error: 'Please add your name' });
    return;
  }

  const created = execute(
    'INSERT INTO comments (collection_id, photo_id, user_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    collection.id,
    photoId,
    req.user?.id ?? null,
    authorName,
    body,
    nowIso()
  );
  res.status(201).json({
    comment: queryOne<CommentRow>(
      'SELECT id, collection_id, photo_id, user_id, author_name, body, created_at FROM comments WHERE id = ?',
      created.lastInsertRowid
    ),
  });
});

galleryRouter.delete('/comments/:id', (req, res) => {
  const id = parseId(req.params.id);
  const comment = id ? queryOne<CommentRow>('SELECT * FROM comments WHERE id = ?', id) : undefined;
  if (!comment) {
    res.status(404).json({ error: 'Comment not found' });
    return;
  }
  if (!req.user) {
    res.status(401).json({ error: 'Sign in required' });
    return;
  }
  if (!isAdmin(req) && comment.user_id !== req.user.id) {
    res.status(403).json({ error: 'You can only delete your own comments' });
    return;
  }
  execute('DELETE FROM comments WHERE id = ?', comment.id);
  res.json({ ok: true });
});

// ---------- File delivery ----------

function pickVariant(photo: PhotoRow, variant: PhotoVariant): { relPath: string; contentType: string } {
  const webp = (p: string | null) => (p ? { relPath: p, contentType: 'image/webp' } : null);
  const original = { relPath: photo.original_path, contentType: photo.mime_type };
  if (photo.kind === 'video') {
    // Videos only have poster frames; web/large/original stream the video itself
    return variant === 'thumb' ? (webp(photo.thumb_path) ?? webp(photo.web_path) ?? original) : original;
  }
  switch (variant) {
    case 'thumb':
      return webp(photo.thumb_path) ?? webp(photo.web_path) ?? webp(photo.large_path) ?? original;
    case 'web':
      return webp(photo.web_path) ?? webp(photo.large_path) ?? original;
    case 'large':
      return webp(photo.large_path) ?? webp(photo.web_path) ?? original;
    default:
      return original;
  }
}

// Covers of public galleries (and of enabled portals pointing at one) may appear on landing pages
function isCoverGrant(req: Request, photo: PhotoRow): boolean {
  if (Number(photo.is_hidden) !== 0) return false;
  const owner = queryOne<CollectionRow>(
    "SELECT * FROM collections WHERE id = ? AND status = 'published' AND access_mode IN ('pin', 'link')",
    photo.collection_id
  );
  if (!owner) return false;
  if (owner.cover_photo_id === photo.id) return true;
  const portalSlug = str(req.query.portalSlug, 80);
  if (portalSlug) {
    const portal = queryOne<PortalRow>('SELECT * FROM personal_portals WHERE slug = ? AND portal_enabled = 1', portalSlug);
    if (portal && portal.cover_photo_id === photo.id) return true;
  }
  return false;
}

// Cover-only access never reaches the original file: photos get their webp renditions, videos their poster
function pickCoverVariant(photo: PhotoRow, variant: PhotoVariant): { relPath: string; contentType: string } | null {
  const order =
    photo.kind === 'video' || variant === 'thumb' ? [photo.thumb_path, photo.web_path] : [photo.web_path, photo.thumb_path];
  const relPath = order.find((p): p is string => !!p);
  return relPath ? { relPath, contentType: 'image/webp' } : null;
}

async function sendFile(
  req: Request,
  res: Response,
  photo: PhotoRow,
  relPath: string,
  contentType: string,
  wantsDownload: boolean
): Promise<void> {
  const stat = await storage.getFileStat(relPath);
  const totalSize = stat.size;

  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; sandbox");

  const ext = path.extname(relPath);
  const base = photo.original_filename.replace(/\.[^.]+$/, '') || `photo-${photo.id}`;
  const filename = relPath === photo.original_path ? photo.original_filename : `${base}${ext}`;
  if (wantsDownload || !SAFE_INLINE_MIMES.has(contentType)) {
    res.setHeader('Content-Disposition', contentDisposition('attachment', filename));
  } else {
    res.setHeader('Content-Disposition', contentDisposition('inline', filename));
  }

  const onStreamError = () => {
    if (!res.headersSent) res.status(500).end();
    else res.destroy();
  };

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    let start: number;
    let end: number;
    if (!match[1]) {
      // Suffix range: last N bytes
      start = Math.max(0, totalSize - Number(match[2]));
      end = totalSize - 1;
    } else {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
    }
    if (start >= totalSize || end < start) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    storage.getReadStream(relPath, { start, end }).on('error', onStreamError).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(totalSize));
  storage.getReadStream(relPath).on('error', onStreamError).pipe(res);
}

galleryRouter.get(
  '/photos/:id/file',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const photo = id ? queryOne<PhotoRow>('SELECT * FROM photos WHERE id = ?', id) : undefined;
    if (!photo) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    const collection = queryOne<CollectionRow>('SELECT * FROM collections WHERE id = ?', photo.collection_id)!;

    const rawVariant = typeof req.query.variant === 'string' ? req.query.variant : 'web';
    const variant: PhotoVariant = (['thumb', 'web', 'large', 'original'] as const).includes(rawVariant as PhotoVariant)
      ? (rawVariant as PhotoVariant)
      : 'web';
    const wantsDownload = req.query.download === '1' || req.query.download === 'true';
    const admin = isAdmin(req);

    const hasAccess = canAccessCollection(req, collection) && (!photo.is_hidden || admin);
    // Cover images may appear on public landing pages, but only as web renditions
    const coverOnly = !hasAccess && variant !== 'original' && !wantsDownload && isCoverGrant(req, photo);
    if (!hasAccess && !coverOnly) {
      if (collection.status === 'draft') {
        res.status(404).json({ error: 'Photo not found' });
      } else if (photo.is_hidden && canAccessCollection(req, collection)) {
        res.status(403).json({ error: 'This photo is not available' });
      } else {
        denyAccess(req, res, collection);
      }
      return;
    }

    if (!admin) {
      const originalPhoto = variant === 'original' && photo.kind === 'photo';
      if (wantsDownload && collection.download_mode === 'off') {
        res.status(403).json({ error: 'Downloads are turned off for this gallery' });
        return;
      }
      if (originalPhoto && collection.download_mode !== 'full') {
        res.status(403).json({ error: 'Original files are not available for this gallery' });
        return;
      }
    }

    if (coverOnly) {
      const cover = pickCoverVariant(photo, variant);
      if (!cover || !(await storage.exists(cover.relPath))) {
        res.status(404).json({ error: 'Photo not found' });
        return;
      }
      await sendFile(req, res, photo, cover.relPath, cover.contentType, false);
      return;
    }

    let { relPath, contentType } = pickVariant(photo, variant);
    if (!(await storage.exists(relPath))) {
      if (relPath === photo.original_path || !(await storage.exists(photo.original_path))) {
        res.status(404).json({ error: 'File missing on disk' });
        return;
      }
      if (!admin && photo.kind === 'photo' && collection.download_mode !== 'full') {
        res.status(404).json({ error: 'File missing on disk' });
        return;
      }
      relPath = photo.original_path;
      contentType = photo.mime_type;
    }

    await sendFile(req, res, photo, relPath, contentType, wantsDownload);
  })
);

// ---------- ZIP download ----------

function safeName(name: string, fallback: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

galleryRouter.get(
  '/g/:slug/download.zip',
  asyncHandler(async (req, res) => {
    const collection = requireCollectionAccess(req, res);
    if (!collection) return;
    const admin = isAdmin(req);

    if (!admin && collection.download_mode === 'off') {
      res.status(403).json({ error: 'Downloads are turned off for this gallery' });
      return;
    }
    const sizeParam = typeof req.query.size === 'string' ? req.query.size : '';
    const size: 'original' | 'web' =
      sizeParam === 'web' || sizeParam === 'original'
        ? sizeParam
        : collection.download_mode === 'full' || admin
          ? 'original'
          : 'web';
    if (!admin && size === 'original' && collection.download_mode === 'web') {
      res.status(403).json({ error: 'Only web-size downloads are available for this gallery' });
      return;
    }

    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
    const conditions = ['p.collection_id = ?'];
    const params: unknown[] = [collection.id];
    if (!admin) conditions.push('p.is_hidden = 0');

    if (scope === 'set') {
      const setId = parseId(req.query.setId);
      if (!setId || !queryOne('SELECT id FROM gallery_sets WHERE id = ? AND collection_id = ?', setId, collection.id)) {
        res.status(400).json({ error: 'A valid setId is required' });
        return;
      }
      conditions.push('p.set_id = ?');
      params.push(setId);
    } else if (scope === 'favorites') {
      const favIds = myFavoriteIds(req, collection.id);
      if (favIds.length === 0) {
        res.status(400).json({ error: 'You have no favorites in this gallery yet' });
        return;
      }
      conditions.push(`p.id IN (${favIds.map(() => '?').join(', ')})`);
      params.push(...favIds);
    } else if (scope !== 'all') {
      res.status(400).json({ error: 'scope must be all, set, or favorites' });
      return;
    }

    const photos = queryAll<PhotoRow & { set_name: string | null }>(
      `SELECT p.*, s.name AS set_name
       FROM photos p
       LEFT JOIN gallery_sets s ON s.id = p.set_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY COALESCE(s.sort_order, -1), p.sort_order, p.id`,
      ...params
    );
    if (photos.length === 0) {
      res.status(404).json({ error: 'No photos to download' });
      return;
    }

    const entries: { relPath: string; name: string }[] = [];
    const usedNames = new Set<string>();
    const hasSets = photos.some((p) => p.set_name);
    for (const photo of photos) {
      let relPath = photo.original_path;
      let fileName = photo.original_filename;
      if (size === 'web' && photo.kind === 'photo') {
        const rendition = photo.large_path ?? photo.web_path;
        if (!rendition) continue;
        relPath = rendition;
        fileName = `${photo.original_filename.replace(/\.[^.]+$/, '') || `photo-${photo.id}`}.webp`;
      }
      if (!(await storage.exists(relPath))) continue;

      const folder = hasSets ? `${safeName(photo.set_name ?? '', 'Gallery')}/` : '';
      const ext = path.extname(fileName);
      const stem = safeName(fileName.slice(0, fileName.length - ext.length), `photo-${photo.id}`);
      let candidate = `${folder}${stem}${ext}`;
      for (let n = 2; usedNames.has(candidate.toLowerCase()); n++) {
        candidate = `${folder}${stem} (${n})${ext}`;
      }
      usedNames.add(candidate.toLowerCase());
      entries.push({ relPath, name: candidate });
    }
    if (entries.length === 0) {
      res.status(404).json({ error: 'No photos to download' });
      return;
    }

    const zipName = `${safeName(collection.title, 'gallery')}${scope === 'favorites' ? ' - Favorites' : ''}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', contentDisposition('attachment', zipName));
    res.setHeader('Cache-Control', 'private, no-store');

    // Photos are already compressed; store them to keep streaming fast
    const archive = new ZipArchive({ store: true });
    archive.on('warning', (err) => console.warn('[zip] warning', err));
    archive.on('error', (err) => {
      console.error('[zip] error', err);
      if (!res.headersSent) res.status(500).end();
      else res.destroy(err);
    });
    res.on('close', () => {
      if (!res.writableFinished) archive.abort();
    });
    archive.pipe(res);
    for (const entry of entries) {
      archive.file(storage.resolvePath(entry.relPath), { name: entry.name });
    }
    try {
      await archive.finalize();
    } catch (err) {
      // Client disconnects abort the archive; the response is already streaming
      if (!res.writableEnded) res.destroy(err instanceof Error ? err : undefined);
    }
  })
);
