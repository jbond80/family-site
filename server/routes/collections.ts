import { Router, type Request } from 'express';
import multer from 'multer';
import { asyncHandler, requireAdmin, visibleAccessModes } from '../auth.js';
import { execute, nowIso, queryAll, queryOne, TMP_UPLOAD_DIR } from '../db.js';
import {
  cleanupUploadedFiles,
  deletePhotoFiles,
  MediaValidationError,
  processUploadedFile,
  type ProcessedMedia,
} from '../mediaProcessor.js';
import type {
  AccessMode,
  CollectionRow,
  CollectionStatus,
  DownloadMode,
  GallerySetRow,
  PhotoRow,
  PublicCollection,
  PublicPhoto,
  SiteSettings,
} from '../types.js';

export const collectionsRouter = Router();

const upload = multer({
  dest: TMP_UPLOAD_DIR,
  limits: {
    fileSize: 500 * 1024 * 1024, // 500 MB per file for videos
    files: 100,
  },
});

const ACCESS_MODES: AccessMode[] = ['immediate', 'family', 'pin', 'link'];
const DOWNLOAD_MODES: DownloadMode[] = ['full', 'web', 'off'];
const STATUSES: CollectionStatus[] = ['draft', 'published'];
const PIN_RE = /^[A-Za-z0-9]{4,12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- Shared helpers (also used by gallery + settings routes) ----------

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'gallery'
  );
}

function uniqueCollectionSlug(base: string, excludeId?: number): string {
  let slug = base;
  for (let i = 2; queryOne('SELECT id FROM collections WHERE slug = ? AND id IS NOT ?', slug, excludeId ?? null); i++) {
    slug = `${base}-${i}`;
  }
  return slug;
}

export function toPublicCollection(
  row: CollectionRow & { photo_count?: number },
  options: { includePin?: boolean } = {}
): PublicCollection {
  const { access_pin, created_by: _createdBy, photo_count, ...rest } = row;
  const out: PublicCollection = {
    ...rest,
    has_pin: row.access_mode === 'pin',
    photo_count: Number(photo_count ?? 0),
  };
  if (options.includePin) out.access_pin = access_pin;
  return out;
}

export function toPublicPhoto(row: PhotoRow & { favorite_count?: number }, myFavoriteIds?: Set<number>): PublicPhoto {
  const {
    original_path: _o,
    thumb_path: _t,
    web_path: _w,
    large_path: _l,
    uploaded_by: _u,
    favorite_count,
    ...rest
  } = row;
  return {
    ...rest,
    favorite_count: Number(favorite_count ?? 0),
    favorited_by_me: myFavoriteIds?.has(row.id) ?? false,
  };
}

export const VISIBLE_COUNT_SQL = '(SELECT COUNT(*) FROM photos p WHERE p.collection_id = c.id AND p.is_hidden = 0)';

export function getCollectionWithCount(id: number): (CollectionRow & { photo_count: number }) | undefined {
  return queryOne(`SELECT c.*, ${VISIBLE_COUNT_SQL} AS photo_count FROM collections c WHERE c.id = ?`, id);
}

function parseId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function str(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function truthy(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function clampFocal(value: unknown): number | null {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, n));
}

interface CollectionInput {
  updates: Record<string, unknown>;
  error?: string;
}

