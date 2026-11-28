import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { hashPassword } from './auth.js';
import { execute, nowIso, queryAll, queryOne, TMP_UPLOAD_DIR } from './db.js';
import { deletePhotoFiles, processMediaFile } from './mediaProcessor.js';
import { insertProcessedPhoto } from './routes/collections.js';
import type { AccessMode, Circle, CollectionStatus, DomainMode, DownloadMode, PhotoRow, UserRole } from './types.js';

const SAMPLE_PASSWORD = 'bondfamily2026';

const SAMPLE_USERS: { email: string; name: string; role: UserRole; circle: Circle }[] = [
  { email: 'amber@bondfamilyarkansas.com', name: 'Amber Bond', role: 'admin', circle: 'immediate' },
  { email: 'jimmie@bondfamilyarkansas.com', name: 'Jimmie Bond', role: 'admin', circle: 'immediate' },
  { email: 'david@bondfamilyarkansas.com', name: 'David Bond', role: 'member', circle: 'extended' },
];

const SAMPLE_PORTALS: {
  slug: string;
  name: string;
  domain: string;
  mode: DomainMode;
  enabled: boolean;
  tagline: string;
  bio: string;
}[] = [
  {
    slug: 'amber-bond',
    name: 'Amber Bond',
    domain: 'amberbond.com',
    mode: 'portal',
    enabled: true,
    tagline: 'Family photographer · Arkansas',
    bio: 'Amber photographs the Bond family year-round — holidays, river trips, and the quiet everyday moments in between.',
  },
  {
    slug: 'jimmie-bond',
    name: 'Jimmie Bond',
    domain: 'jimmiebond.com',
    mode: 'redirect',
    enabled: true,
    tagline: 'Dad · Arkansas',
    bio: 'Jimmie Bond — Arkansas',
  },
  {
    slug: 'drewie-bond',
    name: 'Drewie Bond',
    domain: 'drewiebond.com',
    mode: 'redirect',
    enabled: false,
    tagline: 'Drewie’s galleries',
    bio: '',
  },
  {
    slug: 'rory-bond',
    name: 'Rory Bond',
    domain: 'rorybond.com',
    mode: 'redirect',
    enabled: false,
    tagline: 'Rory’s galleries',
    bio: '',
  },
  {
    slug: 'thompson-bond',
    name: 'Thompson Bond',
    domain: 'thompsonbond.com',
    mode: 'redirect',
    enabled: false,
    tagline: 'Thompson’s galleries',
    bio: '',
  },
];

// ---------- Artwork ----------

type Motif = 'hills' | 'river' | 'table' | 'portrait' | 'window';

interface Palette {
  sky: [string, string];
  land: [string, string];
  accent: string;
  ink: string;
}

const PALETTES: Record<string, Palette> = {
  harvest: { sky: ['#F4E3C9', '#E6B98A'], land: ['#B5653A', '#7A3E22'], accent: '#F7D488', ink: '#3B2316' },
  dusk: { sky: ['#F1D7C6', '#C98C7A'], land: ['#6E4A3F', '#3E2A26'], accent: '#FBE7B5', ink: '#2A1C19' },
  river: { sky: ['#DCEBEA', '#9CC5C7'], land: ['#3F7466', '#244A41'], accent: '#F6F1E3', ink: '#17302B' },
  canopy: { sky: ['#E5EED9', '#B4CDA0'], land: ['#5E7F45', '#334C29'], accent: '#F8EFC9', ink: '#1E2C18' },
  home: { sky: ['#F3EDE4', '#D9CBB8'], land: ['#A88C6E', '#6F5843'], accent: '#FFF6E6', ink: '#3A2E24' },
  autumn: { sky: ['#F5E2C8', '#D99A5B'], land: ['#9A4A24', '#5C2A15'], accent: '#FFD9A0', ink: '#2E170C' },
};

