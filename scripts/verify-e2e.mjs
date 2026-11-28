#!/usr/bin/env node
// End-to-end verification for the Bond Family photo gallery.
// Requires a production build: `npm run build && node scripts/verify-e2e.mjs`.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.VERIFY_PORT || '3456';
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'bondfamily2026';
const AMBER = 'amber@bondfamilyarkansas.com';
const DAVID = 'david@bondfamilyarkansas.com';

let passed = 0;
function check(cond, label, detail) {
  if (!cond) {
    const extra = detail === undefined ? '' : `\n    ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 500)}`;
    throw new Error(`FAIL: ${label}${extra}`);
  }
  passed += 1;
  console.log(`  ✓ ${label}`);
}

function section(title) {
  console.log(`\n${title}`);
}

// ---------- HTTP helpers ----------

function cookieHeader(...jars) {
  return jars.filter(Boolean).join('; ');
}

function extractCookie(res, name) {
  const all = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
  const raw = all.find((c) => c.trim().startsWith(`${name}=`));
  return raw ? { pair: raw.split(';')[0].trim(), raw } : null;
}

async function request(method, url, { cookie, json, form, headers = {} } = {}) {
  const init = { method, headers: { ...headers }, redirect: 'manual' };
  if (cookie) init.headers.cookie = cookie;
  if (json !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(json);
  } else if (form) {
    init.body = form;
  }
  const res = await fetch(`${BASE}${url}`, init);
  const buf = Buffer.from(await res.arrayBuffer());
  let body = null;
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    try {
      body = JSON.parse(buf.toString('utf8'));
    } catch {
      body = null;
    }
  }
  return { status: res.status, headers: res.headers, res, buf, body, text: () => buf.toString('utf8') };
}

const get = (url, opts) => request('GET', url, opts);
const post = (url, opts) => request('POST', url, opts);

function rawHostGet(urlPath, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: Number(PORT), path: urlPath, method: 'GET', headers: { Host: host } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let body = null;
        try {
          body = JSON.parse(text);
        } catch {}
        resolve({ status: res.statusCode, body, text });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// ---------- Shape helpers (tolerant of { collections: [...] } vs [...]) ----------

function listOf(body, key) {
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body[key])) return body[key];
  return [];
}

function slugsOf(body) {
  return listOf(body, 'collections').map((c) => c.slug);
}

function galleryCollection(body) {
  return body?.collection ?? body;
}

function galleryPhotos(body) {
  return listOf(body, 'photos');
}

function isZip(r) {
  return (
    r.status === 200 &&
    (r.headers.get('content-type') || '').includes('application/zip') &&
    r.buf.length >= 4 &&
    r.buf[0] === 0x50 &&
    r.buf[1] === 0x4b &&
    r.buf[2] === 0x03 &&
    r.buf[3] === 0x04
  );
}

function countFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) n += countFiles(full);
    else n += 1;
  }
  return n;
}

async function pngBuffer(r, g, b, width = 640, height = 480) {
  return sharp({ create: { width, height, channels: 3, background: { r, g, b } } }).png().toBuffer();
}

function uploadForm(files, setNames, replaceDuplicates = true) {
  const form = new FormData();
  for (const { name, type, data } of files) {
    form.append('files', new Blob([data], { type }), name);
  }
  if (setNames) form.append('setNames', JSON.stringify(setNames));
  form.append('replaceDuplicates', replaceDuplicates ? 'true' : 'false');
  return form;
}

async function login(email) {
  const r = await post('/api/auth/login', { json: { email, password: PASSWORD } });
  const c = extractCookie(r.res, 'bond_session');
  check(r.status === 200, `login ${email} -> 200`, r.body);
  check(c && /httponly/i.test(c.raw), `login ${email} sets HttpOnly bond_session cookie`, c?.raw);
  return c.pair;
}