// Validates collection fields present in the body; returns column -> value pairs
function parseCollectionInput(body: Record<string, unknown>, existing?: CollectionRow): CollectionInput {
  const updates: Record<string, unknown> = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

  if (has('title')) {
    const title = str(body.title, 160);
    if (!title) return { updates, error: 'Title is required' };
    updates.title = title;
  }
  if (has('subtitle')) updates.subtitle = str(body.subtitle, 300);
  if (has('location')) updates.location = str(body.location, 160);
  if (has('event_date') || has('eventDate')) {
    const raw = has('event_date') ? body.event_date : body.eventDate;
    const date = str(raw, 10);
    if (date && !DATE_RE.test(date)) return { updates, error: 'Event date must be YYYY-MM-DD' };
    updates.event_date = date || null;
  }
  if (has('status')) {
    if (!STATUSES.includes(body.status as CollectionStatus)) return { updates, error: 'Invalid status' };
    updates.status = body.status;
  }
  if (has('access_mode') || has('accessMode')) {
    const mode = has('access_mode') ? body.access_mode : body.accessMode;
    if (!ACCESS_MODES.includes(mode as AccessMode)) return { updates, error: 'Invalid access mode' };
    updates.access_mode = mode;
  }
  if (has('access_pin') || has('accessPin')) {
    const pin = str(has('access_pin') ? body.access_pin : body.accessPin, 12);
    if (pin && !PIN_RE.test(pin)) return { updates, error: 'PIN must be 4–12 letters or numbers' };
    updates.access_pin = pin || null;
  }
  if (has('download_mode') || has('downloadMode')) {
    const mode = has('download_mode') ? body.download_mode : body.downloadMode;
    if (!DOWNLOAD_MODES.includes(mode as DownloadMode)) return { updates, error: 'Invalid download mode' };
    updates.download_mode = mode;
  }
  for (const [snake, camel] of [
    ['cover_focal_x', 'coverFocalX'],
    ['cover_focal_y', 'coverFocalY'],
  ] as const) {
    if (has(snake) || has(camel)) {
      const v = clampFocal(has(snake) ? body[snake] : body[camel]);
      if (v === null) return { updates, error: 'Focal point must be a number between 0 and 100' };
      updates[snake] = v;
    }
  }
  if (has('portal_slug') || has('portalSlug')) {
    const slug = str(has('portal_slug') ? body.portal_slug : body.portalSlug, 80);
    if (slug && !queryOne('SELECT id FROM personal_portals WHERE slug = ?', slug)) {
      return { updates, error: 'Personal portal not found' };
    }
    updates.portal_slug = slug || null;
  }
  if (has('cover_photo_id') || has('coverPhotoId')) {
    const raw = has('cover_photo_id') ? body.cover_photo_id : body.coverPhotoId;
    if (raw === null || raw === '') {
      updates.cover_photo_id = null;
    } else {
      const id = parseId(raw);
      const cover = existing && id
        ? queryOne<{ is_hidden: number }>('SELECT is_hidden FROM photos WHERE id = ? AND collection_id = ?', id, existing.id)
        : undefined;
      if (!cover) return { updates, error: 'Cover photo must belong to this collection' };
      if (Number(cover.is_hidden)) return { updates, error: 'Hidden photos cannot be used as the cover' };
      updates.cover_photo_id = id;
    }
  }
  if (has('slug')) {
    const slug = slugify(str(body.slug, 80));
    updates.slug = slug;
  }

  const finalMode = (updates.access_mode ?? existing?.access_mode) as AccessMode | undefined;
  const finalPin = has('access_pin') || has('accessPin') ? updates.access_pin : existing?.access_pin;
  if (finalMode === 'pin' && !finalPin) return { updates, error: 'A PIN is required for PIN-protected galleries' };

  return { updates };
}

function studioCollections(where = '', ...params: unknown[]) {
  return queryAll<CollectionRow & { photo_count: number; hidden_count: number; set_count: number; favorite_count: number }>(
    `SELECT c.*,
       ${VISIBLE_COUNT_SQL} AS photo_count,
       (SELECT COUNT(*) FROM photos p WHERE p.collection_id = c.id AND p.is_hidden = 1) AS hidden_count,
       (SELECT COUNT(*) FROM gallery_sets s WHERE s.collection_id = c.id) AS set_count,
       (SELECT COUNT(*) FROM favorites f WHERE f.collection_id = c.id) AS favorite_count
     FROM collections c
     ${where}
     ORDER BY COALESCE(c.event_date, c.created_at) DESC, c.id DESC`,
    ...params
  ).map((row) => ({
    ...toPublicCollection(row, { includePin: true }),
    created_by: row.created_by,
    hidden_count: Number(row.hidden_count),
    set_count: Number(row.set_count),
    favorite_count: Number(row.favorite_count),
  }));
}

