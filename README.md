# The Bond Family — Galleries

A private, Pixieset-style photo gallery for **bondfamilyarkansas.com** — Jimmie & Amber Bond and their kids Drewie, Rory and Thompson. Amber delivers collections from Lightroom, Photoshop or Evoto; family members browse, heart favorites, comment and download. Everything runs on one small Node server with the photos and database stored locally in `./data/`.

## Quickstart

```bash
npm install
npm run dev            # API on :3001 + Vite on :5173 (local preview switcher enabled)
```

Open <http://localhost:5173>. `npm run dev` sets `ALLOW_DEMO_SWITCH=true`, so a **Local preview** bar under the header lets you switch between the sample accounts without signing in. The switcher is off by default and always disabled when `NODE_ENV=production`.

Production:

```bash
npm run build && npm start   # serves the built site and API from one process on :3001
```

The server listens on port **3001** by default; override it with `PORT=8080 npm start`.

### First admin account (production)

Accounts are created only when the database has no users yet, so deleted accounts never reappear on restart. For a production install, set your own admin before the first start:

```bash
ADMIN_EMAIL=amber@bondfamilyarkansas.com ADMIN_PASSWORD='a-long-private-password' NODE_ENV=production npm start
```

That creates a single admin (immediate family) account and no sample accounts. `ADMIN_PASSWORD` must be at least 8 characters, and both variables can be removed after the first start. If neither is set in production, the server creates `amber@` and `jimmie@bondfamilyarkansas.com` as admins with a **random one-time password printed once in the server log** — change it right away. The published sample password is never used in production unless you opt in with `ALLOW_SAMPLE_SEED=true`.

**Changing a password:** sign in, open **Studio → Lightroom / Evoto & Settings → Change password**, enter the current password and a new one (8+ characters). Every other device signed in to that account is signed out; the current session stays signed in.

**Rate limits:** sign-in allows 10 failed attempts per email and IP, and gallery PINs 5 wrong guesses per gallery and IP, within 15 minutes; after that the server answers `429` with a `Retry-After` header.

### Storage

- Database: SQLite at `./data/bond-photos.db`
- Media: `./data/media/` (`originals/`, `large/`, `web/`, `thumbs/`); uploads stage in `./data/tmp/` and are cleaned up after processing
- Set `DATA_DIR=/path/to/data` to keep everything somewhere else

### Sample accounts & galleries

On first start the server seeds sample galleries. Outside production (or with `ALLOW_SAMPLE_SEED=true`), and when `ADMIN_EMAIL` / `ADMIN_PASSWORD` are not set, it also creates these accounts, all with the password **`bondfamily2026`**:

| Account | Role | Circle |
| --- | --- | --- |
| `amber@bondfamilyarkansas.com` | admin (Studio) | immediate |
| `jimmie@bondfamilyarkansas.com` | admin (Studio) | immediate |
| `david@bondfamilyarkansas.com` | member | extended |

| Collection | Status | Access | Downloads | Portal |
| --- | --- | --- | --- | --- |
| `thanksgiving-2026` | published | PIN **`1984`** (one photo hidden) | full | — |
| `buffalo-river-summer` | published | anyone with link | full | `amber-bond` (amberbond.com) |
| `everyday-home-2026` | published | immediate family only | full | — |
| `autumn-test-draft` | draft | family | web only | — |

Studio → Settings → **Reset sample data** restores these galleries (accounts are left alone).

### Checks

```bash
npm run typecheck                                  # frontend + server
npm run build && node scripts/verify-e2e.mjs       # end-to-end suite against the production build
```

The E2E suite boots `dist-server/index.js` in production mode (with `ALLOW_SAMPLE_SEED=true`) against a throwaway `DATA_DIR` on port 3456 (`VERIFY_PORT` to change it).

## What's where

| Route | Who | What |
| --- | --- | --- |
| `/` | everyone | Collection grid, filterable by year |
| `/g/:slug` | depends on access mode | Hero cover, Sets, masonry grid, lightbox with EXIF, favorites, comments, `.zip` downloads |
| `/studio` | admin | Collections, Invites, Personal Domains, Lightroom / Evoto & Settings |
| `/p/:slug` | public | A family member's portfolio (only *published* + *Anyone with link* collections) |
| `/login`, `/join/:code` | everyone | Sign in / accept an invite |

**Access modes:** `immediate` (immediate family accounts), `family` (any signed-in family account), `pin` (anyone with the 4-digit PIN), `link` (anyone with the URL — eligible for personal portals). Admins see every collection, including drafts and hidden photos.
**Download modes:** `full` (web + original), `web`, `off`.

## Amber's export workflow (Lightroom · Photoshop · Evoto)

