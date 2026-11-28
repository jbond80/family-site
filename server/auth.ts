import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { execute, queryOne } from './db.js';
import type { AccessMode, CollectionRow, SafeUser, UserRow } from './types.js';

export const SESSION_COOKIE_NAME = 'bond_session';
export const VISITOR_COOKIE_NAME = 'bond_visitor';
const SESSION_DAYS = 30;
const VISITOR_DAYS = 180;
export const PIN_UNLOCK_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const VISITOR_TOKEN_RE = /^[a-f0-9]{48}$/;

declare global {
  namespace Express {
    interface Request {
      user?: SafeUser | null;
      sessionToken?: string | null;
    }
  }
}

export function demoSwitchEnabled(): boolean {
  return process.env.ALLOW_DEMO_SWITCH === 'true' && process.env.NODE_ENV !== 'production';
}

function cookieSecure(): boolean {
  return process.env.COOKIE_SECURE === 'true';
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function createSession(userId: number): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * DAY_MS);
  execute(
    'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    token,
    userId,
    expires.toISOString(),
    now.toISOString()
  );
  return { token, expiresAt: expires.toISOString() };
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    maxAge: SESSION_DAYS * DAY_MS,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
}

export function deleteSession(token: string): void {
  execute('DELETE FROM sessions WHERE token = ?', token);
}

export function toSafeUser(row: UserRow): SafeUser {
  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    role: row.role,
    circle: row.circle,
  };
}

export function attachUser(req: Request, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  req.user = null;
  req.sessionToken = null;

  if (!token || typeof token !== 'string') {
    next();
    return;
  }

  const row = queryOne<UserRow & { expires_at: string }>(
    `SELECT u.*, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ?`,
    token
  );

  if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
    if (row) deleteSession(token);
    next();
    return;
  }

  req.user = toSafeUser(row);
  req.sessionToken = token;
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Sign in required' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Sign in required' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin permission required' });
    return;
  }
  next();
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function isAdmin(req: Request): boolean {
  return req.user?.role === 'admin';
}

export function getVisitorToken(req: Request): string | null {
  const token = req.cookies?.[VISITOR_COOKIE_NAME];
  return typeof token === 'string' && VISITOR_TOKEN_RE.test(token) ? token : null;
}

export function getOrCreateVisitorToken(req: Request, res: Response): string {
  const existing = getVisitorToken(req);
  if (existing) return existing;
  const token = crypto.randomBytes(24).toString('hex');
  res.cookie(VISITOR_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(),
    maxAge: VISITOR_DAYS * DAY_MS,
    path: '/',
  });
  // Make the token visible to the rest of this request
  if (req.cookies) req.cookies[VISITOR_COOKIE_NAME] = token;
  return token;
}

// Published access modes a caller may see listed
export function visibleAccessModes(user: SafeUser | null | undefined): AccessMode[] {
  if (!user) return ['pin', 'link'];
  if (user.role === 'admin' || user.circle === 'immediate') return ['immediate', 'family', 'pin', 'link'];
  return ['family', 'pin', 'link'];
}

export function hasPinUnlock(req: Request, collection: Pick<CollectionRow, 'id' | 'access_pin'>): boolean {
  const token = getVisitorToken(req);
  if (!token) return false;
  const row = queryOne<{ pin_version: string; expires_at: string }>(
    'SELECT pin_version, expires_at FROM pin_unlocks WHERE visitor_token = ? AND collection_id = ?',
    token,
    collection.id
  );
  if (!row) return false;
  // pin_version mirrors the PIN at unlock time, so changing the PIN revokes old unlocks
  return row.pin_version === (collection.access_pin || '') && new Date(row.expires_at).getTime() > Date.now();
}

export function canAccessCollection(
  req: Request,
  collection: Pick<CollectionRow, 'id' | 'status' | 'access_mode' | 'access_pin'>
): boolean {
  const user = req.user;
  if (collection.status === 'draft') return user?.role === 'admin';
  switch (collection.access_mode) {
    case 'immediate':
      return !!user && (user.circle === 'immediate' || user.role === 'admin');
    case 'family':
      return !!user;
    case 'pin':
      return !!user || hasPinUnlock(req, collection);
    case 'link':
      return true;
    default:
      return false;
  }
}

// ---------- Sliding-window rate limiting (in-memory, per process) ----------

const failureLog = new Map<string, number[]>();
let lastSweep = 0;

function recentFailures(key: string, windowMs: number, now: number): number[] {
  const cutoff = now - windowMs;
  const recent = (failureLog.get(key) ?? []).filter((t) => t > cutoff);
  if (recent.length > 0) failureLog.set(key, recent);
  else failureLog.delete(key);
  return recent;
}

// Drop keys whose newest failure has aged out so the map cannot grow unbounded
function sweepExpired(windowMs: number, now: number): void {
  if (now - lastSweep < windowMs) return;
  lastSweep = now;
  for (const [key, stamps] of failureLog) {
    if (stamps[stamps.length - 1] <= now - windowMs) failureLog.delete(key);
  }
}

// Returns whether another attempt is allowed and, if not, how many seconds until the oldest failure expires
export function checkRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  sweepExpired(windowMs, now);
  const recent = recentFailures(key, windowMs, now);
  if (recent.length < maxAttempts) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)) };
}

export function recordFailure(key: string, windowMs: number): void {
  const now = Date.now();
  const recent = recentFailures(key, windowMs, now);
  recent.push(now);
  failureLog.set(key, recent);
}

export function clearRateLimit(key: string): void {
  failureLog.delete(key);
}
