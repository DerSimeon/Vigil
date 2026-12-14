# Remote worker, groups, player counts and branding — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a worker inside a private Docker network run checks for Vigil, show monitors grouped (with optional player counts) on the status page, and make name/colours/logo configurable.

**Architecture:** The worker is the same image started with a different command (`bun .output/worker.mjs`); it pulls its monitors over HTTPS with a bearer token and posts results, which go through the same `recordResult` code as local checks. Staleness ("No data") is computed at read time from `lastCheckedAt`, never written. Branding is env (Nuxt runtime config) plus files in a mounted `/app/branding`, applied through Nuxt UI CSS variables.

**Tech Stack:** Nuxt 4, Nuxt UI 4, Prisma 7 + Postgres, Bun (runtime, `bun test`, `bun build`), zod 4.

**Spec:** `docs/superpowers/specs/2026-12-13-worker-groups-branding-design.md`

## Global Constraints

- Worker needs only `VIGIL_URL` and `VIGIL_WORKER_TOKEN`; it must never import `server/utils/*`, Prisma, or need `DATABASE_URL` / `NUXT_ENCRYPTION_KEY`.
- `/api/status` exposes only: id, name, status (stale → `UNKNOWN`), group, uptime data, inMaintenance, and `players: { online, max }` only when type `MINECRAFT` + `showPlayers` + status `UP` + not stale. Never config, meta, version, worker names or hosts.
- Status colours (success/warning/error/info) are never overridden by brand settings.
- Stale: `lastCheckedAt` older than `3 × intervalSec × 1000 + 30_000` ms. Worker offline: `lastSeenAt` older than `90_000` ms. Liveness (`lastSeenAt`) is updated only by `POST /api/worker/results`.
- Worker offline alert: `alert_uid: vigil-worker-<workerId>`, title `Worker <name> stopped reporting`, sent once; resolved once on the next result.
- Banner precedence: down > degraded / not reporting (warning, text `Some systems are not reporting` when only stale) > maintenance > operational.
- All schema changes additive, one migration. Existing behaviour unchanged when no worker, group, or brand env is set.
- Tests: `bun test test/` (pure functions only, no DB — repo convention). Typecheck: `bun run typecheck`. Both must pass after every task.

## Review Focus

1. A monitor moved between "Vigil" and a worker while the worker still has it cached: results for monitors no longer assigned to that worker (or disabled) must be ignored, not recorded → Task 5 test `assignedResults drops foreign and disabled ids`.
2. A brand env with a bad colour (`navy`, `#12345`) or a non-https link (`javascript:alert(1)`) must be ignored, not rendered → Task 9 tests.
3. Worker dead, proxy (checked by Vigil) up: banner must be amber "Some systems are not reporting", never green → Task 7 test `overallStatus: stale only is warning`.
4. Oversized or malformed worker posts (101 results, 10 kB message, non-object meta) must 422 instead of bloating the DB → Task 5 test `workerResultsSchema limits`.
5. Path traversal / unknown files on `/branding/<file>` (`../.env`, `logo.exe`) must 404 → Task 9 test `brandingFile allowlist`.

---

## File map

| File | Responsibility |
|---|---|
| `prisma/schema.prisma` + new migration | `Worker` model; `Monitor.workerId`, `group`, `position`, `lastMeta` |
| `shared/monitor-config.ts` | new monitor fields + `MINECRAFT.showPlayers` in zod schemas |
| `server/checks/state.ts` | `isStale`, `workerOffline` (pure) |
| `server/checks/index.ts` | `runCheck` stops unsealing (worker-safe) |
| `server/utils/monitors.ts` | `unsealConfig` |
| `server/utils/record.ts` (new) | `recordResult`, `activeMaintenanceIds` (moved from scheduler) |
| `server/utils/workers.ts` (new) | token create/verify, `requireWorker`, `assignedResults` |
| `shared/worker-api.ts` (new) | `workerResultsSchema`, `WorkerMonitor` type (shared by API + worker) |
| `server/api/worker/*.ts` (new) | worker-facing API |
| `server/api/workers/*.ts` (new) | admin CRUD |
| `server/utils/alerts.ts` | `sendWorkerAlert` |
| `worker/index.ts` (new) | worker process |
| `shared/status-view.ts` (new) | `publicMonitor`, `groupMonitors`, `overallStatus` (pure) |
| `shared/branding.ts` (new) | `parseBrand`, `brandingFile` (pure) |
| `server/api/branding.get.ts`, `server/routes/branding/[file].get.ts` (new) | branding endpoints |
| `app/app.vue`, `app/composables/useBrand.ts` (new), `app/layouts/admin.vue`, `app/pages/index.vue` | apply branding + groups |
| `app/pages/admin/workers.vue` (new), `app/components/MonitorForm.vue`, `app/pages/admin/index.vue` | admin UI |

