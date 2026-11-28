import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export const DATA_DIR = path.resolve(process.cwd(), process.env.DATA_DIR || 'data');
export const DB_PATH = path.resolve(DATA_DIR, 'bond-photos.db');
export const MEDIA_DIR = path.resolve(DATA_DIR, 'media');
export const TMP_UPLOAD_DIR = path.resolve(DATA_DIR, 'tmp');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(MEDIA_DIR, { recursive: true });
fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

// node:sqlite rejects undefined and boolean bindings
export function sqlVal(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'bigint') {
    return value;
  }
  if (value instanceof Uint8Array) return value;
  return String(value);
}

export function sqlParams(...values: unknown[]): SQLInputValue[] {
  return values.map(sqlVal);
}

export function queryAll<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
  const stmt = db.prepare(sql);
  return stmt.all(...sqlParams(...params)) as unknown as T[];
}

export function queryOne<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined {
  const stmt = db.prepare(sql);
  return stmt.get(...sqlParams(...params)) as unknown as T | undefined;
}

export function execute(sql: string, ...params: unknown[]): { lastInsertRowid: number; changes: number } {
  const stmt = db.prepare(sql);
  const res = stmt.run(...sqlParams(...params));
  return {
    lastInsertRowid: Number(res.lastInsertRowid),
    changes: Number(res.changes),
  };
}

export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS site_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      family_name TEXT NOT NULL,
      primary_domain TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      photographer_name TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      circle TEXT NOT NULL DEFAULT 'extended' CHECK (circle IN ('immediate', 'extended')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      circle TEXT NOT NULL DEFAULT 'extended' CHECK (circle IN ('immediate', 'extended')),
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      used_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS personal_portals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      custom_domain TEXT,
      domain_mode TEXT NOT NULL DEFAULT 'portal' CHECK (domain_mode IN ('portal', 'redirect')),
      portal_enabled INTEGER NOT NULL DEFAULT 1,
      tagline TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      cover_photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_portals_custom_domain
      ON personal_portals(lower(custom_domain))
      WHERE custom_domain IS NOT NULL AND custom_domain != '';

    CREATE TABLE IF NOT EXISTS collections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      event_date TEXT,
      location TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
      access_mode TEXT NOT NULL DEFAULT 'family' CHECK (access_mode IN ('immediate', 'family', 'pin', 'link')),
      access_pin TEXT,
      download_mode TEXT NOT NULL DEFAULT 'full' CHECK (download_mode IN ('full', 'web', 'off')),
      cover_photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
      cover_focal_x REAL NOT NULL DEFAULT 50,
      cover_focal_y REAL NOT NULL DEFAULT 50,
      portal_slug TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gallery_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      set_id INTEGER REFERENCES gallery_sets(id) ON DELETE SET NULL,
      kind TEXT NOT NULL CHECK (kind IN ('photo', 'video')),
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      original_path TEXT NOT NULL,
      thumb_path TEXT,
      web_path TEXT,
      large_path TEXT,
      width INTEGER,
      height INTEGER,
      size_bytes INTEGER NOT NULL,
      taken_at TEXT,
      camera_make TEXT,
      camera_model TEXT,
      lens_model TEXT,
      focal_length TEXT,
      aperture TEXT,
      shutter_speed TEXT,
      iso INTEGER,
      title TEXT NOT NULL DEFAULT '',
      caption TEXT NOT NULL DEFAULT '',
      is_hidden INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pin_unlocks (
      visitor_token TEXT NOT NULL,
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      pin_version TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      PRIMARY KEY (visitor_token, collection_id)
    );

    CREATE TABLE IF NOT EXISTS favorites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      visitor_token TEXT,
      visitor_name TEXT,
      created_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_favorites_user
      ON favorites(photo_id, user_id) WHERE user_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_favorites_visitor
      ON favorites(photo_id, visitor_token) WHERE user_id IS NULL AND visitor_token IS NOT NULL;

    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      photo_id INTEGER REFERENCES photos(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_photos_collection ON photos(collection_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_photos_set ON photos(set_id);
    CREATE INDEX IF NOT EXISTS idx_sets_collection ON gallery_sets(collection_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_favorites_collection ON favorites(collection_id);
    CREATE INDEX IF NOT EXISTS idx_comments_collection ON comments(collection_id, created_at);
  `);
}