function artSvg(width: number, height: number, motif: Motif, p: Palette, seed: number): string {
  const rand = (() => {
    let s = seed * 9301 + 49297;
    return () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
  })();
  const w = width;
  const h = height;
  const defs = `
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${p.sky[0]}"/><stop offset="1" stop-color="${p.sky[1]}"/>
      </linearGradient>
      <linearGradient id="land" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${p.land[0]}"/><stop offset="1" stop-color="${p.land[1]}"/>
      </linearGradient>
      <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stop-color="${p.accent}" stop-opacity="0.95"/><stop offset="1" stop-color="${p.accent}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="vignette" cx="0.5" cy="0.45" r="0.75">
        <stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.28"/>
      </radialGradient>
    </defs>`;
  const sunX = w * (0.25 + rand() * 0.5);
  const sunY = h * (0.22 + rand() * 0.15);
  const sun = `<circle cx="${sunX}" cy="${sunY}" r="${Math.min(w, h) * 0.32}" fill="url(#glow)"/>
    <circle cx="${sunX}" cy="${sunY}" r="${Math.min(w, h) * 0.07}" fill="${p.accent}"/>`;

  const ridge = (baseY: number, amp: number, color: string, opacity: number) => {
    const steps = 6;
    let d = `M0 ${h} L0 ${baseY}`;
    for (let i = 1; i <= steps; i++) {
      const x = (w / steps) * i;
      const cx = x - w / steps / 2;
      d += ` Q${cx} ${baseY - amp * (0.4 + rand())} ${x} ${baseY + amp * (rand() - 0.5) * 0.6}`;
    }
    return `<path d="${d} L${w} ${h} Z" fill="${color}" opacity="${opacity}"/>`;
  };

  let scene = '';
  switch (motif) {
    case 'hills':
      scene = sun + ridge(h * 0.58, h * 0.12, p.land[0], 0.55) + ridge(h * 0.7, h * 0.1, p.land[0], 0.85) + ridge(h * 0.82, h * 0.08, p.land[1], 1);
      break;
    case 'river': {
      scene = sun + ridge(h * 0.5, h * 0.14, p.land[0], 0.6) + ridge(h * 0.62, h * 0.1, p.land[1], 0.9);
      scene += `<path d="M${w * 0.35} ${h * 0.64} C ${w * 0.55} ${h * 0.72}, ${w * 0.2} ${h * 0.85}, ${w * 0.45} ${h}
        L ${w * 0.75} ${h} C ${w * 0.5} ${h * 0.85}, ${w * 0.8} ${h * 0.72}, ${w * 0.5} ${h * 0.64} Z" fill="${p.sky[0]}" opacity="0.9"/>`;
      for (let i = 0; i < 6; i++) {
        const y = h * (0.7 + i * 0.05);
        scene += `<line x1="${w * (0.4 + rand() * 0.1)}" y1="${y}" x2="${w * (0.5 + rand() * 0.12)}" y2="${y}" stroke="${p.accent}" stroke-width="${2 + i}" stroke-linecap="round" opacity="0.7"/>`;
      }
      break;
    }
    case 'table': {
      scene = `<rect x="0" y="${h * 0.55}" width="${w}" height="${h * 0.45}" fill="url(#land)"/>`;
      scene += `<rect x="0" y="0" width="${w}" height="${h * 0.55}" fill="${p.sky[0]}"/>`;
      scene += `<circle cx="${w * 0.5}" cy="${h * 0.18}" r="${Math.min(w, h) * 0.3}" fill="url(#glow)"/>`;
      const plates = 5;
      for (let i = 0; i < plates; i++) {
        const cx = (w / (plates + 1)) * (i + 1);
        const cy = h * (0.68 + (i % 2) * 0.12);
        const r = Math.min(w, h) * 0.075;
        scene += `<ellipse cx="${cx}" cy="${cy}" rx="${r * 1.25}" ry="${r * 0.8}" fill="${p.accent}"/>
          <ellipse cx="${cx}" cy="${cy}" rx="${r * 0.8}" ry="${r * 0.5}" fill="${p.sky[1]}"/>`;
      }
      for (let i = 0; i < 3; i++) {
        const x = w * (0.3 + i * 0.2);
        scene += `<rect x="${x - 6}" y="${h * 0.38}" width="12" height="${h * 0.14}" rx="4" fill="${p.accent}"/>
          <circle cx="${x}" cy="${h * 0.36}" r="${Math.min(w, h) * 0.05}" fill="url(#glow)"/>`;
      }
      break;
    }
    case 'portrait': {
      scene = `<rect width="${w}" height="${h}" fill="url(#sky)"/>`;
      scene += `<circle cx="${w * 0.72}" cy="${h * 0.22}" r="${Math.min(w, h) * 0.45}" fill="url(#glow)"/>`;
      scene += ridge(h * 0.84, h * 0.04, p.land[1], 0.6);
      const cx = w * (0.42 + rand() * 0.16);
      const headR = w * 0.11;
      const headY = h * 0.42;
      scene += `<path d="M${cx - w * 0.3} ${h} C ${cx - w * 0.28} ${h * 0.66}, ${cx - w * 0.12} ${headY + headR * 1.6}, ${cx} ${headY + headR * 1.5}
        C ${cx + w * 0.12} ${headY + headR * 1.6}, ${cx + w * 0.28} ${h * 0.66}, ${cx + w * 0.3} ${h} Z" fill="${p.land[1]}"/>`;
      scene += `<rect x="${cx - headR * 0.35}" y="${headY + headR * 0.8}" width="${headR * 0.7}" height="${headR * 0.9}" fill="${p.land[0]}"/>`;
      scene += `<circle cx="${cx}" cy="${headY}" r="${headR}" fill="${p.land[0]}"/>`;
      scene += `<path d="M${cx - headR} ${headY} A ${headR} ${headR} 0 0 1 ${cx + headR} ${headY - headR * 0.1} L ${cx + headR * 1.05} ${headY + headR * 0.9} L ${cx - headR * 1.05} ${headY + headR * 0.9} Z" fill="${p.ink}" opacity="0.85"/>`;
      break;
    }
    case 'window': {
      scene = `<rect width="${w}" height="${h}" fill="${p.sky[1]}"/>`;
      const fx = w * 0.2;
      const fy = h * 0.14;
      const fw = w * 0.6;
      const fh = h * 0.56;
      scene += `<rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" fill="${p.sky[0]}"/>
        <circle cx="${fx + fw * 0.7}" cy="${fy + fh * 0.3}" r="${fw * 0.45}" fill="url(#glow)"/>
        <rect x="${fx + fw / 2 - 5}" y="${fy}" width="10" height="${fh}" fill="${p.land[1]}"/>
        <rect x="${fx}" y="${fy + fh / 2 - 5}" width="${fw}" height="10" fill="${p.land[1]}"/>
        <rect x="${fx - 12}" y="${fy - 12}" width="${fw + 24}" height="${fh + 24}" fill="none" stroke="${p.land[1]}" stroke-width="18"/>`;
      scene += `<rect x="0" y="${h * 0.78}" width="${w}" height="${h * 0.22}" fill="url(#land)"/>`;
      scene += `<path d="M${w * 0.3} ${h * 0.78} q ${w * 0.05} -${h * 0.12} ${w * 0.1} 0 Z" fill="${p.land[0]}"/>
        <ellipse cx="${w * 0.35}" cy="${h * 0.66}" rx="${w * 0.07}" ry="${h * 0.05}" fill="${p.land[0]}" opacity="0.9"/>`;
      break;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    ${defs}
    <rect width="${w}" height="${h}" fill="url(#sky)"/>
    ${scene}
    <rect width="${w}" height="${h}" fill="url(#vignette)"/>
  </svg>`;
}

interface SamplePhoto {
  file: string;
  orientation: 'portrait' | 'landscape';
  motif: Motif;
  palette: keyof typeof PALETTES;
  title?: string;
  caption?: string;
  takenAt: string;
  hidden?: boolean;
  camera?: [string, string];
}

interface SampleCollection {
  slug: string;
  title: string;
  subtitle: string;
  eventDate: string;
  location: string;
  status: CollectionStatus;
  accessMode: AccessMode;
  accessPin?: string;
  downloadMode: DownloadMode;
  portalSlug: string | null;
  focal?: [number, number];
  sets: { name: string; photos: SamplePhoto[] }[];
}

const SAMPLE_COLLECTIONS: SampleCollection[] = [
  {
    slug: 'thanksgiving-2026',
    title: 'Thanksgiving 2026',
    subtitle: 'Grandma’s farmhouse table, pies, and the annual backyard football game.',
    eventDate: '2026-11-26',
    location: 'Conway, Arkansas',
    status: 'published',
    accessMode: 'pin',
    accessPin: '1984',
    downloadMode: 'full',
    portalSlug: null,
    focal: [50, 60],
    sets: [
      {
        name: 'The Table',
        photos: [
          { file: 'DSC_4012.jpg', orientation: 'landscape', motif: 'table', palette: 'harvest', title: 'Set for twenty', takenAt: '2026-11-26T17:02:00Z' },
          { file: 'DSC_4019.jpg', orientation: 'portrait', motif: 'window', palette: 'harvest', takenAt: '2026-11-26T17:10:00Z' },
          { file: 'DSC_4031.jpg', orientation: 'landscape', motif: 'table', palette: 'dusk', caption: 'Candles lit right before grace.', takenAt: '2026-11-26T17:31:00Z' },
          { file: 'DSC_4044.jpg', orientation: 'portrait', motif: 'portrait', palette: 'dusk', takenAt: '2026-11-26T17:48:00Z', hidden: true },
        ],
      },
      {
        name: 'Family Portraits',
        photos: [
          { file: 'DSC_4102.jpg', orientation: 'portrait', motif: 'portrait', palette: 'harvest', title: 'Grandma Ruth', takenAt: '2026-11-26T19:05:00Z' },
          { file: 'DSC_4110.jpg', orientation: 'portrait', motif: 'portrait', palette: 'autumn', takenAt: '2026-11-26T19:12:00Z' },
          { file: 'DSC_4121.jpg', orientation: 'landscape', motif: 'hills', palette: 'autumn', title: 'Golden hour on the pasture', takenAt: '2026-11-26T19:40:00Z' },
          { file: 'DSC_4126.jpg', orientation: 'portrait', motif: 'portrait', palette: 'dusk', takenAt: '2026-11-26T19:44:00Z' },
        ],
      },
      {
        name: 'Pie & Games',
        photos: [
          { file: 'DSC_4203.jpg', orientation: 'landscape', motif: 'window', palette: 'home', title: 'Pie table', takenAt: '2026-11-26T21:00:00Z' },
          { file: 'DSC_4215.jpg', orientation: 'landscape', motif: 'hills', palette: 'harvest', caption: 'Backyard football, cousins vs. uncles.', takenAt: '2026-11-26T21:25:00Z' },
          { file: 'DSC_4220.jpg', orientation: 'portrait', motif: 'portrait', palette: 'home', takenAt: '2026-11-26T21:32:00Z' },
        ],
      },
    ],
  },
  {
    slug: 'buffalo-river-summer',
    title: 'Buffalo River Summer',
    subtitle: 'Lost Valley trail, Big Bluff, and a long float from Ponca to Kyles Landing.',
    eventDate: '2026-07-04',
    location: 'Ponca, Arkansas',
    status: 'published',
    accessMode: 'link',
    downloadMode: 'full',
    portalSlug: 'amber-bond',
    focal: [50, 45],
    sets: [
      {
        name: 'Lost Valley Trail',
        photos: [
          { file: 'IMG_0711.jpg', orientation: 'landscape', motif: 'hills', palette: 'canopy', title: 'Into the valley', takenAt: '2026-07-04T14:10:00Z', camera: ['FUJIFILM', 'X-T5'] },
          { file: 'IMG_0716.jpg', orientation: 'portrait', motif: 'portrait', palette: 'canopy', takenAt: '2026-07-04T14:32:00Z', camera: ['FUJIFILM', 'X-T5'] },
          { file: 'IMG_0722.jpg', orientation: 'portrait', motif: 'river', palette: 'canopy', caption: 'Eden Falls after the rain.', takenAt: '2026-07-04T15:05:00Z', camera: ['FUJIFILM', 'X-T5'] },
        ],
      },
      {
        name: 'On the Water',
        photos: [
          { file: 'IMG_0801.jpg', orientation: 'landscape', motif: 'river', palette: 'river', title: 'Put-in at Ponca', takenAt: '2026-07-05T13:00:00Z', camera: ['FUJIFILM', 'X-T5'] },
          { file: 'IMG_0815.jpg', orientation: 'landscape', motif: 'river', palette: 'river', takenAt: '2026-07-05T15:20:00Z', camera: ['FUJIFILM', 'X-T5'] },
          { file: 'IMG_0820.jpg', orientation: 'portrait', motif: 'portrait', palette: 'river', takenAt: '2026-07-05T15:45:00Z', camera: ['FUJIFILM', 'X-T5'] },
          { file: 'IMG_0833.jpg', orientation: 'landscape', motif: 'hills', palette: 'dusk', caption: 'Big Bluff at sunset.', takenAt: '2026-07-05T19:58:00Z', camera: ['FUJIFILM', 'X-T5'] },
        ],
      },
    ],
  },
  {
    slug: 'everyday-home-2026',
    title: 'Everyday at Home',
    subtitle: 'Slow Saturdays, porch light, and the little things we never want to forget.',
    eventDate: '2026-04-18',
    location: 'Little Rock, Arkansas',
    status: 'published',
    accessMode: 'immediate',
    downloadMode: 'full',
    portalSlug: null,
    sets: [
      {
        name: 'Spring',
        photos: [
          { file: 'AB_2031.jpg', orientation: 'portrait', motif: 'window', palette: 'home', title: 'Morning light', takenAt: '2026-04-18T13:00:00Z' },
          { file: 'AB_2036.jpg', orientation: 'landscape', motif: 'hills', palette: 'canopy', takenAt: '2026-04-18T15:30:00Z' },
          { file: 'AB_2040.jpg', orientation: 'portrait', motif: 'portrait', palette: 'home', takenAt: '2026-04-18T16:10:00Z' },
        ],
      },
      {
        name: 'Saturday Mornings',
        photos: [
          { file: 'AB_2104.jpg', orientation: 'landscape', motif: 'table', palette: 'home', caption: 'Pancakes, always pancakes.', takenAt: '2026-04-25T14:00:00Z' },
          { file: 'AB_2110.jpg', orientation: 'portrait', motif: 'window', palette: 'canopy', takenAt: '2026-04-25T14:20:00Z' },
        ],
      },
    ],
  },
  {
    slug: 'autumn-test-draft',
    title: 'Autumn Test (Draft)',
    subtitle: 'Work-in-progress edits — not shared with family yet.',
    eventDate: '2026-10-24',
    location: 'Petit Jean State Park, Arkansas',
    status: 'draft',
    accessMode: 'family',
    downloadMode: 'web',
    portalSlug: null,
    sets: [
      {
        name: '',
        photos: [
          { file: 'PJ_0101.jpg', orientation: 'landscape', motif: 'hills', palette: 'autumn', takenAt: '2026-10-24T21:00:00Z' },
          { file: 'PJ_0107.jpg', orientation: 'portrait', motif: 'portrait', palette: 'autumn', takenAt: '2026-10-24T21:20:00Z' },
          { file: 'PJ_0112.jpg', orientation: 'landscape', motif: 'river', palette: 'autumn', takenAt: '2026-10-24T22:05:00Z' },
        ],
      },
    ],
  },
];

async function renderSampleJpeg(photo: SamplePhoto, seed: number): Promise<string> {
  const [w, h] = photo.orientation === 'portrait' ? [800, 1200] : [1400, 933];
  const svg = artSvg(w, h, photo.motif, PALETTES[photo.palette], seed);
  const [make, model] = photo.camera ?? ['NIKON CORPORATION', 'NIKON Z 6_2'];
  const tmp = path.join(TMP_UPLOAD_DIR, `seed-${crypto.randomUUID()}.jpg`);
  await sharp(Buffer.from(svg))
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .withExif({ IFD0: { Make: make, Model: model, Artist: 'Amber Bond' } })
    .toFile(tmp);
  return tmp;
}

// ---------- Seeding ----------

function seedSiteSettings(): void {
  if (queryOne('SELECT id FROM site_settings WHERE id = 1')) return;
  execute(
    `INSERT INTO site_settings (id, family_name, primary_domain, subtitle, photographer_name, updated_at)
     VALUES (1, ?, ?, ?, ?, ?)`,
    'Bond Family',
    'bondfamilyarkansas.com',
    'Photographs of the Bond family, from the Ozarks to the Delta.',
    'Amber Bond',
    nowIso()
  );
}

function insertUser(email: string, name: string, password: string, role: UserRole, circle: Circle): void {
  execute(
    'INSERT INTO users (email, password_hash, display_name, role, circle, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    email,
    hashPassword(password),
    name,
    role,
    circle,
    nowIso()
  );
}

// Accounts are only ever created on an empty users table, so deleted accounts never come back on restart
function seedUsers(): void {
  const count = Number(queryOne<{ c: number }>('SELECT COUNT(*) AS c FROM users')?.c ?? 0);
  if (count > 0) return;

  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (adminEmail && adminPassword && adminPassword.length >= 8) {
    const name = adminEmail.split('@')[0].replace(/^./, (c) => c.toUpperCase());
    insertUser(adminEmail, name, adminPassword, 'admin', 'immediate');
    console.log(`[seed] Created admin account ${adminEmail} from ADMIN_EMAIL / ADMIN_PASSWORD`);
    return;
  }
  if (adminEmail || adminPassword) {
    console.warn('[seed] ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) must both be set; ignoring them');
  }

  if (process.env.NODE_ENV !== 'production' || process.env.ALLOW_SAMPLE_SEED === 'true') {
    for (const u of SAMPLE_USERS) insertUser(u.email, u.name, SAMPLE_PASSWORD, u.role, u.circle);
    console.log(`[seed] Sample accounts ready. Sign in as amber@bondfamilyarkansas.com / ${SAMPLE_PASSWORD}`);
    return;
  }

  // Production without ADMIN_PASSWORD: never ship the published sample password
  const oneTimePassword = crypto.randomBytes(14).toString('base64url');
  for (const u of SAMPLE_USERS.filter((u) => u.role === 'admin')) {
    insertUser(u.email, u.name, oneTimePassword, 'admin', 'immediate');
  }
  console.log(
    `[seed] Created admin accounts amber@bondfamilyarkansas.com and jimmie@bondfamilyarkansas.com.\n` +
      `[seed] One-time password (shown only once — change it in Studio → Settings): ${oneTimePassword}`
  );
}

function seedPortals(): void {
  for (const p of SAMPLE_PORTALS) {
    if (queryOne('SELECT id FROM personal_portals WHERE slug = ?', p.slug)) continue;
    execute(
      `INSERT INTO personal_portals (slug, display_name, custom_domain, domain_mode, portal_enabled, tagline, bio, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      p.slug,
      p.name,
      p.domain,
      p.mode,
      p.enabled,
      p.tagline,
      p.bio,
      nowIso()
    );
  }
}

function userId(email: string): number | null {
  return queryOne<{ id: number }>('SELECT id FROM users WHERE lower(email) = ?', email)?.id ?? null;
}

async function seedCollections(): Promise<void> {
  const amberId = userId('amber@bondfamilyarkansas.com');
  let seed = 1;

  for (const c of SAMPLE_COLLECTIONS) {
    if (queryOne('SELECT id FROM collections WHERE slug = ?', c.slug)) continue;
    const now = nowIso();
    const collectionId = execute(
      `INSERT INTO collections
         (slug, title, subtitle, event_date, location, status, access_mode, access_pin, download_mode,
          cover_focal_x, cover_focal_y, portal_slug, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      c.slug,
      c.title,
      c.subtitle,
      c.eventDate,
      c.location,
      c.status,
      c.accessMode,
      c.accessPin ?? null,
      c.downloadMode,
      c.focal?.[0] ?? 50,
      c.focal?.[1] ?? 50,
      c.portalSlug,
      amberId,
      now,
      now
    ).lastInsertRowid;

    let coverId: number | null = null;
    for (const [setIndex, set] of c.sets.entries()) {
      const setId = set.name
        ? execute(
            'INSERT INTO gallery_sets (collection_id, name, sort_order, created_at) VALUES (?, ?, ?, ?)',
            collectionId,
            set.name,
            setIndex,
            now
          ).lastInsertRowid
        : null;

      for (const photo of set.photos) {
        const tmp = await renderSampleJpeg(photo, seed++);
        try {
          const media = await processMediaFile(tmp, photo.file);
          const photoId = insertProcessedPhoto(collectionId, setId, media, amberId, {
            title: photo.title ?? '',
            caption: photo.caption ?? '',
            isHidden: photo.hidden ?? false,
          });
          execute(
            "UPDATE photos SET taken_at = ?, lens_model = ?, focal_length = ?, aperture = ?, shutter_speed = ?, iso = ? WHERE id = ?",
            photo.takenAt,
            photo.orientation === 'portrait' ? '85mm f/1.8' : '24-70mm f/2.8',
            photo.orientation === 'portrait' ? '85mm' : '35mm',
            photo.orientation === 'portrait' ? 'f/2.0' : 'f/5.6',
            photo.orientation === 'portrait' ? '1/250s' : '1/500s',
            photo.orientation === 'portrait' ? 200 : 100,
            photoId
          );
          if (!coverId && !photo.hidden && photo.orientation === 'landscape') coverId = photoId;
        } finally {
          await fsp.unlink(tmp).catch(() => {});
        }
      }
    }
    execute('UPDATE collections SET cover_photo_id = ? WHERE id = ?', coverId, collectionId);
  }

  // Portal covers come from publicly visible galleries
  const cover = (slug: string) =>
    queryOne<{ cover_photo_id: number | null }>('SELECT cover_photo_id FROM collections WHERE slug = ?', slug)?.cover_photo_id ?? null;
  execute('UPDATE personal_portals SET cover_photo_id = ? WHERE slug = ? AND cover_photo_id IS NULL', cover('buffalo-river-summer'), 'amber-bond');

  seedEngagement();
}

function seedEngagement(): void {
  const thanksgiving = queryOne<{ id: number }>("SELECT id FROM collections WHERE slug = 'thanksgiving-2026'");
  if (!thanksgiving || queryOne('SELECT id FROM favorites WHERE collection_id = ?', thanksgiving.id)) return;
  const photos = queryAll<{ id: number }>(
    'SELECT id FROM photos WHERE collection_id = ? AND is_hidden = 0 ORDER BY sort_order, id',
    thanksgiving.id
  );
  const jimmie = userId('jimmie@bondfamilyarkansas.com');
  const david = userId('david@bondfamilyarkansas.com');
  const now = nowIso();
  const fav = (photoId: number | undefined, uid: number | null, name: string) => {
    if (!photoId || !uid) return;
    execute(
      'INSERT INTO favorites (collection_id, photo_id, user_id, visitor_name, created_at) VALUES (?, ?, ?, ?, ?)',
      thanksgiving.id,
      photoId,
      uid,
      name,
      now
    );
  };
  fav(photos[0]?.id, jimmie, 'Jimmie Bond');
  fav(photos[3]?.id, jimmie, 'Jimmie Bond');
  fav(photos[3]?.id, david, 'David Bond');

  const comment = (photoId: number | null, uid: number | null, name: string, body: string) =>
    execute(
      'INSERT INTO comments (collection_id, photo_id, user_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      thanksgiving.id,
      photoId,
      uid,
      name,
      body,
      now
    );
  comment(null, jimmie, 'Jimmie Bond', 'These turned out beautiful, Amber. Ordering a print of the table for Mom.');
  comment(photos[3]?.id ?? null, david, 'David Bond', 'Grandma Ruth looks so happy here!');
}

export async function ensureSeeded(): Promise<void> {
  seedSiteSettings();
  const fresh = !queryOne('SELECT id FROM users LIMIT 1');
  seedUsers();
  if (fresh) {
    seedPortals();
    await seedCollections();
    console.log('[seed] Sample galleries ready.');
  }
}

// Wipes galleries + portals (keeping accounts, sessions, and invites) and restores the sample set
export async function resetSampleData(): Promise<void> {
  const photos = queryAll<PhotoRow>('SELECT * FROM photos');
  execute('DELETE FROM collections');
  execute('DELETE FROM personal_portals');
  execute('DELETE FROM pin_unlocks');
  await Promise.all(photos.map((p) => deletePhotoFiles(p)));
  seedSiteSettings();
  seedUsers();
  seedPortals();
  await seedCollections();
}