---

### Task 1: Schema and validation

**Files:**
- Modify: `prisma/schema.prisma`, `shared/monitor-config.ts`
- Create: migration via `bunx prisma migrate dev --name worker_groups_branding` (needs `docker compose -f docker-compose.dev.yml up -d`)
- Test: `test/monitor-config.test.ts`

**Interfaces:**
- Produces (Prisma): `model Worker { id String @id @default(cuid()); name String; tokenHash String @unique; lastSeenAt DateTime?; lastPollAt DateTime?; offlineAlerted Boolean @default(false); createdAt DateTime @default(now()); monitors Monitor[] }`.
  `Monitor` gains `workerId String?` (`worker Worker? @relation(fields: [workerId], references: [id], onDelete: SetNull)`, `@@index([workerId])`), `group String?`, `position Int @default(0)`, `lastMeta Json?`.
- Produces (zod): `monitorSchema` gains `workerId: z.string().nullable()`, `group: z.string().trim().max(80).nullable()` (empty string → `null` via transform), `position: z.number().int().min(-1000).max(1000)`. `monitorDefaults` gains `workerId: null, group: null, position: 0`. `configSchemas.MINECRAFT` gains `showPlayers: z.boolean().default(false)`; `configDefaults.MINECRAFT.showPlayers = false`.

- [ ] **Step 1: Write failing tests** in `test/monitor-config.test.ts`:
  - `monitorSchema accepts new fields`: parse `{...monitorDefaults, name: 'Prod', type: 'MINECRAFT', group: '  HavenBay Network ', position: 2, workerId: 'w1'}` → `group === 'HavenBay Network'`, `position === 2`.
  - `empty group becomes null`: `group: ''` → `null`.
  - `group longer than 80 rejected`, `position 1001 rejected`.
  - `MINECRAFT showPlayers defaults to false`: `configSchemas.MINECRAFT.parse({ host: 'haven-prod' }).showPlayers === false`.
- [ ] **Step 2:** `bun test test/monitor-config.test.ts` → FAIL.
- [ ] **Step 3:** Update `prisma/schema.prisma` and `shared/monitor-config.ts` as in Interfaces; run the migrate command; `readMonitorInput` passes the new fields through (if `workerId` is non-null, verify it exists, else 422 `workerId: Unknown worker`).
- [ ] **Step 4:** `bun test test/` and `bun run typecheck` → PASS.
- [ ] **Step 5:** Commit `Add worker, group, position and player-count fields`.

### Task 2: Stale and offline rules

**Files:** Modify `server/checks/state.ts`; Test `test/checks.test.ts`

**Interfaces:**
- Produces: `isStale(lastCheckedAt: Date | string | null, intervalSec: number, now: number): boolean` (null → `false`; a never-checked monitor is already `UNKNOWN`). `workerOffline(lastSeenAt: Date | string | null, now: number): boolean` (null → `false`: a worker that never reported has nothing to resolve). Constants `STALE_GRACE_MS = 30_000`, `WORKER_OFFLINE_MS = 90_000`.

- [ ] **Step 1: Failing tests:** interval 60: checked `now - 209_999` → not stale, `now - 210_001` → stale; null → false. Worker: `now - 89_000` → false, `now - 91_000` → true, null → false.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** Commit `Add stale and worker-offline rules`.

### Task 3: Worker-safe checks and shared result recording

**Files:**
- Modify: `server/checks/index.ts` (postgres runner: use `c.connectionString` as is; remove the `../utils/crypto` import), `server/utils/monitors.ts`, `server/api/monitors/test.post.ts`, `server/plugins/scheduler.ts`
- Create: `server/utils/record.ts`
- Test: `test/checks.test.ts`

