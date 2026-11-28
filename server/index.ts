import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { attachUser } from './auth.js';
import { initSchema, queryOne } from './db.js';
import { authRouter } from './routes/auth.js';
import { collectionsRouter } from './routes/collections.js';
import { galleryRouter } from './routes/gallery.js';
import { normalizeHost, settingsRouter } from './routes/settings.js';
import { ensureSeeded } from './seed.js';
import type { PortalRow, SiteSettings } from './types.js';

const PORT = Number(process.env.PORT) || 3001;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

async function main() {
  initSchema();
  await ensureSeeded();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Never allow search engines to index private family galleries
  app.use((_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(attachUser);

  // Personal domains in redirect mode bounce to the portal on the primary domain
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/') || (req.method !== 'GET' && req.method !== 'HEAD')) {
      next();
      return;
    }
    const host = normalizeHost(req.hostname);
    if (!host || host === 'localhost' || host === '127.0.0.1') {
      next();
      return;
    }
    const settings = queryOne<SiteSettings>('SELECT primary_domain FROM site_settings WHERE id = 1');
    const primary = normalizeHost(settings?.primary_domain);
    if (!primary || host === primary) {
      next();
      return;
    }
    const portal = queryOne<Pick<PortalRow, 'slug' | 'domain_mode'>>(
      'SELECT slug, domain_mode FROM personal_portals WHERE lower(custom_domain) = ?',
      host
    );
    if (portal?.domain_mode === 'redirect') {
      res.redirect(302, `https://${primary}/p/${encodeURIComponent(portal.slug)}`);
      return;
    }
    next();
  });

  app.use('/api', authRouter);
  app.use('/api', collectionsRouter);
  app.use('/api', galleryRouter);
  app.use('/api', settingsRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Production static SPA serving
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir) && (IS_PRODUCTION || process.env.SERVE_DIST === 'true')) {
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Error handler for multer, JSON parsing, and unexpected route errors
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const e = (err ?? {}) as { statusCode?: unknown; status?: unknown; code?: unknown; name?: unknown };
    const declared = typeof e.statusCode === 'number' ? e.statusCode : typeof e.status === 'number' ? e.status : NaN;
    let statusCode = 500;
    if (declared >= 400 && declared <= 499) {
      statusCode = declared;
    } else if (e.name === 'MulterError') {
      statusCode = e.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    }
    if (statusCode === 500) console.error('[server error]', err);

    if (res.headersSent) {
      res.destroy();
      return;
    }
    const rawMessage = err instanceof Error ? err.message : 'Internal server error';
    const message = statusCode === 500 && IS_PRODUCTION ? 'Internal server error' : rawMessage;
    res.status(statusCode).json({ error: message });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Bond Family Photos listening on http://localhost:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