// ---------- Collections ----------

collectionsRouter.get('/collections', (req, res) => {
  const modes = visibleAccessModes(req.user);
  const rows = queryAll<CollectionRow & { photo_count: number }>(
    `SELECT c.*, ${VISIBLE_COUNT_SQL} AS photo_count
     FROM collections c
     WHERE c.status = 'published' AND c.access_mode IN (${modes.map(() => '?').join(', ')})
     ORDER BY COALESCE(c.event_date, c.created_at) DESC, c.id DESC`,
    ...modes
  );
  const siteSettings = queryOne<SiteSettings>('SELECT * FROM site_settings WHERE id = 1') ?? null;
  res.json({ collections: rows.map((row) => toPublicCollection(row)), siteSettings });
});

collectionsRouter.get('/studio/collections', requireAdmin, (_req, res) => {
  res.json({ collections: studioCollections() });
});

collectionsRouter.post('/collections', requireAdmin, (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (!str(body.title)) {
    res.status(400).json({ error: 'Title is required' });
    return;
  }
  const { updates, error } = parseCollectionInput(body);
  if (error) {
    res.status(400).json({ error });
    return;
  }
  const slug = uniqueCollectionSlug((updates.slug as string | undefined) || slugify(updates.title as string));
  const now = nowIso();
  const created = execute(
    `INSERT INTO collections
       (slug, title, subtitle, event_date, location, status, access_mode, access_pin, download_mode,
        cover_focal_x, cover_focal_y, portal_slug, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    slug,
    updates.title,
    updates.subtitle ?? '',
    updates.event_date ?? null,
    updates.location ?? '',
    updates.status ?? 'draft',
    updates.access_mode ?? 'family',
    updates.access_pin ?? null,
    updates.download_mode ?? 'full',
    updates.cover_focal_x ?? 50,
    updates.cover_focal_y ?? 50,
    updates.portal_slug ?? null,
    req.user!.id,
    now,
    now
  );
  res.status(201).json({ collection: studioCollections('WHERE c.id = ?', created.lastInsertRowid)[0] });
});

collectionsRouter.patch('/collections/:id', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const existing = id ? queryOne<CollectionRow>('SELECT * FROM collections WHERE id = ?', id) : undefined;
  if (!existing) {
    res.status(404).json({ error: 'Collection not found' });
    return;
  }
  const { updates, error } = parseCollectionInput((req.body ?? {}) as Record<string, unknown>, existing);
  if (error) {
    res.status(400).json({ error });
    return;
  }
  if (typeof updates.slug === 'string') updates.slug = uniqueCollectionSlug(updates.slug, existing.id);

  const columns = Object.keys(updates);
  if (columns.length > 0) {
    execute(
      `UPDATE collections SET ${columns.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      ...columns.map((c) => updates[c]),
      nowIso(),
      existing.id
    );
  }
  res.json({ collection: studioCollections('WHERE c.id = ?', existing.id)[0] });
});

collectionsRouter.delete(
  '/collections/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    if (!id || !queryOne('SELECT id FROM collections WHERE id = ?', id)) {
      res.status(404).json({ error: 'Collection not found' });
      return;
    }
    const photos = queryAll<PhotoRow>('SELECT * FROM photos WHERE collection_id = ?', id);
    execute('DELETE FROM collections WHERE id = ?', id);
    await Promise.all(photos.map((p) => deletePhotoFiles(p)));
    res.json({ ok: true });
  })
);

// ---------- Gallery sets ----------