**Interfaces:**
- Produces: `unsealConfig(type: string, config: unknown): unknown` in `server/utils/monitors.ts` (POSTGRES → connection string unsealed; others unchanged).
- Produces: `recordResult(m: Monitor, r: CheckResult, at: Date, inMaintenance: boolean): Promise<void>` in `server/utils/record.ts` — the body of today's `check()` after `runCheck`, plus `lastMeta: r.meta ?? null` in the monitor update. Keep the guard `where: { id, enabled: true, type }` and add `workerId: m.workerId` to it (reassigned mid-check = dropped).
- Produces: `activeMaintenanceIds(now: Date): Promise<Set<string>>` in the same file.
- Scheduler: `findMany({ where: { enabled: true, workerId: null } })`; calls `runCheck(type, unsealConfig(type, config), timeoutMs)` then `recordResult`.

- [ ] **Step 1: Failing test** `runCheck POSTGRES takes a plain connection string`: `runCheck('POSTGRES', { connectionString: 'postgresql://x:y@127.0.0.1:1/x', query: 'SELECT 1' }, 1000)` → `ok === false` and `message` does not contain `sealed`.
- [ ] **Step 2:** run → FAIL (`Not a sealed value`).
- [ ] **Step 3:** implement as in Interfaces; `test.post.ts` passes `unsealConfig(type, config)` to `runCheck`.
- [ ] **Step 4:** `bun test test/`, `bun run typecheck` → PASS. Manual: `bun run dev`, a TCP monitor to `localhost:5432` still goes UP; a Postgres monitor with the dev DB still goes UP.
- [ ] **Step 5:** Commit `Share result recording; checks no longer need the encryption key`.

### Task 4: Worker tokens and admin API

**Files:**
- Create: `server/utils/workers.ts`, `server/api/workers/index.get.ts`, `index.post.ts`, `[id].put.ts`, `[id].delete.ts`
- Test: `test/workers.test.ts`

**Interfaces:**
- Produces in `server/utils/workers.ts`:
  - `newWorkerToken(): string` → `'vgw_' + base64url(randomBytes(32))`.
  - `parseBearer(header: string | undefined): string | null` → token after `Bearer ` (case-insensitive scheme), else null.
  - `requireWorker(event: H3Event): Promise<Worker>` → looks up `hashToken(token)` (`server/utils/crypto.ts`); 401 `Invalid worker token` otherwise. Never logs the token.
- Routes: `GET /api/workers` (any session): `[{ id, name, lastSeenAt, lastPollAt, online: !workerOffline(lastSeenAt, now) && lastSeenAt != null, monitorCount }]`. `POST` (editor, body `{ name }` 1–80 chars) → 201 `{ id, token }` (only time the token is returned). `PUT /:id` (editor) rename. `DELETE /:id` (editor) → monitors' `workerId` set null by FK.

- [ ] **Step 1: Failing tests:** `newWorkerToken` starts with `vgw_`, length 47, two calls differ; `parseBearer('Bearer abc') === 'abc'`, `parseBearer('bearer abc') === 'abc'`, `parseBearer('Basic abc') === null`, `parseBearer(undefined) === null`.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS + typecheck.
- [ ] **Step 5:** Commit `Add workers with bearer tokens`.

### Task 5: Worker-facing API and offline alerts

**Files:**
- Create: `shared/worker-api.ts`, `server/api/worker/monitors.get.ts`, `server/api/worker/results.post.ts`
- Modify: `server/utils/workers.ts`, `server/utils/alerts.ts`, `server/plugins/scheduler.ts`
- Test: `test/workers.test.ts`

**Interfaces:**
- Produces in `shared/worker-api.ts`:
  - `type WorkerMonitor = { id: string, type: MonitorType, config: unknown, intervalSec: number, timeoutMs: number }`.
  - `workerResultsSchema = z.object({ results: z.array(z.object({ monitorId: z.string().max(40), ok: z.boolean(), latencyMs: z.number().int().min(0).max(600_000).optional(), message: z.string().max(500).optional(), meta: z.record(z.string(), z.unknown()).optional() })).min(1).max(100) })`; additionally reject when `JSON.stringify(meta).length > 2000`.
