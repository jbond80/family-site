# Railway Infrastructure as Code

[`railway.ts`](railway.ts) declares the whole Railway setup for the site: the `family-site` service (Dockerfile build, `/api/health` health check, one replica in `iad`, restart on failure), the 5 GB `bond-family-data` volume at `/data`, and environment variables.

Custom domains are not declared in `railway.ts`: Railway configuration cannot register new custom domains. Add them in the Railway dashboard (service → *Settings → Networking → Custom Domains*, target port `3001`), then run `railway config pull` to import them into `railway.ts`.

## Prerequisites

```bash
npm install                 # installs the `railway` SDK (devDependency) used by railway.ts
railway --version           # Railway CLI >= 5.42.1
railway login
railway link                # select the project with the family-site service and its production environment
```

## Daily workflow

```bash
railway config plan --show-values   # preview what will change
railway config apply                # apply it
```

`npm run typecheck` also checks `railway.ts`.

## First-boot admin credentials

```bash
railway variables set ADMIN_EMAIL=amber@bondfamilyarkansas.com ADMIN_PASSWORD='a-long-private-password'
```

`ADMIN_EMAIL` and `ADMIN_PASSWORD` use `preserve()`, so `railway config apply` keeps the values set on Railway and they are never committed. They are only used while the database has no users; once the admin user exists in SQLite, it is safe to remove them.

## Growing storage

Raise `sizeMB` on the `volume("bond-family-data", ...)` call in `railway.ts` (for example `10240` for 10 GB) and run `railway config apply`. Growing a volume is a non-destructive resize; decreasing it is destructive, so never lower it.

## Optional: GitHub Actions (plan on PR, apply on merge)

Add a Railway project token as the `RAILWAY_TOKEN` repository secret first, then create `.github/workflows/railway-config.yml`:

```yaml
name: Railway config

on:
  pull_request:
    types: [opened, synchronize, reopened, closed]
    paths:
      - ".railway/**"
      - "package.json"
      - "package-lock.json"

permissions:
  contents: read
  pull-requests: write
  actions: read

jobs:
  plan:
    if: github.event.action != 'closed' && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: railwayapp/config@v1
        with:
          command: plan
          railway-token: ${{ secrets.RAILWAY_TOKEN }}

  apply:
    if: github.event.action == 'closed' && github.event.pull_request.merged && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.event.pull_request.merge_commit_sha }}
      - uses: railwayapp/config@v1
        with:
          command: apply
          railway-token: ${{ secrets.RAILWAY_TOKEN }}
```

Pull requests get a plan comment; merging applies exactly that reviewed plan (the action installs the npm dependencies itself, so `railway/iac` resolves).

The workflow is not committed yet so CI keeps passing until the `RAILWAY_TOKEN` secret exists.
