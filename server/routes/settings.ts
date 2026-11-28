import { Router } from 'express';
import { asyncHandler, isAdmin, requireAdmin, visibleAccessModes } from '../auth.js';
import { execute, nowIso, queryAll, queryOne } from '../db.js';
import { resetSampleData } from '../seed.js';
import type { CollectionRow, DomainMode, PortalRow, SiteSettings } from '../types.js';
import { slugify, toPublicCollection, VISIBLE_COUNT_SQL } from './collections.js';

export const settingsRouter = Router();

const HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeHost(rawHost: string | undefined | null): string {
  if (!rawHost) return '';
  return rawHost
    .split(',')[0]
    .split(':')[0]
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^www\./, '');
}

// Bare hostnames only: no scheme, port, path, or wildcard
export function isValidHostname(value: string): boolean {
  return HOSTNAME_RE.test(value);
}

function str(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function getSettings(): SiteSettings | undefined {
  return queryOne<SiteSettings>('SELECT * FROM site_settings WHERE id = 1');
}

// ---------- Site settings ----------

settingsRouter.get('/settings', (_req, res) => {
  res.json({ settings: getSettings() ?? null });
});

settingsRouter.patch('/settings', requireAdmin, (req, res) => {
  const current = getSettings();
  if (!current) {
    res.status(500).json({ error: 'Site settings are missing' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const pick = (snake: string, camel: string, max: number): string | undefined => {
    const raw = body[snake] ?? body[camel];
    return raw === undefined ? undefined : str(raw, max);
  };

  const familyName = pick('family_name', 'familyName', 120) ?? current.family_name;
  const subtitle = pick('subtitle', 'subtitle', 300) ?? current.subtitle;
  const photographerName = pick('photographer_name', 'photographerName', 120) ?? current.photographer_name;
  const rawDomain = pick('primary_domain', 'primaryDomain', 253);
  const primaryDomain = rawDomain === undefined ? current.primary_domain : rawDomain.toLowerCase();

  if (!familyName) {
    res.status(400).json({ error: 'Family name is required' });
    return;
  }
  if (!isValidHostname(primaryDomain)) {
    res.status(400).json({ error: 'Primary domain must be a bare hostname like bondfamilyarkansas.com' });
    return;
  }

  execute(
    `UPDATE site_settings SET family_name = ?, primary_domain = ?, subtitle = ?, photographer_name = ?, updated_at = ?
     WHERE id = 1`,
    familyName,
    primaryDomain,
    subtitle,
    photographerName,
    nowIso()
  );
  res.json({ settings: getSettings() });
});

// ---------- Personal portals & custom domains ----------

interface PortalInput {
  values: Partial<Omit<PortalRow, 'id' | 'created_at'>>;
  error?: string;
}

function parsePortalInput(body: Record<string, unknown>, existing?: PortalRow): PortalInput {
  const values: PortalInput['values'] = {};
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  // Accepts canonical snake_case columns plus the camelCase / Studio form aliases
  const field = (...keys: string[]) => {
    const key = keys.find(has);
    return key === undefined ? undefined : body[key];
  };

  const displayName = field('display_name', 'displayName');
  if (displayName !== undefined || !existing) {
    // Redirect-only domains from the Studio form may omit a name; fall back to the slug or hostname
    const name =
      str(displayName, 120) ||
      (existing ? '' : str(field('slug', 'portal_slug', 'portalSlug'), 120) || str(field('custom_domain', 'customDomain', 'hostname'), 120));
    if (!name) return { values, error: 'Display name is required' };
    values.display_name = name;
  }

  const slugRaw = field('slug', 'portal_slug', 'portalSlug');
  if (slugRaw !== undefined || !existing) {
    const slug = slugify(str(slugRaw, 80) || values.display_name || existing?.display_name || '');
    const dup = queryOne('SELECT id FROM personal_portals WHERE slug = ? AND id IS NOT ?', slug, existing?.id ?? null);
    if (dup) return { values, error: 'That portal slug is already in use' };
    values.slug = slug;
  }

  const domainRaw = field('custom_domain', 'customDomain', 'hostname');
  if (domainRaw !== undefined) {
    const domain = str(domainRaw, 253).toLowerCase().replace(/^www\./, '');
    if (domain && !isValidHostname(domain)) {
      return { values, error: 'Custom domain must be a bare hostname like amberbond.com (no https:// or paths)' };
    }
    if (domain) {
      const primary = normalizeHost(getSettings()?.primary_domain);
      if (domain === primary) return { values, error: 'Custom domain cannot be the primary family domain' };
      const dup = queryOne(
        'SELECT id FROM personal_portals WHERE lower(custom_domain) = ? AND id IS NOT ?',
        domain,
        existing?.id ?? null
      );
      if (dup) return { values, error: 'That domain is already connected to another portal' };
    }
    values.custom_domain = domain || null;
  }

  const modeRaw = field('domain_mode', 'domainMode', 'mode');
  if (modeRaw !== undefined) {
    if (modeRaw !== 'portal' && modeRaw !== 'redirect') return { values, error: 'Domain mode must be portal or redirect' };
    values.domain_mode = modeRaw as DomainMode;
  }

  const enabledRaw = field('portal_enabled', 'portalEnabled', 'enabled');
  if (enabledRaw !== undefined) {
    values.portal_enabled = enabledRaw === true || enabledRaw === 1 || enabledRaw === '1' || enabledRaw === 'true' ? 1 : 0;
  }

  const tagline = field('tagline');
  if (tagline !== undefined) values.tagline = str(tagline, 200);
  const bio = field('bio');
  if (bio !== undefined) values.bio = str(bio, 2000);

  const coverRaw = field('cover_photo_id', 'coverPhotoId');
  if (coverRaw !== undefined) {
    if (coverRaw === null || coverRaw === '') {
      values.cover_photo_id = null;
    } else {
      const id = Number(coverRaw);
      if (!Number.isInteger(id) || !queryOne('SELECT id FROM photos WHERE id = ?', id)) {
        return { values, error: 'Cover photo not found' };
      }
      // Portal covers render publicly, so they must come from a visible photo in a public gallery
      const publicCover = queryOne(
        `SELECT p.id FROM photos p
         JOIN collections c ON c.id = p.collection_id
         WHERE p.id = ? AND p.is_hidden = 0 AND c.status = 'published' AND c.access_mode IN ('link', 'pin')`,
        id
      );
      if (!publicCover) {
        return { values, error: 'Portal covers must be a visible photo from a published link or PIN gallery' };
      }
      values.cover_photo_id = id;
    }
  }

  return { values };
}

const PORTAL_SELECT = `SELECT pp.*, (SELECT COUNT(*) FROM collections c WHERE c.portal_slug = pp.slug) AS collection_count
  FROM personal_portals pp`;

// Canonical DB columns plus the aliases the Studio domain list reads
function formatPortal(row: PortalRow & { collection_count?: number }) {
  return {
    ...row,
    portal_enabled: Number(row.portal_enabled),
    collection_count: Number(row.collection_count ?? 0),
    hostname: row.custom_domain ?? '',
    portal_slug: row.slug,
    mode: row.domain_mode,
    enabled: Number(row.portal_enabled) === 1,
  };
}

function listPortals() {
  return queryAll<PortalRow & { collection_count: number }>(`${PORTAL_SELECT} ORDER BY pp.display_name COLLATE NOCASE`).map(
    formatPortal
  );
}

function getPortal(id: number) {
  const row = queryOne<PortalRow & { collection_count: number }>(`${PORTAL_SELECT} WHERE pp.id = ?`, id);
  return row ? formatPortal(row) : null;
}

settingsRouter.get('/studio/domains', requireAdmin, (_req, res) => {
  const settings = getSettings();
  const portals = listPortals();
  res.json({ primaryDomain: settings?.primary_domain ?? null, portals, domains: portals });
});

settingsRouter.post('/studio/domains', requireAdmin, (req, res) => {
  const { values, error } = parsePortalInput((req.body ?? {}) as Record<string, unknown>);
  if (error) {
    res.status(400).json({ error });
    return;
  }
  const created = execute(
    `INSERT INTO personal_portals
       (slug, display_name, custom_domain, domain_mode, portal_enabled, tagline, bio, cover_photo_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    values.slug,
    values.display_name,
    values.custom_domain ?? null,
    values.domain_mode ?? 'portal',
    values.portal_enabled ?? 1,
    values.tagline ?? '',
    values.bio ?? '',
    values.cover_photo_id ?? null,
    nowIso()
  );
  const portal = getPortal(created.lastInsertRowid);
  res.status(201).json({ portal, domain: portal });
});

settingsRouter.patch('/studio/domains/:id', requireAdmin, (req, res) => {
  const existing = queryOne<PortalRow>('SELECT * FROM personal_portals WHERE id = ?', Number(req.params.id));
  if (!existing) {
    res.status(404).json({ error: 'Portal not found' });
    return;
  }
  const { values, error } = parsePortalInput((req.body ?? {}) as Record<string, unknown>, existing);
  if (error) {
    res.status(400).json({ error });
    return;
  }
  const columns = Object.keys(values) as (keyof typeof values)[];
  if (columns.length > 0) {
    execute(
      `UPDATE personal_portals SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`,
      ...columns.map((c) => values[c]),
      existing.id
    );
  }
  // Keep collection links pointing at the renamed slug
  if (values.slug && values.slug !== existing.slug) {
    execute('UPDATE collections SET portal_slug = ? WHERE portal_slug = ?', values.slug, existing.slug);
  }
  const portal = getPortal(existing.id);
  res.json({ portal, domain: portal });
});

settingsRouter.delete('/studio/domains/:id', requireAdmin, (req, res) => {
  const existing = queryOne<PortalRow>('SELECT * FROM personal_portals WHERE id = ?', Number(req.params.id));
  if (!existing) {
    res.status(404).json({ error: 'Portal not found' });
    return;
  }
  execute('UPDATE collections SET portal_slug = NULL WHERE portal_slug = ?', existing.slug);
  execute('DELETE FROM personal_portals WHERE id = ?', existing.id);
  res.json({ ok: true });
});

// ---------- Lightroom export preset ----------

function lightroomPreset(familyName: string, photographer: string): string {
  const esc = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
  const credit = photographer.trim() ? ` by ${esc(photographer.trim())}` : '';
  return `-- ${esc(familyName)} gallery export preset${credit}
s = {
\tid = "6B1D4C2E-5A3F-4E8B-9C7D-2F0B1A3E2026",
\tinternalName = "${esc(familyName)} Gallery Upload",
\ttitle = "${esc(familyName)} Gallery Upload",
\ttype = "Export",
\tvalue = {
\t\texportServiceProvider = "com.adobe.ag.export.file",
\t\texport_destinationType = "specificFolder",
\t\texport_useSubfolder = true,
\t\texport_destinationPathSuffix = "${esc(familyName)} Gallery Upload",
\t\texport_collisionHandling = "rename",
\t\texport_videoFileHandling = "include",
\t\texport_videoFormat = "4e49434b-4832-3634-fbfb-fbfbfbfbfbfb",
\t\texport_videoPreset = "original",
\t\textensionCase = "lowercase",
\t\tformat = "JPEG",
\t\tjpeg_quality = 0.92,
\t\tjpeg_useLimitSize = false,
\t\tcolorSpace = "sRGB",
\t\texport_bitDepth = 8,
\t\tsize_doConstrain = true,
\t\tsize_maxHeight = 4000,
\t\tsize_maxWidth = 4000,
\t\tsize_resizeType = "longEdge",
\t\tsize_doNotEnlarge = true,
\t\tsize_units = "pixels",
\t\tsize_resolution = 300,
\t\tsize_resolutionUnits = "inch",
\t\toutputSharpeningOn = true,
\t\toutputSharpeningMedia = "screen",
\t\toutputSharpeningLevel = 2,
\t\tmetadata_keywordOptions = "lightroomHierarchical",
\t\tembeddedMetadataOption = "allExceptCameraRawInfo",
\t\tremoveLocationMetadata = true,
\t\tremoveFaceMetadata = true,
\t\tincludeVideoFiles = true,
\t\twatermarking = false,
\t\tcopyright = "© ${new Date().getFullYear()} ${esc(photographer || familyName)}",
\t\tLR_format = "JPEG",
\t\tLR_jpeg_quality = 0.92,
\t\tLR_export_colorSpace = "sRGB",
\t\tLR_export_bitDepth = 8,
\t\tLR_size_doConstrain = true,
\t\tLR_size_maxHeight = 4000,
\t\tLR_size_maxWidth = 4000,
\t\tLR_size_resizeType = "longEdge",
\t\tLR_size_doNotEnlarge = true,
\t\tLR_size_units = "pixels",
\t\tLR_outputSharpeningOn = true,
\t\tLR_outputSharpeningMedia = "screen",
\t\tLR_outputSharpeningLevel = 2,
\t\tLR_embeddedMetadataOption = "allExceptCameraRawInfo",
\t\tLR_removeLocationMetadata = true,
\t\tLR_removeFaceMetadata = true,
\t\tLR_collisionHandling = "rename",
\t\tLR_extensionCase = "lowercase",
\t\tLR_export_destinationType = "specificFolder",
\t\tLR_export_useSubfolder = true,
\t\tLR_export_destinationPathSuffix = "${esc(familyName)} Gallery Upload",
\t\tLR_includeVideoFiles = true,
\t\tLR_export_videoFileHandling = "include",
\t\tLR_export_videoPreset = "original",
\t\tLR_exportServiceProvider = "com.adobe.ag.export.file",
\t\tLR_exportServiceProviderTitle = "Hard Drive",
\t\tLR_reimportExportedPhoto = false,
\t\tLR_renamingTokensOn = true,
\t\tLR_tokens = "{{image_originalName}}",
\t\tLR_tokenCustomString = "",
\t\tLR_minimizeEmbeddedMetadata = false,
\t\tLR_useWatermark = false,
\t},
\tversion = 0,
}
`;
}

settingsRouter.get('/studio/lightroom-preset', requireAdmin, (_req, res) => {
  const settings = getSettings();
  const familyName = settings?.family_name || 'Bond Family';
  const body = lightroomPreset(familyName, settings?.photographer_name ?? '');
  const filename = `${familyName.replace(/[^A-Za-z0-9 -]/g, '').trim() || 'Gallery'} Gallery Upload.lrtemplate`;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(body);
});

settingsRouter.post(
  '/admin/reset-sample-data',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    await resetSampleData();
    res.json({ ok: true });
  })
);

// ---------- Public portals ----------

function portalPayload(req: Parameters<typeof isAdmin>[0], portal: PortalRow) {
  const modes = visibleAccessModes(req.user);
  const collections = queryAll<CollectionRow & { photo_count: number }>(
    `SELECT c.*, ${VISIBLE_COUNT_SQL} AS photo_count
     FROM collections c
     WHERE c.portal_slug = ? AND c.status = 'published' AND c.access_mode IN (${modes.map(() => '?').join(', ')})
     ORDER BY COALESCE(c.event_date, c.created_at) DESC, c.id DESC`,
    portal.slug,
    ...modes
  ).map((row) => toPublicCollection(row));
  return {
    portal: {
      id: portal.id,
      slug: portal.slug,
      display_name: portal.display_name,
      custom_domain: portal.custom_domain,
      domain_mode: portal.domain_mode,
      portal_enabled: Number(portal.portal_enabled),
      tagline: portal.tagline,
      bio: portal.bio,
      cover_photo_id: portal.cover_photo_id,
    },
    collections,
    siteSettings: getSettings() ?? null,
  };
}

settingsRouter.get('/public/portal/:slug', (req, res) => {
  const portal = queryOne<PortalRow>('SELECT * FROM personal_portals WHERE slug = ?', req.params.slug);
  if (!portal || (!portal.portal_enabled && !isAdmin(req))) {
    res.status(404).json({ error: 'Portal not found' });
    return;
  }
  res.json(portalPayload(req, portal));
});

settingsRouter.get('/public/portal-by-host', (req, res) => {
  const hostInput = typeof req.query.host === 'string' && req.query.host ? req.query.host : req.hostname;
  const host = normalizeHost(hostInput);
  if (!host || host === 'localhost' || host === '127.0.0.1') {
    res.json({ matched: false });
    return;
  }

  const settings = getSettings();
  const primary = normalizeHost(settings?.primary_domain);
  if (host === primary) {
    res.json({ matched: false, isPrimaryDomain: true });
    return;
  }

  const portal = queryOne<PortalRow>('SELECT * FROM personal_portals WHERE lower(custom_domain) = ?', host);
  if (!portal) {
    res.json({ matched: false });
    return;
  }
  if (portal.domain_mode === 'redirect') {
    res.json({
      matched: true,
      mode: 'redirect',
      slug: portal.slug,
      redirectTo: primary ? `https://${primary}/p/${portal.slug}` : `/p/${portal.slug}`,
      primaryDomain: settings?.primary_domain || null,
    });
    return;
  }
  if (!portal.portal_enabled) {
    res.json({ matched: false });
    return;
  }
  res.json({ matched: true, mode: 'portal', slug: portal.slug, ...portalPayload(req, portal) });
});

settingsRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'bond-family-photos', time: nowIso() });
});