- Produces in `server/utils/workers.ts`: `assignedResults<T extends { monitorId: string }>(results: T[], assigned: Set<string>): T[]`.
- Produces in `server/utils/alerts.ts`: `sendWorkerAlert(worker: { id: string, name: string }, kind: 'offline' | 'online'): Promise<void>` — notifiers: enabled, linked to any monitor with this `workerId`. Discord: title `Worker <name> stopped reporting` / `Worker <name> is reporting again`; IRM: `alert_uid: vigil-worker-<id>`, state `alerting` / `ok`. Same error handling as `sendAlerts`.
- `GET /api/worker/monitors`: `requireWorker`; set `lastPollAt`; return `WorkerMonitor[]` of enabled monitors with this `workerId`, config through `unsealConfig`.
- `POST /api/worker/results`: `requireWorker`; parse body (422 via `validationError`); load enabled monitors with this `workerId` and ids in the body; `assignedResults`; for each: `recordResult(m, r, new Date(), maintenanceIds.has(m.id))`; set `lastSeenAt = now`; if `offlineAlerted` → `updateMany({ where: { id, offlineAlerted: true }, data: { offlineAlerted: false } })` and, if count 1, `sendWorkerAlert(w, 'online')`. Returns `{ recorded: number }`.
- Scheduler tick (alongside cleanup): workers with `offlineAlerted: false`, `lastSeenAt` not null, `workerOffline(...)` true → guarded `updateMany` to `true`, then `sendWorkerAlert(w, 'offline')`.

- [ ] **Step 1: Failing tests:** `workerResultsSchema limits` — 101 results rejected, empty array rejected, 501-char message rejected, `meta: 'x'` rejected, meta of 3 kB rejected, one valid result accepted. `assignedResults drops foreign and disabled ids` — `[{monitorId:'a'},{monitorId:'b'}]` with `new Set(['a'])` → only `a`.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS + typecheck.
- [ ] **Step 5:** Manual: create a worker via `curl` with a session cookie or the Task 8 UI later; `curl -H "Authorization: Bearer <token>" localhost:3000/api/worker/monitors` → `[]`; wrong token → 401.
- [ ] **Step 6:** Commit `Add worker API and offline alerts`.

### Task 6: Worker process and packaging

**Files:**
- Create: `worker/index.ts`
- Modify: `Dockerfile` (build stage: after `bun run build`, `bun build worker/index.ts --target bun --outfile .output/worker.mjs`), `package.json` (script `worker: bun worker/index.ts`), `README.md` (new section "Worker: checking private networks"), `SPEC.md` (worker + offline/stale rules)
- Create: `deploy/worker/docker-compose.worker.yml` (service `vigil-worker`, image `ghcr.io/dersimeon/vigil:${VIGIL_TAG:-latest}`, `command: ["bun", ".output/worker.mjs"]`, env `VIGIL_URL`, `VIGIL_WORKER_TOKEN`, `restart: unless-stopped`, external network placeholder `haven`)

**Interfaces:**
- Consumes: `runCheck` (`server/checks`), `WorkerMonitor`, `workerResultsSchema` shape (`shared/worker-api.ts`).
- Behaviour: exit 1 with a clear message if either env is missing or `VIGIL_URL` isn't http(s). Fetch monitors at start and every 30 s (on failure: log one line, keep the last list). Every 1 s: for each monitor not running and due (`nextAt` default 0), mark running, `nextAt = now + intervalSec*1000`, run, POST `{ results: [result] }` immediately; on POST failure log one line and drop. Monitors removed from the list are forgotten. Log lines prefixed `[vigil-worker]`; never print the token.
- Import rule: `worker/index.ts` imports only from `server/checks/*` and `shared/*`.

- [ ] **Step 1:** Write `worker/index.ts`. Verify import rule: `bun build worker/index.ts --target bun --outfile /tmp/w.mjs` succeeds and `grep -c prisma /tmp/w.mjs` → `0`.
- [ ] **Step 2:** Manual end-to-end: dev server running, worker created (token), TCP monitor to `localhost:5432` assigned to it; `VIGIL_URL=http://localhost:3000 VIGIL_WORKER_TOKEN=... bun run worker` → monitor goes UP in admin within one interval; stop worker → after 90 s one offline alert in Discord test notifier; start → one "reporting again".
- [ ] **Step 3:** `docker build .` succeeds; `docker run --rm <img> bun .output/worker.mjs` exits 1 with the missing-env message.
- [ ] **Step 4:** Commit `Add worker process, image entry and docs`.

### Task 7: Public status — groups, players, stale, banner