collectionsRouter.post('/collections/:id/sets', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  if (!id || !queryOne('SELECT id FROM collections WHERE id = ?', id)) {
    res.status(404).json({ error: 'Collection not found' });
    return;
  }
  const name = str(req.body?.name, 120);
  if (!name) {
    res.status(400).json({ error: 'Set name is required' });
    return;
  }
  const set = createSet(id, name);
  res.status(201).json({ set });
});

function createSet(collectionId: number, name: string): GallerySetRow {
  const max = queryOne<{ m: number | null }>('SELECT MAX(sort_order) AS m FROM gallery_sets WHERE collection_id = ?', collectionId);
  const created = execute(
    'INSERT INTO gallery_sets (collection_id, name, sort_order, created_at) VALUES (?, ?, ?, ?)',
    collectionId,
    name,
    (max?.m ?? -1) + 1,
    nowIso()
  );
  return queryOne<GallerySetRow>('SELECT * FROM gallery_sets WHERE id = ?', created.lastInsertRowid)!;
}

collectionsRouter.patch('/sets/:id', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const set = id ? queryOne<GallerySetRow>('SELECT * FROM gallery_sets WHERE id = ?', id) : undefined;
  if (!set) {
    res.status(404).json({ error: 'Set not found' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = body.name === undefined ? set.name : str(body.name, 120);
  if (!name) {
    res.status(400).json({ error: 'Set name is required' });
    return;
  }
  const rawOrder = body.sort_order ?? body.sortOrder;
  const sortOrder = rawOrder === undefined ? set.sort_order : Number(rawOrder);
  if (!Number.isInteger(sortOrder)) {
    res.status(400).json({ error: 'Sort order must be an integer' });
    return;
  }
  execute('UPDATE gallery_sets SET name = ?, sort_order = ? WHERE id = ?', name, sortOrder, set.id);
  touchCollection(set.collection_id);
  res.json({ set: queryOne<GallerySetRow>('SELECT * FROM gallery_sets WHERE id = ?', set.id) });
});

collectionsRouter.delete('/sets/:id', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const set = id ? queryOne<GallerySetRow>('SELECT * FROM gallery_sets WHERE id = ?', id) : undefined;
  if (!set) {
    res.status(404).json({ error: 'Set not found' });
    return;
  }
  // Photos in the set stay in the collection (set_id -> NULL)
  execute('DELETE FROM gallery_sets WHERE id = ?', set.id);
  touchCollection(set.collection_id);
  res.json({ ok: true });
});

function touchCollection(id: number): void {
  execute('UPDATE collections SET updated_at = ? WHERE id = ?', nowIso(), id);
}

// ---------- Upload ----------

function parseSetNames(raw: unknown): (string | null)[] | null {
  if (raw === undefined || raw === null || raw === '') return null;
  let parsed: unknown;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new MediaValidationError('setNames must be a JSON array of strings');
  }
  if (!Array.isArray(parsed)) throw new MediaValidationError('setNames must be a JSON array of strings');
  return parsed.map((v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null));
}

function applyProcessed(photoId: number, media: ProcessedMedia): void {
  execute(
    `UPDATE photos SET
       kind = ?, mime_type = ?, original_path = ?, thumb_path = ?, web_path = ?, large_path = ?,
       width = ?, height = ?, size_bytes = ?, taken_at = ?, camera_make = ?, camera_model = ?,
       lens_model = ?, focal_length = ?, aperture = ?, shutter_speed = ?, iso = ?
     WHERE id = ?`,
    media.kind,
    media.mimeType,
    media.originalPath,
    media.thumbPath,
    media.webPath,
    media.largePath,
    media.width,
    media.height,
    media.sizeBytes,
    media.takenAt,
    media.cameraMake,
    media.cameraModel,
    media.lensModel,
    media.focalLength,
    media.aperture,
    media.shutterSpeed,
    media.iso,
    photoId
  );
}