async function waitForHealth(child, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early with code ${child.exitCode}`);
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('server did not become healthy in time');
}

// ---------- Main ----------

async function main() {
  const entry = path.join(root, 'dist-server', 'index.js');
  if (!fs.existsSync(entry)) {
    throw new Error(`Missing ${path.relative(root, entry)} — run \`npm run build\` first.`);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bond-e2e-'));
  let serverLog = '';
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', entry], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT,
      DATA_DIR: tempDir,
      ALLOW_DEMO_SWITCH: '',
      // The suite signs in as the sample accounts, so opt into them explicitly in production mode
      ALLOW_SAMPLE_SEED: 'true',
      ADMIN_EMAIL: '',
      ADMIN_PASSWORD: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (serverLog += d));
  child.stderr.on('data', (d) => (serverLog += d));

  try {
    await waitForHealth(child);

    // 1. Security headers & production C1 check
    section('1. Security headers & production demo-switch lockdown');
    const health = await get('/api/health');
    check(health.status === 200, 'GET /api/health -> 200');
    check(health.headers.get('x-robots-tag') === 'noindex, nofollow', 'X-Robots-Tag: noindex, nofollow', health.headers.get('x-robots-tag'));
    check(health.headers.get('x-content-type-options') === 'nosniff', 'X-Content-Type-Options: nosniff');
    const me = await get('/api/auth/me');
    check(me.body?.demoSwitchEnabled === false, 'demoSwitchEnabled === false in production', me.body);
    check(Array.isArray(me.body?.demoAccounts) && me.body.demoAccounts.length === 0, 'demoAccounts is empty in production', me.body);
    const demo = await post('/api/auth/demo-switch', { json: { email: AMBER } });
    check(demo.status === 403, 'POST /api/auth/demo-switch -> 403', demo.status);

    // 2. Auth & collection visibility isolation
    section('2. Auth & collection visibility isolation');
    const amber = await login(AMBER);
    const david = await login(DAVID);

    const publicList = await get('/api/collections');
    const publicSlugs = slugsOf(publicList.body);
    check(publicList.status === 200, 'unauthenticated GET /api/collections -> 200');
    check(publicSlugs.includes('thanksgiving-2026'), 'public list includes thanksgiving-2026', publicSlugs);
    check(publicSlugs.includes('buffalo-river-summer'), 'public list includes buffalo-river-summer', publicSlugs);
    check(!publicSlugs.includes('everyday-home-2026'), 'public list excludes everyday-home-2026', publicSlugs);
    check(!publicSlugs.includes('autumn-test-draft'), 'public list excludes autumn-test-draft', publicSlugs);

    check((await get('/api/g/everyday-home-2026')).status === 401, 'everyday-home-2026: unauthenticated -> 401');
    check((await get('/api/g/everyday-home-2026', { cookie: david })).status === 403, 'everyday-home-2026: David (extended) -> 403');
    check((await get('/api/g/everyday-home-2026', { cookie: amber })).status === 200, 'everyday-home-2026: Amber (immediate) -> 200');

    check((await get('/api/g/autumn-test-draft')).status === 404, 'autumn-test-draft: unauthenticated -> 404');
    check((await get('/api/g/autumn-test-draft', { cookie: david })).status === 404, 'autumn-test-draft: David -> 404');
    const draftAmber = await get('/api/g/autumn-test-draft', { cookie: amber });
    check(draftAmber.status === 200, 'autumn-test-draft: Amber (admin) -> 200');

    // 3. PIN-protected gallery & hidden photo protection
    section('3. PIN gallery & hidden photo protection');
    const locked = await get('/api/g/thanksgiving-2026');
    check(locked.status === 200 && locked.body?.locked === true, 'thanksgiving-2026 unauthenticated -> locked: true', locked.body);
    check(galleryPhotos(locked.body).length === 0, 'locked gallery exposes no photos');

    const wrongPin = await post('/api/g/thanksgiving-2026/unlock', { json: { pin: '0000' } });
    check(wrongPin.status === 403, 'wrong PIN -> 403', wrongPin.status);

    const rightPin = await post('/api/g/thanksgiving-2026/unlock', { json: { pin: '1984' } });
    const visitorCookie = extractCookie(rightPin.res, 'bond_visitor');
    check(rightPin.status === 200, 'correct PIN -> 200', rightPin.body);
    check(!!visitorCookie, 'correct PIN sets bond_visitor cookie');
    const visitor = visitorCookie.pair;

    const unlocked = await get('/api/g/thanksgiving-2026', { cookie: visitor });
    const visiblePhotos = galleryPhotos(unlocked.body);
    check(unlocked.status === 200 && unlocked.body?.locked === false, 'unlocked gallery -> locked: false', unlocked.body?.locked);
    check(visiblePhotos.length > 0, `unlocked gallery has photos (${visiblePhotos.length})`);
    check(visiblePhotos.every((p) => p.is_hidden !== 1 && p.is_hidden !== true), 'no hidden photos returned to visitors');

    const withHidden = await get('/api/g/thanksgiving-2026?includeHidden=1', { cookie: amber });
    const hidden = galleryPhotos(withHidden.body).find((p) => p.is_hidden === 1 || p.is_hidden === true);
    check(!!hidden, 'Amber sees the hidden photo with includeHidden=1');
    check(!visiblePhotos.some((p) => p.id === hidden.id), 'hidden photo id absent from visitor list');
    const hiddenAnon = await get(`/api/photos/${hidden.id}/file`);
    check([401, 403].includes(hiddenAnon.status), 'hidden photo file: unauthenticated -> 401/403', hiddenAnon.status);
    const hiddenVisitor = await get(`/api/photos/${hidden.id}/file`, { cookie: visitor });
    check([401, 403].includes(hiddenVisitor.status), 'hidden photo file: PIN visitor -> 401/403', hiddenVisitor.status);
    const hiddenAmber = await get(`/api/photos/${hidden.id}/file`, { cookie: amber });
    check(hiddenAmber.status === 200, 'hidden photo file: Amber -> 200', hiddenAmber.status);

    // 4. Favorites & streaming ZIP downloads
    section('4. Favorites & streaming ZIP downloads');
    const fav = await post('/api/g/thanksgiving-2026/favorites/toggle', {
      cookie: visitor,
      json: { photoId: visiblePhotos[0].id, visitorName: 'Nana Evelyn' },
    });
    check(fav.status === 200 && fav.body?.favorited === true, 'visitor favorite toggle -> favorited: true', fav.body);

    const favZip = await get('/api/g/thanksgiving-2026/download.zip?size=web&scope=favorites', { cookie: visitor });
    check(isZip(favZip), 'favorites web ZIP -> 200 application/zip PK\\x03\\x04', { status: favZip.status, type: favZip.headers.get('content-type') });
    const allZip = await get('/api/g/thanksgiving-2026/download.zip?size=original&scope=all', { cookie: visitor });
    check(isZip(allZip), 'all originals ZIP -> 200 application/zip PK\\x03\\x04', { status: allZip.status, type: allZip.headers.get('content-type') });

    // Web-only download mode must refuse original-size ZIPs.
    const thanksgiving = galleryCollection(withHidden.body);
    const patchWeb = await request('PATCH', `/api/collections/${thanksgiving.id}`, { cookie: amber, json: { download_mode: 'web' } });
    if (patchWeb.status >= 200 && patchWeb.status < 300) {
      try {
        const denied = await get('/api/g/thanksgiving-2026/download.zip?size=original&scope=all', { cookie: visitor });
        check(denied.status === 403, 'download_mode web: original ZIP -> 403 (temporarily patched thanksgiving-2026)', denied.status);
        const webOk = await get('/api/g/thanksgiving-2026/download.zip?size=web&scope=all', { cookie: visitor });
        check(isZip(webOk), 'download_mode web: web ZIP still -> 200');
      } finally {
        await request('PATCH', `/api/collections/${thanksgiving.id}`, { cookie: amber, json: { download_mode: 'full' } });
      }
    } else {
      const draft = galleryCollection(draftAmber.body);
      check(draft?.download_mode === 'web', 'autumn-test-draft has download_mode web', draft?.download_mode);
      const denied = await get('/api/g/autumn-test-draft/download.zip?size=original&scope=all', { cookie: amber });
      check(denied.status === 403, 'download_mode web: original ZIP of autumn-test-draft -> 403', denied.status);
    }

    // 5. Folder->set upload & duplicate re-export replace
    section('5. Lightroom/Evoto folder->set upload & duplicate replace');
    const buffalo = galleryCollection((await get('/api/g/buffalo-river-summer', { cookie: amber })).body);
    const buffaloId = buffalo?.id;
    check(buffaloId !== undefined && buffaloId !== null, 'resolved buffalo-river-summer id', buffalo);

    const firstPng = await pngBuffer(40, 110, 180);
    const up1 = await post(`/api/collections/${buffaloId}/upload`, {
      cookie: amber,
      form: uploadForm([{ name: 'lightroom-shot-01.png', type: 'image/png', data: firstPng }], ['Evoto Edits']),
    });
    const item = up1.body?.items?.[0];
    check(up1.status === 201 && item?.id !== undefined, 'upload lightroom-shot-01.png -> 201 with items[0].id', up1.body);
    check(item.set_name === 'Evoto Edits', 'uploaded photo lands in set "Evoto Edits"', item);

    for (const variant of ['thumb', 'web', 'large', 'original']) {
      const r = await get(`/api/photos/${item.id}/file?variant=${variant}`, { cookie: amber });
      check(r.status === 200 && r.buf.length > 0, `variant=${variant} -> 200`, r.status);
    }
    for (const dir of ['originals', 'thumbs', 'web', 'large']) {
      check(countFiles(path.join(tempDir, 'media', dir)) > 0, `media/${dir} contains files`);
    }

    const heart = await post('/api/g/buffalo-river-summer/favorites/toggle', {
      cookie: amber,
      json: { photoId: item.id, visitorName: 'Amber' },
    });
    check(heart.status === 200 && heart.body?.favorited === true, 'Amber hearts the uploaded photo', heart.body);

    const secondPng = await pngBuffer(200, 90, 30);
    const up2 = await post(`/api/collections/${buffaloId}/upload`, {
      cookie: amber,
      form: uploadForm([{ name: 'lightroom-shot-01.png', type: 'image/png', data: secondPng }], ['Evoto Edits']),
    });
    const replacedItem = up2.body?.items?.[0];
    check(up2.status === 201 && up2.body?.replaced === 1, 're-export with same filename -> 201, replaced === 1', up2.body);
    check(replacedItem?.id === item.id, 'replaced photo keeps the same id', { before: item.id, after: replacedItem?.id });
    let favCount = replacedItem?.favorite_count;
    if (favCount === undefined) {
      const refreshed = galleryPhotos((await get('/api/g/buffalo-river-summer', { cookie: amber })).body);
      favCount = refreshed.find((p) => p.id === item.id)?.favorite_count;
    }
    check(Number(favCount) >= 1, 'favorite preserved after replace (favorite_count >= 1)', favCount);

    // 6. Upload security & cleanup
    section('6. Upload security & temp cleanup');
    const evil = await post(`/api/collections/${buffaloId}/upload`, {
      cookie: amber,
      form: uploadForm([{ name: 'evil.html', type: 'text/html', data: Buffer.from('<script>alert(1)</script>') }]),
    });
    check(evil.status === 400, 'evil.html (text/html) -> 400', evil.status);
    const broken = await post(`/api/collections/${buffaloId}/upload`, {
      cookie: amber,
      form: uploadForm([{ name: 'broken.jpg', type: 'image/jpeg', data: Buffer.from('not really a jpeg at all') }]),
    });
    check(broken.status === 400, 'corrupt broken.jpg -> 400', broken.status);
    check((await get('/api/health')).status === 200, 'server still healthy after corrupt upload');

    const davidUp = await post(`/api/collections/${buffaloId}/upload`, {
      cookie: david,
      form: uploadForm([{ name: 'david.png', type: 'image/png', data: firstPng }]),
    });
    check(davidUp.status === 403, 'David upload -> 403', davidUp.status);
    check(countFiles(path.join(tempDir, 'tmp')) === 0, 'DATA_DIR/tmp has 0 leftover files');

    const sunset = await post(`/api/collections/${buffaloId}/upload`, {
      cookie: amber,
      form: uploadForm([{ name: 'sunset-🌅.png', type: 'image/png', data: await pngBuffer(250, 140, 60) }]),
    });
    const sunsetId = sunset.body?.items?.[0]?.id;
    check(sunset.status === 201 && sunsetId !== undefined, 'upload sunset-🌅.png -> 201', sunset.body);
    const dl = await get(`/api/photos/${sunsetId}/file?download=1`, { cookie: amber });
    const disposition = dl.headers.get('content-disposition') || '';
    check(dl.status === 200, 'download sunset-🌅.png -> 200', dl.status);
    check(disposition.includes("filename*=UTF-8''"), "content-disposition uses filename*=UTF-8''", disposition);

    // 7. Personal domain portal, Lightroom preset & SPA serving
    section('7. Personal domain portal, Lightroom preset & SPA');
    const byHost = await rawHostGet('/api/public/portal-by-host', 'amberbond.com');
    check(
      byHost.status === 200 && byHost.body?.matched === true && byHost.body?.mode === 'portal' && byHost.body?.slug === 'amber-bond',
      'Host: amberbond.com -> portal amber-bond',
      byHost.body ?? byHost.text,
    );

    const portal = await get('/api/public/portal/amber-bond');
    const portalSlugs = slugsOf(portal.body);
    check(portal.status === 200, 'GET /api/public/portal/amber-bond -> 200');
    check(portalSlugs.includes('buffalo-river-summer'), 'portal includes buffalo-river-summer', portalSlugs);
    for (const slug of ['everyday-home-2026', 'thanksgiving-2026', 'autumn-test-draft']) {
      check(!portalSlugs.includes(slug), `portal excludes ${slug}`, portalSlugs);
    }

    const preset = await get('/api/studio/lightroom-preset', { cookie: amber });
    check(preset.status === 200 && /sRGB|LRTemplate/.test(preset.text()), 'Lightroom preset -> 200 with sRGB/LRTemplate', preset.status);

    for (const url of ['/', '/g/buffalo-river-summer']) {
      const page = await get(url);
      check(
        page.status === 200 && (page.headers.get('content-type') || '').includes('text/html') && page.text().includes('<div id="root">'),
        `GET ${url} -> SPA index.html`,
        { status: page.status, type: page.headers.get('content-type') },
      );
    }

    const redirectHost = await rawHostGet('/api/public/portal-by-host', 'jimmiebond.com');
    check(
      redirectHost.body?.mode === 'redirect' && redirectHost.body?.primaryDomain === 'bondfamilyarkansas.com',
      'Host: jimmiebond.com -> redirect with primaryDomain',
      redirectHost.body ?? redirectHost.text,
    );

    // 8. Change password
    section('8. Change password');
    const NEW_PASSWORD = 'river-float-2026!';
    const davidOther = (await post('/api/auth/login', { json: { email: DAVID, password: PASSWORD } })).res;
    const davidOtherCookie = extractCookie(davidOther, 'bond_session').pair;
    const wrongCurrent = await post('/api/auth/change-password', {
      cookie: david,
      json: { currentPassword: 'not-my-password', newPassword: NEW_PASSWORD },
    });
    check([400, 401].includes(wrongCurrent.status), 'wrong current password -> 400/401', wrongCurrent.status);
    const tooShort = await post('/api/auth/change-password', { cookie: david, json: { currentPassword: PASSWORD, newPassword: 'short' } });
    check(tooShort.status === 400, 'new password under 8 characters -> 400', tooShort.status);
    const anonChange = await post('/api/auth/change-password', { json: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD } });
    check(anonChange.status === 401, 'unauthenticated change-password -> 401', anonChange.status);
    const changed = await post('/api/auth/change-password', { cookie: david, json: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD } });
    check(changed.status === 200 && changed.body?.ok === true, 'valid change-password -> 200 { ok: true }', changed.body);
    check((await get('/api/auth/me', { cookie: david })).body?.user?.email === DAVID, 'caller session stays signed in');
    check((await get('/api/auth/me', { cookie: davidOtherCookie })).body?.user === null, 'other sessions for the user are signed out');
    check((await post('/api/auth/login', { json: { email: DAVID, password: PASSWORD } })).status === 401, 'old password no longer signs in');
    const newLogin = await post('/api/auth/login', { json: { email: DAVID, password: NEW_PASSWORD } });
    check(newLogin.status === 200, 'login with new password -> 200', newLogin.body);
    const restored = await post('/api/auth/change-password', {
      cookie: extractCookie(newLogin.res, 'bond_session').pair,
      json: { currentPassword: NEW_PASSWORD, newPassword: PASSWORD },
    });
    check(restored.status === 200, 'restore original password -> 200', restored.body);
    check((await post('/api/auth/login', { json: { email: DAVID, password: PASSWORD } })).status === 200, 'original password signs in again');

    // 9. Cover photo guards
    section('9. Cover photo guards');
    const buffaloView = await get('/api/g/buffalo-river-summer?includeHidden=1', { cookie: amber });
    const oldCoverId = galleryCollection(buffaloView.body)?.cover_photo_id;
    check(!!oldCoverId, 'buffalo-river-summer has a cover photo', galleryCollection(buffaloView.body));
    const coverAnon = await get(`/api/photos/${oldCoverId}/file?variant=web`);
    check(coverAnon.status === 200, 'public cover served anonymously before hiding', coverAnon.status);

    const hideCover = await request('PATCH', `/api/photos/${oldCoverId}`, { cookie: amber, json: { isHidden: true } });
    check(hideCover.status === 200, 'hide the current cover -> 200', hideCover.body);
    const afterHide = galleryCollection((await get('/api/g/buffalo-river-summer?includeHidden=1', { cookie: amber })).body);
    check(afterHide?.cover_photo_id !== oldCoverId, 'hiding the cover reassigns cover_photo_id', afterHide?.cover_photo_id);
    if (afterHide?.cover_photo_id) {
      const newCover = galleryPhotos((await get('/api/g/buffalo-river-summer', { cookie: amber })).body).find(
        (p) => p.id === afterHide.cover_photo_id,
      );
      check(!!newCover, 'new cover is a visible photo', afterHide.cover_photo_id);
    }
    const hiddenCoverAnon = await get(`/api/photos/${oldCoverId}/file?variant=web`);
    check([401, 403, 404].includes(hiddenCoverAnon.status), 'hidden former cover is not served publicly', hiddenCoverAnon.status);
    const hiddenMakeCover = await request('PATCH', `/api/photos/${oldCoverId}`, { cookie: amber, json: { makeCover: true } });
    check(hiddenMakeCover.status === 400, 'makeCover on a hidden photo -> 400', hiddenMakeCover.status);
    const hiddenCoverPatch = await request('PATCH', `/api/collections/${buffaloId}`, { cookie: amber, json: { coverPhotoId: oldCoverId } });
    check(hiddenCoverPatch.status === 400, 'coverPhotoId set to a hidden photo -> 400', hiddenCoverPatch.status);
    await request('PATCH', `/api/photos/${oldCoverId}`, { cookie: amber, json: { isHidden: false, makeCover: true } });
    const backCover = galleryCollection((await get('/api/g/buffalo-river-summer', { cookie: amber })).body);
    check(backCover?.cover_photo_id === oldCoverId, 'unhide + makeCover restores the original cover', backCover?.cover_photo_id);

    // Cover-only grants serve renditions, never originals
    const pinCoverId = galleryCollection(withHidden.body)?.cover_photo_id;
    check(!!pinCoverId, 'thanksgiving-2026 has a cover photo');
    const pinCoverWeb = await get(`/api/photos/${pinCoverId}/file?variant=web`);
    check(
      pinCoverWeb.status === 200 && pinCoverWeb.headers.get('content-type') === 'image/webp',
      'locked PIN gallery cover -> 200 webp rendition',
      { status: pinCoverWeb.status, type: pinCoverWeb.headers.get('content-type') },
    );
    const pinCoverOriginal = await get(`/api/photos/${pinCoverId}/file?variant=original`);
    check([401, 403].includes(pinCoverOriginal.status), 'locked PIN gallery cover original -> 401/403', pinCoverOriginal.status);

    // Portal covers must come from a visible photo in a published link/PIN gallery
    const domains = listOf((await get('/api/studio/domains', { cookie: amber })).body, 'domains');
    const amberPortal = domains.find((d) => d.slug === 'amber-bond');
    const privatePhoto = galleryPhotos((await get('/api/g/everyday-home-2026', { cookie: amber })).body)[0];
    const badPortalCover = await request('PATCH', `/api/studio/domains/${amberPortal.id}`, {
      cookie: amber,
      json: { coverPhotoId: privatePhoto.id },
    });
    check(badPortalCover.status === 400, 'portal cover from an immediate-only gallery -> 400', badPortalCover.status);
    const hiddenPortalCover = await request('PATCH', `/api/studio/domains/${amberPortal.id}`, {
      cookie: amber,
      json: { coverPhotoId: hidden.id },
    });
    check(hiddenPortalCover.status === 400, 'portal cover set to a hidden photo -> 400', hiddenPortalCover.status);
    const goodPortalCover = await request('PATCH', `/api/studio/domains/${amberPortal.id}`, {
      cookie: amber,
      json: { coverPhotoId: oldCoverId },
    });
    check(goodPortalCover.status === 200, 'portal cover from a public gallery -> 200', goodPortalCover.body);

    // 10. Rate limiting (last: it locks this client out of the thanksgiving PIN)
    section('10. PIN & login rate limiting');
    for (let i = 1; i <= 5; i++) {
      const r = await post('/api/g/thanksgiving-2026/unlock', { json: { pin: '0000' } });
      check(r.status === 403, `wrong PIN guess ${i}/5 -> 403`, r.status);
    }
    const pinLimited = await post('/api/g/thanksgiving-2026/unlock', { json: { pin: '0000' } });
    check(pinLimited.status === 429 && Number(pinLimited.headers.get('retry-after')) > 0, '6th wrong PIN -> 429 with Retry-After', {
      status: pinLimited.status,
      retryAfter: pinLimited.headers.get('retry-after'),
    });
    const pinLimitedRight = await post('/api/g/thanksgiving-2026/unlock', { json: { pin: '1984' } });
    check(pinLimitedRight.status === 429, 'correct PIN while limited -> 429', pinLimitedRight.status);

    const ghost = 'nobody@bondfamilyarkansas.com';
    for (let i = 1; i <= 10; i++) {
      const r = await post('/api/auth/login', { json: { email: ghost, password: 'wrong-password' } });
      if (r.status !== 401) check(false, `failed login ${i}/10 -> 401`, r.status);
    }
    check(true, '10 failed logins -> 401');
    const loginLimited = await post('/api/auth/login', { json: { email: ghost, password: 'wrong-password' } });
    check(loginLimited.status === 429 && Number(loginLimited.headers.get('retry-after')) > 0, '11th failed login -> 429 with Retry-After', {
      status: loginLimited.status,
      retryAfter: loginLimited.headers.get('retry-after'),
    });
    check((await post('/api/auth/login', { json: { email: AMBER, password: PASSWORD } })).status === 200, 'other accounts still sign in');

    console.log(`\nAll ${passed} checks passed.`);
  } catch (err) {
    console.error(`\n${err.message}`);
    if (serverLog) console.error(`\n--- server log (tail) ---\n${serverLog.slice(-4000)}`);
    process.exitCode = 1;
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