**Files:**
- Create: `shared/status-view.ts`
- Modify: `server/api/status.get.ts`, `app/pages/index.vue`, `README.md` (groups + player counts), `SPEC.md`
- Test: `test/status-view.test.ts`

**Interfaces:**
- Produces:
  - `publicMonitor(m: { id, name, type, status, group, position, intervalSec, lastCheckedAt, config, lastMeta, dailyStats, inMaintenance }, now: number)` → `{ id, name, status, group, position, dailyStats, inMaintenance, players?: { online: number, max: number } }`; `status` is `'UNKNOWN'` when `isStale`; `players` only per Global Constraints, and only if `lastMeta.playersOnline/playersMax` are numbers.
  - `groupMonitors<T extends { name: string, group: string | null, position: number }>(list: T[]): { group: string | null, monitors: T[] }[]` — monitors by position then name; groups by lowest position, ties by name; `null` group last.
  - `overallStatus(monitors: { status: string, inMaintenance: boolean }[], openImpacts: string[], maintenanceActive: boolean): { color: 'error' | 'warning' | 'info' | 'success' | 'neutral', text: string }` — moves the logic from `index.vue`, adds stale: any `UNKNOWN` (not in maintenance) with nothing worse → `warning`, `Some systems are not reporting`. Keep existing texts.
- `status.get.ts` selects the extra fields and maps through `publicMonitor`. Page renders `groupMonitors(...)` sections (heading only for non-null groups) and `{online} / {max} players` before the badge.

- [ ] **Step 1: Failing tests:** players shown for MINECRAFT+showPlayers+UP; hidden when switch off, DOWN, stale, or type TCP; output keys never include `config`/`lastMeta`/`version`; stale UP → `UNKNOWN`. `groupMonitors`: `[{Limbo,g:'N',p:3},{Proxy,g:'N',p:0},{DB,g:null,p:-5},{Web,g:'Svc',p:1}]` → `[N:[Proxy,Limbo], Svc:[Web], null:[DB]]`. `overallStatus: stale only is warning`; DOWN + stale → error; maintenance only → info; empty → neutral.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS + typecheck; manual: page with no groups looks as before.
- [ ] **Step 5:** Commit `Status page groups, player counts and not-reporting state`.

### Task 8: Admin UI — workers, monitor form, grouped dashboard

**Files:**
- Create: `app/pages/admin/workers.vue`
- Modify: `app/layouts/admin.vue` (nav: `Workers`, `i-lucide-server`, all roles), `app/components/MonitorForm.vue`, `server/api/monitors/[id].get.ts` and `index.get.ts` (return `workerId`, `workerName`, `group`, `position`, `stale`), `app/pages/admin/index.vue`

**Interfaces:**
- Consumes: `/api/workers` (Task 4), `isStale` (Task 2), `groupMonitors` (Task 7).
- Workers page: table name / status (`Online` success, `Offline` error, `Never reported` neutral) / last seen / monitors; editors: create (modal shows token + compose snippet from `deploy/worker/docker-compose.worker.yml` with `VIGIL_URL` = site URL filled in, text `Copy it now: it is not shown again.`), rename, delete (confirm text `Its monitors will be checked by Vigil again.`).
- MonitorForm: `Checked from` select (`Vigil` = null, then workers); `Group` input with datalist of existing groups; `Position` number; MINECRAFT: switch `Show player count on status page`. When `workerId` set: `Test check` disabled, help `Runs on the worker; save and watch the result.`
- Dashboard: grouped with `groupMonitors`, heading per group; stale monitors show badge `No data` instead of status.

- [ ] **Step 1:** Implement. **Step 2:** `bun run typecheck` PASS. **Step 3:** Manual in browser: create worker, assign monitor, set group/position, see grouping; viewer account sees Workers read-only.
- [ ] **Step 4:** Commit `Admin UI for workers, groups and player counts`.

### Task 9: Branding

**Files:**
- Create: `shared/branding.ts`, `server/api/branding.get.ts`, `server/routes/branding/[file].get.ts`, `app/composables/useBrand.ts`
- Modify: `nuxt.config.ts` (`runtimeConfig.public.brand: { name: '', colorPrimary: '', colorBackground: '', colorText: '', colorMode: '', links: '' }`), `app/app.vue`, `app/layouts/admin.vue`, `app/pages/index.vue`, `docker-compose.yml` (commented `# - ./branding:/app/branding:ro`), `.env.example`, `README.md` (branding table + HavenBay example), `UPGRADING.md` (new migration, additive)
- Test: `test/branding.test.ts`