export function insertProcessedPhoto(
  collectionId: number,
  setId: number | null,
  media: ProcessedMedia,
  uploadedBy: number | null,
  extra: { title?: string; caption?: string; isHidden?: boolean } = {}
): number {
  const max = queryOne<{ m: number | null }>('SELECT MAX(sort_order) AS m FROM photos WHERE collection_id = ?', collectionId);
  const created = execute(
    `INSERT INTO photos
       (collection_id, set_id, kind, original_filename, mime_type, original_path, thumb_path, web_path, large_path,
        width, height, size_bytes, taken_at, camera_make, camera_model, lens_model, focal_length, aperture,
        shutter_speed, iso, title, caption, is_hidden, sort_order, uploaded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    collectionId,
    setId,
    media.kind,
    media.originalFilename,
    media.mimeType,
    media.originalPath,
    media.thumbPath,
    media.webPath,
    media.largePath,
    media.width,
    media.height,
    media.sizeBytes,
    media.takenAt,
    media.cameraMake,
    media.cameraModel,
    media.lensModel,
    media.focalLength,
    media.aperture,
    media.shutterSpeed,
    media.iso,
    extra.title ?? media.title ?? '',
    extra.caption ?? media.caption ?? '',
    extra.isHidden ?? false,
    (max?.m ?? -1) + 1,
    uploadedBy,
    nowIso()
  );
  return created.lastInsertRowid;
}

collectionsRouter.post(
  '/collections/:id/upload',
  requireAdmin,
  upload.array('files', 100),
  asyncHandler(async (req: Request, res) => {
    try {
      const collectionId = parseId(req.params.id);
      const collection = collectionId
        ? queryOne<CollectionRow>('SELECT * FROM collections WHERE id = ?', collectionId)
        : undefined;
      if (!collection) {
        res.status(404).json({ error: 'Collection not found' });
        return;
      }

      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'At least one photo or video file is required' });
        return;
      }

      let defaultSetId: number | null = null;
      if (req.body?.setId !== undefined && req.body.setId !== '' && req.body.setId !== 'null') {
        defaultSetId = parseId(req.body.setId);
        if (!defaultSetId || !queryOne('SELECT id FROM gallery_sets WHERE id = ? AND collection_id = ?', defaultSetId, collection.id)) {
          res.status(400).json({ error: 'Set does not belong to this collection' });
          return;
        }
      }

      let setNames: (string | null)[] | null;
      try {
        setNames = parseSetNames(req.body?.setNames);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid setNames' });
        return;
      }
      const replaceDuplicates = truthy(req.body?.replaceDuplicates);

      // Resolve set names to ids, reusing existing sets in this collection (case-insensitive)
      const setCache = new Map<string, number>();
      const resolveSet = (name: string): number => {
        const key = name.toLowerCase();
        const cached = setCache.get(key);
        if (cached) return cached;
        const existing = queryOne<{ id: number }>(
          'SELECT id FROM gallery_sets WHERE collection_id = ? AND lower(name) = ? ORDER BY id LIMIT 1',
          collection.id,
          key
        );
        const id = existing?.id ?? createSet(collection.id, name).id;
        setCache.set(key, id);
        return id;
      };

      const touchedIds: number[] = [];
      const failed: { filename: string; error: string }[] = [];
      let replaced = 0;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        let media: ProcessedMedia;
        try {
          media = await processUploadedFile(file);
        } catch (err) {
          if (!(err instanceof MediaValidationError)) console.error('[upload] processing failed', err);
          failed.push({
            filename: file.originalname,
            error: err instanceof MediaValidationError ? err.message : 'Could not process this file',
          });
          continue;
        }

        const setName = setNames?.[i];
        const setId = setName ? resolveSet(setName) : defaultSetId;

        const duplicate = replaceDuplicates
          ? queryOne<PhotoRow>(
              'SELECT * FROM photos WHERE collection_id = ? AND set_id IS ? AND original_filename = ? ORDER BY id LIMIT 1',
              collection.id,
              setId,
              media.originalFilename
            )
          : undefined;

        if (duplicate) {
          // Swap files in place so the photo id, favorites, and comments survive
          applyProcessed(duplicate.id, media);
          await deletePhotoFiles(duplicate);
          touchedIds.push(duplicate.id);
          replaced++;
        } else {
          touchedIds.push(insertProcessedPhoto(collection.id, setId, media, req.user!.id));
        }
      }

      if (touchedIds.length === 0 && failed.length > 0) {
        res.status(400).json({ error: 'No files could be uploaded', items: [], replaced: 0, failed });
        return;
      }

      if (!collection.cover_photo_id && touchedIds.length > 0) {
        execute('UPDATE collections SET cover_photo_id = ? WHERE id = ?', nextCoverPhotoId(collection.id), collection.id);
      }
      touchCollection(collection.id);

      const items = touchedIds.map((id) => toPublicPhoto(getPhotoWithMeta(id)!));
      res.status(201).json({ items, replaced, failed });
    } finally {
      await cleanupUploadedFiles(req);
    }
  })
);

// ---------- Photos ----------

// Best automatic cover: first visible still photo, falling back to a visible video's poster
function nextCoverPhotoId(collectionId: number): number | null {
  return (
    queryOne<{ id: number }>(
      "SELECT id FROM photos WHERE collection_id = ? AND is_hidden = 0 ORDER BY kind = 'photo' DESC, sort_order, id LIMIT 1",
      collectionId
    )?.id ?? null
  );
}

// Matches the photo shape returned by GET /api/g/:slug (set name + favorite count)
function getPhotoWithMeta(id: number) {
  return queryOne<PhotoRow & { favorite_count: number; set_name: string | null }>(
    `SELECT p.*, s.name AS set_name, (SELECT COUNT(*) FROM favorites f WHERE f.photo_id = p.id) AS favorite_count
     FROM photos p
     LEFT JOIN gallery_sets s ON s.id = p.set_id
     WHERE p.id = ?`,
    id
  );
}

collectionsRouter.patch('/photos/:id', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  const photo = id ? queryOne<PhotoRow>('SELECT * FROM photos WHERE id = ?', id) : undefined;
  if (!photo) {
    res.status(404).json({ error: 'Photo not found' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  const updates: Record<string, unknown> = {};

  if (has('title')) updates.title = str(body.title, 200);
  if (has('caption')) updates.caption = str(body.caption, 2000);
  if (has('is_hidden') || has('isHidden')) updates.is_hidden = truthy(has('is_hidden') ? body.is_hidden : body.isHidden);
  if (has('sort_order') || has('sortOrder')) {
    const n = Number(has('sort_order') ? body.sort_order : body.sortOrder);
    if (!Number.isInteger(n)) {
      res.status(400).json({ error: 'Sort order must be an integer' });
      return;
    }
    updates.sort_order = n;
  }
  if (has('set_id') || has('setId')) {
    const raw = has('set_id') ? body.set_id : body.setId;
    if (raw === null || raw === '') {
      updates.set_id = null;
    } else {
      const setId = parseId(raw);
      if (!setId || !queryOne('SELECT id FROM gallery_sets WHERE id = ? AND collection_id = ?', setId, photo.collection_id)) {
        res.status(400).json({ error: 'Set does not belong to this collection' });
        return;
      }
      updates.set_id = setId;
    }
  }

  const makeCover = truthy(body.makeCover);
  const willBeHidden = 'is_hidden' in updates ? !!updates.is_hidden : !!Number(photo.is_hidden);
  if (makeCover && willBeHidden) {
    res.status(400).json({ error: 'Hidden photos cannot be used as the cover' });
    return;
  }

  const columns = Object.keys(updates);
  if (columns.length > 0) {
    execute(
      `UPDATE photos SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
      ...columns.map((c) => updates[c]),
      photo.id
    );
  }
  if (makeCover) {
    execute('UPDATE collections SET cover_photo_id = ? WHERE id = ?', photo.id, photo.collection_id);
  } else if (willBeHidden) {
    // Hiding the current cover hands the cover to the next visible photo (or clears it)
    const collection = queryOne<CollectionRow>('SELECT * FROM collections WHERE id = ?', photo.collection_id);
    if (collection?.cover_photo_id === photo.id) {
      execute('UPDATE collections SET cover_photo_id = ? WHERE id = ?', nextCoverPhotoId(photo.collection_id), photo.collection_id);
    }
  }
  touchCollection(photo.collection_id);

  res.json({ photo: toPublicPhoto(getPhotoWithMeta(photo.id)!) });
});