1. **Studio → Lightroom / Evoto & Settings → Download Lightroom preset** and import it into Lightroom Classic. It exports **sRGB, JPEG 90%**, original filenames, EXIF kept.
2. Export one folder per event, with **one subfolder per Set**:

   ```
   Thanksgiving 2026/
     Portraits/    BOND_0101.jpg …
     Dinner/       BOND_0230.jpg …
     Kids Table/   BOND_0311.jpg …
   ```

   Photoshop: *Export As… → JPG 90%, Convert to sRGB*. Evoto: *JPEG, quality 90, sRGB, keep original names*, one subfolder per Set.
3. In the Studio (or the gallery's sticky bar), click **Upload** and **drag the whole folder** in — or use *Choose Export Folder*. Subfolders become Sets automatically (`Thanksgiving 2026/Portraits/` → **Portraits**). Files upload 10 per request, 3 requests at a time.
4. Retouched something? Re-export with the same filenames. With **Replace matching filenames** on (default), the new versions replace the old ones in place — favorites and comments stay attached.
5. Pick a cover, click the cover to set its focal point, hide any outtakes, then **Share** to copy a ready-to-text message with the link (and PIN).

The **Family favorites** panel shows who hearted what; the copy button gives a comma-separated filename list you can paste into Lightroom's Library filter to pull selects for prints.

## Backups

All state lives in `./data/` (`bond-photos.db`, plus original files and generated sizes in `media/`). It is git-ignored. Back it up by copying the folder while the server is stopped, e.g.:

```bash
tar czf bond-gallery-$(date +%F).tgz data/
```

Restoring is the reverse: stop the server, replace `./data/`, start it again.

## Domains

| Domain | Who | Default |
| --- | --- | --- |
| `bondfamilyarkansas.com` (+ `www`) | the whole family | primary site |
| `amberbond.com` | Amber | personal portal |
| `jimmiebond.com` | Jimmie | personal portal |
| `drewiebond.com` | Drewie | **off** until enabled in Studio |
| `rorybond.com` | Rory | **off** until enabled in Studio |
| `thompsonbond.com` | Thompson | **off** until enabled in Studio |

**bondfamilyarkansas.com** — point an A record (and `www`) at the server, put a TLS-terminating reverse proxy in front (see [`Caddyfile.example`](Caddyfile.example), or Railway / Cloudflare below), and set *Primary domain* in Studio → Settings so share links use it. Pages send `noindex, nofollow`.

**Personal domains** — Studio → Personal Domains:

- **Portal** mode serves that person's `/p/:slug` page at the domain root, listing only collections that are *published*, *Anyone with link*, and assigned to their portal slug (set per collection in the Studio).
- **Redirect** mode forwards visitors to the primary domain.

The kids' personal portals (Drewie, Rory, Thompson) stay off by default: nothing is published at their domains until an admin enables the portal in Studio → Personal Domains and assigns collections to it. Until then, point the domains at the server anyway so certificates are ready, or leave them parked.

Add the same DNS record and a matching reverse-proxy entry (already included in `Caddyfile.example`) for each personal domain.

## Deploy

The app is one Node process plus a data directory (SQLite + media). Every option below runs the same Docker image (`node:24-slim` with `ffmpeg` for video posters and HEIC fallback), listens on **3001** (or `$PORT` when set; the Railway config sets it to `3001`), stores everything in `/data`, and answers health checks at `GET /api/health`. Copy [`.env.example`](.env.example) to `.env` for the documented settings.

Keep `COOKIE_SECURE=true` (the image default) whenever the site is served over HTTPS — which is every option here. Set it to `false` only for plain-HTTP testing on your LAN.

### Option 1 — Railway (recommended)

The Railway setup is Infrastructure as Code in [`.railway/railway.ts`](.railway/railway.ts) (using the `railway` TypeScript SDK). It defines the service, its [`Dockerfile`](Dockerfile) build, the `GET /api/health` health check, a single replica in `iad`, restart-on-failure, a 5 GB volume mounted at `/data`, and the environment variables. Custom domains are added in the Railway dashboard and then imported with `railway config pull` (step 4), because Railway configuration cannot register new custom domains.

1. **Link the project** — install the [Railway CLI](https://docs.railway.com/guides/cli) (`>= 5.42.1`), then from the repo:

   ```bash
   npm install
   railway login
   railway link          # pick the project with the family-site service and its production environment
   ```

2. **Plan and apply** — review the changes, then create or update everything in one step:

   ```bash
   railway config plan --show-values
   railway config apply
   ```

   This manages the `family-site` service from `jbond80/family-site` (`main`), builds the `Dockerfile`, health-checks `/api/health`, keeps `replicas: { iad: 1 }` (SQLite lives on the one volume), attaches the 5 GB `/data` volume (the container's entrypoint fixes its ownership on every start), sets `NODE_ENV=production`, `PORT=3001`, `DATA_DIR=/data` and `COOKIE_SECURE=true`. It does not add custom domains (step 4).

3. **Set the first admin account** — before the first boot, in the Railway dashboard (service → *Variables*) or with the CLI:

   ```bash
   railway variables set ADMIN_EMAIL=amber@bondfamilyarkansas.com ADMIN_PASSWORD='a-long-private-password'
   ```

   The password needs 8+ characters. `.railway/railway.ts` marks both with `preserve()`, so `railway config apply` keeps whatever is set on Railway and the secrets never live in git. They are only read when the database has no users, so they are safe to remove after the first boot.

4. **Add custom domains and point DNS at Railway** — in the Railway dashboard, open the `family-site` service → *Settings → Networking → Custom Domains* and add each domain below with target port `3001`. Railway shows the records for each; create the CNAME (plus the TXT verification record if shown; use your DNS provider's CNAME flattening / ALIAS for apex domains) for:
   - `bondfamilyarkansas.com`
   - `www.bondfamilyarkansas.com`
   - `amberbond.com`
   - `jimmiebond.com`
   - `drewiebond.com`
   - `rorybond.com`
   - `thompsonbond.com`

   Railway issues TLS certificates once DNS resolves. Then run `railway config pull` to import the domains into [`.railway/railway.ts`](.railway/railway.ts) so later `railway config apply` runs keep them.

Then set the portal mode for each personal domain in Studio → Personal Domains; the kids' portals stay off until enabled there. As photos grow, raise `sizeMB` in [`.railway/railway.ts`](.railway/railway.ts) and run `railway config apply` again — growing a volume is non-destructive (never shrink it; that is destructive). For backups, enable Railway's volume backups (scheduled and on-demand snapshots in the volume's *Backups* tab), which can be restored in place.

To plan on pull requests and apply on merge with GitHub Actions (`railwayapp/config@v1`), see [`.railway/README.md`](.railway/README.md).

### Option 2 — Docker on a VPS + Caddy

On any Linux server with Docker:

```bash
git clone <this repo> bond-family-photos && cd bond-family-photos
cp .env.example .env          # set ADMIN_EMAIL / ADMIN_PASSWORD
docker compose up -d          # builds the image; data persists in ./data
```

Install [Caddy](https://caddyserver.com/docs/install), copy [`Caddyfile.example`](Caddyfile.example) to `/etc/caddy/Caddyfile`, point every domain's A record at the server, and `sudo systemctl reload caddy`. Caddy fetches and renews HTTPS certificates for all of the domains automatically and proxies them to `localhost:3001`.

Update with `git pull && docker compose up -d --build`. Back up `./data/` as described above.

### Option 3 — Home Mac + Cloudflare Tunnel

Runs on a Mac at home with no open ports or static IP. The domains must use Cloudflare DNS.

1. Start the app — either `docker compose up -d` (Docker Desktop / OrbStack) or natively:

   ```bash
   brew install ffmpeg
   npm ci && npm run build
   ADMIN_EMAIL=amber@bondfamilyarkansas.com ADMIN_PASSWORD='a-long-private-password' \
     COOKIE_SECURE=true NODE_ENV=production npm start
   ```

2. Create the tunnel:

   ```bash
   brew install cloudflared
   cloudflared tunnel login
   cloudflared tunnel create bond-family-photos
   cloudflared tunnel route dns bond-family-photos bondfamilyarkansas.com
   cloudflared tunnel route dns bond-family-photos www.bondfamilyarkansas.com
   # repeat `route dns` for amberbond.com, jimmiebond.com, drewiebond.com, rorybond.com, thompsonbond.com
   ```

3. `~/.cloudflared/config.yml`:

   ```yaml
   tunnel: bond-family-photos
   credentials-file: /Users/<you>/.cloudflared/<tunnel-id>.json
   ingress:
     - service: http://localhost:3001
   ```

4. `cloudflared tunnel run bond-family-photos` to test, then `sudo cloudflared service install` to start it at boot. Turn off sleep in System Settings → Energy so the site stays up.

Cloudflare terminates HTTPS, so keep `COOKIE_SECURE=true`. Very large video uploads may hit Cloudflare's per-request body limit (100 MB on the free plan).

### CI

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every pull request and push to `main`: Node 24, `ffmpeg`, `npm ci`, `npm run typecheck`, `npm run build`, and the end-to-end suite (`node scripts/verify-e2e.mjs`).