**Interfaces:**
- Produces in `shared/branding.ts`:
  - `type Brand = { name: string, colors: { primary?: string, background?: string, text?: string }, colorMode: 'light' | 'dark' | 'system', links: { label: string, url: string }[] }`.
  - `parseBrand(raw: { name?: string, colorPrimary?: string, colorBackground?: string, colorText?: string, colorMode?: string, links?: string }): { brand: Brand, warnings: string[] }` — name default `Vigil`; colours must match `/^#([0-9a-f]{3}|[0-9a-f]{6})$/i` else dropped + warning; colorMode not in the three → `system`; links `Label|https://…` comma-separated, https only, max 6, label max 40.
  - `BRANDING_FILES = { 'logo.svg': 'image/svg+xml', 'logo.png': 'image/png', 'favicon.svg': 'image/svg+xml', 'favicon.png': 'image/png', 'favicon.ico': 'image/x-icon', 'custom.css': 'text/css' }`; `brandingFile(name: string): string | null` → content type or null.
- `GET /api/branding` (public): `{ ...brand, files: { logo?: string, favicon?: string, css?: boolean } }` (logo/favicon = served path of the first existing file; existence checked once per process from `process.env.VIGIL_BRANDING_DIR ?? '/app/branding'`; warnings logged once at first call).
- `GET /branding/:file`: 404 unless `brandingFile(file)` and the file exists; `cache-control: public, max-age=300`; SVG also `content-security-policy: default-src 'none'; style-src 'unsafe-inline'`.
- `useBrand()`: `useFetch('/api/branding', { key: 'brand' })` returning the object above.
- `app.vue`: `useHead` — `titleTemplate: t => t ? \`${t} · ${name}\` : name`, favicon link, `custom.css` link (last), and a `<style>` setting on `:root, .dark` the variables `--ui-primary`, `--ui-bg`, `--ui-text` plus derived `--ui-bg-muted/elevated/accented`, `--ui-border/-muted/-accented`, `--ui-text-muted/dimmed/toned/highlighted` (derivation via `color-mix` left to builder) for the colours that are set. If `colorMode !== 'system'`, set `useColorMode().preference`.
- Public page title `<name> Status` with logo (height 32) left of it; links row in header. Admin header: logo + name instead of `Vigil`.

- [ ] **Step 1: Failing tests:** `parseBrand({})` → name `Vigil`, no colours, `system`, no links, no warnings. `parseBrand({ colorPrimary: '#D6B25E', colorBackground: 'navy', colorText: '#12345' })` → only primary, 2 warnings. `links: 'Website|https://havenbay.de,Bad|javascript:alert(1),Http|http://x.de'` → one link. `colorMode: 'DARK'` → `dark` (case-insensitive); `colorMode: 'blue'` → `system`. `brandingFile allowlist`: `logo.svg` → `image/svg+xml`; `../.env`, `logo.exe`, `LOGO.SVG`, `` → null.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS + typecheck.
- [ ] **Step 5:** Manual with HavenBay values: copy `F:\Development 2026\Haven-Bay\teaser\logo\haven-bay-emblem.svg` to `./branding/logo.svg` and `./branding/favicon.svg` (dev: `VIGIL_BRANDING_DIR=./branding`), env `NUXT_PUBLIC_BRAND_NAME=HavenBay`, `..._COLOR_MODE=dark`, `..._COLOR_BACKGROUND=#1B3A5C`, `..._COLOR_PRIMARY=#D6B25E`, `..._COLOR_TEXT=#F5F2EA`. Check public page + admin: navy, sandgold buttons, warm-white text, status badges still green/amber/red, text contrast readable (muted text ≥ 4.5:1 on navy). Unset all → looks exactly like before. Add `branding/` to `.gitignore`.
- [ ] **Step 6:** Commit `Configurable branding via env and mounted folder`.

### Task 10: Final verification

- [ ] `bun test test/` PASS, `bun run typecheck` PASS, `docker build .` PASS.
- [ ] Spec walk-through: every Goals bullet and the Docs list of the spec ticked.
- [ ] Commit any doc fixes.