collectionsRouter.delete(
  '/photos/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const photo = id ? queryOne<PhotoRow>('SELECT * FROM photos WHERE id = ?', id) : undefined;
    if (!photo) {
      res.status(404).json({ error: 'Photo not found' });
      return;
    }
    const collection = queryOne<CollectionRow>('SELECT * FROM collections WHERE id = ?', photo.collection_id);
    execute('DELETE FROM photos WHERE id = ?', photo.id);
    if (collection?.cover_photo_id === photo.id) {
      execute('UPDATE collections SET cover_photo_id = ? WHERE id = ?', nextCoverPhotoId(photo.collection_id), photo.collection_id);
    }
    touchCollection(photo.collection_id);
    await deletePhotoFiles(photo);
    res.json({ ok: true });
  })
);

collectionsRouter.get('/studio/collections/:id/favorites', requireAdmin, (req, res) => {
  const id = parseId(req.params.id);
  if (!id || !queryOne('SELECT id FROM collections WHERE id = ?', id)) {
    res.status(404).json({ error: 'Collection not found' });
    return;
  }
  const rows = queryAll<{
    id: number;
    photo_id: number;
    user_id: number | null;
    visitor_token: string | null;
    visitor_name: string | null;
    created_at: string;
    user_name: string | null;
    original_filename: string;
    set_id: number | null;
    set_name: string | null;
  }>(
    `SELECT f.id, f.photo_id, f.user_id, f.visitor_token, f.visitor_name, f.created_at,
            u.display_name AS user_name, p.original_filename, p.set_id, s.name AS set_name
     FROM favorites f
     JOIN photos p ON p.id = f.photo_id
     LEFT JOIN users u ON u.id = f.user_id
     LEFT JOIN gallery_sets s ON s.id = p.set_id
     WHERE f.collection_id = ?
     ORDER BY f.created_at DESC`,
    id
  );

  const favorites = rows.map(({ visitor_token, ...row }) => ({
    ...row,
    person_key: row.user_id ? `user:${row.user_id}` : `visitor:${(visitor_token ?? '').slice(0, 10)}`,
    person_name: row.user_name || row.visitor_name || 'Guest',
  }));

  const people = new Map<string, { key: string; name: string; user_id: number | null; photo_ids: number[]; filenames: string[] }>();
  for (const fav of favorites) {
    let person = people.get(fav.person_key);
    if (!person) {
      person = { key: fav.person_key, name: fav.person_name, user_id: fav.user_id, photo_ids: [], filenames: [] };
      people.set(fav.person_key, person);
    }
    person.photo_ids.push(fav.photo_id);
    person.filenames.push(fav.original_filename);
  }

  const photoCounts: Record<number, number> = {};
  for (const fav of favorites) photoCounts[fav.photo_id] = (photoCounts[fav.photo_id] ?? 0) + 1;
  const summaryByVisitor = [...people.values()].map((p) => ({ name: p.name, photo_ids: p.photo_ids, count: p.photo_ids.length }));

  res.json({ favorites, people: [...people.values()], summaryByVisitor, photoCounts });
});
