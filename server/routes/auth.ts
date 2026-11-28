import crypto from 'node:crypto';
import { Router } from 'express';
import {
  checkRateLimit,
  clearRateLimit,
  clearSessionCookie,
  createSession,
  deleteSession,
  demoSwitchEnabled,
  hashPassword,
  recordFailure,
  requireAdmin,
  requireAuth,
  setSessionCookie,
  toSafeUser,
  verifyPassword,
} from '../auth.js';
import { execute, nowIso, queryAll, queryOne, transaction } from '../db.js';
import type { Circle, InviteRow, SiteSettings, UserRole, UserRow } from '../types.js';

export const authRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function str(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function getSettings(): SiteSettings | null {
  return queryOne<SiteSettings>('SELECT * FROM site_settings WHERE id = 1') ?? null;
}

authRouter.get('/auth/me', (req, res) => {
  const demoEnabled = demoSwitchEnabled();
  const demoAccounts = demoEnabled
    ? queryAll<{ id: number; email: string; display_name: string; role: UserRole; circle: Circle }>(
        'SELECT id, email, display_name, role, circle FROM users ORDER BY id ASC LIMIT 6'
      )
    : [];

  res.json({
    user: req.user ?? null,
    siteSettings: getSettings(),
    demoSwitchEnabled: demoEnabled,
    demoAccounts,
  });
});

authRouter.post('/auth/login', (req, res) => {
  const email = str(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }

  const limitKey = `${req.ip}:${email}`;
  const limit = checkRateLimit(limitKey, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({ error: 'Too many login attempts. Please try again later.' });
    return;
  }

  const user = queryOne<UserRow>('SELECT * FROM users WHERE lower(email) = ?', email);
  if (!user || !verifyPassword(password, user.password_hash)) {
    recordFailure(limitKey, LOGIN_WINDOW_MS);
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  clearRateLimit(limitKey);
  if (req.sessionToken) deleteSession(req.sessionToken);
  const session = createSession(user.id);
  setSessionCookie(res, session.token);
  res.json({ user: toSafeUser(user) });
});

authRouter.post('/auth/logout', (req, res) => {
  if (req.sessionToken) deleteSession(req.sessionToken);
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.post('/auth/change-password', requireAuth, (req, res) => {
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  const user = queryOne<UserRow>('SELECT * FROM users WHERE id = ?', req.user!.id);
  if (!user || !currentPassword || !verifyPassword(currentPassword, user.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect' });
    return;
  }
  if (newPassword.length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters' });
    return;
  }

  transaction(() => {
    execute('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(newPassword), user.id);
    // Sign out every other device; the caller's session stays active
    execute('DELETE FROM sessions WHERE user_id = ? AND token != ?', user.id, req.sessionToken ?? '');
  });
  res.json({ ok: true });
});

authRouter.post('/auth/demo-switch', (req, res) => {
  if (!demoSwitchEnabled()) {
    res.status(403).json({ error: 'Demo role switching is disabled' });
    return;
  }
  const email = str(req.body?.email).toLowerCase();
  const userId = Number(req.body?.userId);

  const user = email
    ? queryOne<UserRow>('SELECT * FROM users WHERE lower(email) = ?', email)
    : Number.isInteger(userId)
      ? queryOne<UserRow>('SELECT * FROM users WHERE id = ?', userId)
      : undefined;

  if (!user) {
    res.status(404).json({ error: 'Demo account not found' });
    return;
  }

  if (req.sessionToken) deleteSession(req.sessionToken);
  const session = createSession(user.id);
  setSessionCookie(res, session.token);
  res.json({ user: toSafeUser(user) });
});

function findOpenInvite(code: string): { invite?: InviteRow; status?: number; error?: string } {
  const invite = queryOne<InviteRow>('SELECT * FROM invites WHERE code = ?', code);
  if (!invite) return { status: 404, error: 'Invite link not found' };
  if (invite.used_at) return { status: 410, error: 'This invite link has already been used' };
  return { invite };
}

authRouter.get('/auth/invites/:code', (req, res) => {
  const { invite, status, error } = findOpenInvite(req.params.code.trim());
  if (!invite) {
    res.status(status!).json({ error });
    return;
  }
  res.json({
    invite: { code: invite.code, label: invite.label, circle: invite.circle, role: invite.role },
    siteSettings: getSettings(),
  });
});

authRouter.post('/auth/join/:code', (req, res) => {
  const code = req.params.code.trim();
  const { invite, status, error } = findOpenInvite(code);
  if (!invite) {
    res.status(status!).json({ error });
    return;
  }

  const email = str(req.body?.email).toLowerCase();
  const displayName = str(req.body?.displayName, 80);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!EMAIL_RE.test(email) || !displayName || password.length < 8) {
    res.status(400).json({ error: 'Name, valid email, and password (8+ characters) are required' });
    return;
  }

  if (queryOne('SELECT id FROM users WHERE lower(email) = ?', email)) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }

  const userId = transaction(() => {
    const now = nowIso();
    // Claim the invite first so concurrent joins cannot both use it
    const claimed = execute('UPDATE invites SET used_at = ? WHERE code = ? AND used_at IS NULL', now, code);
    if (claimed.changes === 0) return null;
    const created = execute(
      `INSERT INTO users (email, password_hash, display_name, role, circle, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      email,
      hashPassword(password),
      displayName,
      invite.role,
      invite.circle,
      now
    );
    execute('UPDATE invites SET used_by = ? WHERE code = ?', created.lastInsertRowid, code);
    return created.lastInsertRowid;
  });

  if (userId === null) {
    res.status(410).json({ error: 'This invite link has already been used' });
    return;
  }

  const user = queryOne<UserRow>('SELECT * FROM users WHERE id = ?', userId)!;
  if (req.sessionToken) deleteSession(req.sessionToken);
  const session = createSession(user.id);
  setSessionCookie(res, session.token);
  res.status(201).json({ user: toSafeUser(user) });
});

// Admin invite management
const INVITE_SELECT = `
  SELECT i.*, c.display_name AS created_by_name, u.display_name AS used_by_name
  FROM invites i
  LEFT JOIN users c ON c.id = i.created_by
  LEFT JOIN users u ON u.id = i.used_by`;

authRouter.get('/invites', requireAdmin, (_req, res) => {
  res.json({ invites: queryAll(`${INVITE_SELECT} ORDER BY i.created_at DESC`) });
});

authRouter.post('/invites', requireAdmin, (req, res) => {
  const label = str(req.body?.label, 120);
  const circle: Circle = req.body?.circle === 'immediate' ? 'immediate' : 'extended';
  const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'member';

  if (!label) {
    res.status(400).json({ error: 'Invite label is required' });
    return;
  }

  const code = crypto.randomBytes(9).toString('base64url');
  execute(
    `INSERT INTO invites (code, label, circle, role, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    code,
    label,
    circle,
    role,
    req.user!.id,
    nowIso()
  );

  res.status(201).json({ invite: queryOne(`${INVITE_SELECT} WHERE i.code = ?`, code) });
});

authRouter.delete('/invites/:code', requireAdmin, (req, res) => {
  const result = execute('DELETE FROM invites WHERE code = ?', req.params.code);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Invite not found' });
    return;
  }
  res.json({ ok: true });
});
