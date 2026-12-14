# Remote worker, server groups and branding

Date: 2026-12-13. Status: draft for approval.

## Why

HavenBay runs its whole game stack on one Chronos host, in a Docker network called `haven`:
Velocity proxy (`haven-proxy`, public on 25565), subservers Limbo / Dev / Prod (`haven-limbo`,
`haven-dev`, `haven-prod`, port 25565 inside the network), Postgres (`haven-postgres-db:5432`),
OpenObserve, a Discord bot. Only the proxy, Chronos and OpenObserve are reachable from outside.
Vigil runs on a different host on purpose, so the status page survives when the game host dies.
Vigil today runs every check from its own container, so it cannot see the subservers or Postgres.

Players should see each server (Proxy, Limbo, Dev, Prod) separately on the status page, and the page
should look like HavenBay, not like a generic tool.

## Goals

1. **Remote worker**: a small process inside the `haven` network runs checks for monitors assigned to it
   and reports results to Vigil. Vigil keeps all state, alerting, outages and uptime logic.
2. **Groups on the status page**: monitors can be put in a named group (e.g. "HavenBay Network") and
   ordered; the public page shows one section per group.
3. **Player counts**: per Minecraft monitor, a switch decides whether the public page shows players online / max.
4. **Branding**: name, colours, logo, favicon, links and an optional custom stylesheet, configured by env vars
   plus a mounted folder; applies to the public page and the admin.

## Non-goals

- No parent/child monitors. A down Prod shows only Prod as down; the proxy and others are unaffected (user's rule).
- No admin UI for branding, no uploads (user picked env + mounted folder).
- No multi-region / "check from several workers and vote".
- No Tailscale/VPN. Considered and dropped: a tunnel can route to the `haven` subnet but cannot resolve Docker
  container names, and container IPs change whenever Chronos recreates a container.

## Anti-goals (would be a failure even if it works)

- The worker needing `DATABASE_URL` or `NUXT_ENCRYPTION_KEY`. It gets only a URL and its own token.
- Anything not explicitly public leaking via `/api/status` (config, version, MOTD, worker names, hosts).
- A dead worker or broken link making the status page claim the servers are down, or claim they are up.
- Brand colours replacing the status colours (green/amber/red must stay semantic).

## Approaches considered

| | Approach | Trade-off | Picked |
|---|---|---|---|
| Reach internal services | **Worker container on `haven` network**, pulls its monitors and pushes results over HTTPS | New code (API + worker entry), but resolves Docker names, outbound-only, no VPN | **yes** |
| | Tailscale subnet router | No code, but no Docker DNS; container IPs unstable across recreates | no |
| | Move Vigil onto the game host | No code, but the status page dies with the host | no |
| Branding config | **Env vars + mounted `branding/` folder** | Restart to change; tiny code; matches existing `.env` config | **yes** (user) |
| | Admin Branding page in DB | Live edits, but 3-4x the code (settings table, uploads, storage) | no |
| | Single `theme.json` | Second config mechanism beside `.env` | no |

## Design

### 1. Worker

**Data**
- New model `Worker { id, name, tokenHash (unique), lastSeenAt?, offlineAlerted Boolean @default(false), createdAt }`.
  Token = random 32 bytes, shown once on creation; only its SHA-256 is stored (same pattern as OAuth grants).
- `Monitor.workerId String?` (relation, `onDelete: SetNull`). `null` = Vigil checks it itself (today's behaviour).

**Admin**
- New page `/admin/workers` (editors manage, viewers read): list with name, last seen, monitor count;
  create (shows token + a ready-to-paste compose snippet once), rename, delete (its monitors fall back to `null`,
  i.e. checked by Vigil again). Deleting = revoking.
- Monitor form gets a **Checked from** select: "Vigil" or one of the workers. "Test check" for a monitor assigned
  to a worker is disabled with a note ("runs on the worker; save and watch the result") — Vigil cannot reach the target.

**API** (Bearer `VIGIL_WORKER_TOKEN`, not session auth; only valid on these routes)
- `GET /api/worker/monitors` → enabled monitors with this `workerId`:
  `{ id, type, config, intervalSec, timeoutMs }`. Postgres connection strings are **unsealed** here, so the worker
  never needs the encryption key (TLS protects them in transit). Updates `lastSeenAt`.
- `POST /api/worker/results` → `{ results: [{ monitorId, ok, latencyMs?, message?, meta? }] }`. Rejects monitor ids not
  assigned to this worker. Updates `lastSeenAt`. Each result goes through the **same** recording code as local checks
  (state transition, CheckResult, DailyStat unless in maintenance, outage, alerts). Timestamp = Vigil's receipt time
  (avoids worker clock drift; results are posted right after each check).
- Refactor: split `check()` in `server/plugins/scheduler.ts` into run + `recordResult(monitor, result, at, inMaintenance)`
  in a shared util, used by both the scheduler and the results route. Move `unseal` out of `runCheck`'s Postgres path:
  `runCheck` takes a plain connection string; callers unseal.
- The local scheduler skips monitors with a `workerId`.

**Worker process**
- Same Docker image, different command: `bun .output/worker.mjs`. Built in the Dockerfile with
  `bun build worker/index.ts --target bun --outfile .output/worker.mjs`, importing `server/checks` directly
  (no Nuxt, no Prisma).
- Env: `VIGIL_URL` (e.g. `https://status.havenbay.de`), `VIGIL_WORKER_TOKEN`.
- Loop: fetch monitors every 30 s; schedule each by its interval exactly like the local scheduler (one run at a time per
  monitor, next run planned from the start); post each result as soon as it is done. If a post fails, drop it and log
  (no buffering: a stale result replayed later would be misleading).
- HavenBay deploys it as a Chronos stack on the `haven` network (and on `pg-ed8b7df4-*` networks if needed to reach
  Postgres — currently Postgres is on `haven`, so not needed).

**Worker offline / stale results** (decided after review)
- Liveness comes from **results only**. `lastSeenAt` is updated by `POST /api/worker/results`, not by polling,
  so a worker that polls but can't deliver results counts as offline. (Polling updates a separate `lastPollAt`,
  shown in the admin for debugging.)
- Vigil's scheduler tick: a worker is *offline* when `lastSeenAt` is older than 90 s.
  On going offline: one alert per notifier linked to any of its monitors ("Worker <name> stopped reporting"),
  Discord + Grafana IRM, `alert_uid: vigil-worker-<id>`; set `offlineAlerted`. On the next result: resolved alert, clear flag.
- **Stale is display-only, per monitor.** A monitor (any monitor, worker or local) is *stale* when `lastCheckedAt` is
  older than `3 × intervalSec + 30 s`. The status API and admin show a stale monitor as **No data**. The DB `status`,
  `failStreak` and any open outage are **not touched**: an outage that was open when the worker died stays open
  (and its IRM alert stays firing, which is true: nobody has seen it recover). When results resume, the normal state
  machine continues from the stored status, so a DOWN monitor that comes back OK sends the usual recovery.
  No new outages are opened and nothing is added to uptime while no results arrive (nothing is recorded).
- **Banner:** if any public monitor is stale (and nothing is down), the banner is warning-coloured:
  "Some systems are not reporting". Precedence: down > degraded/not reporting > maintenance > operational.
- Rationale: the worker sees inside the network, Vigil sees from outside. Keep the **Proxy** monitor on Vigil (not the
  worker): if the whole host dies, the proxy goes Down from the outside view, which is the truthful signal players need.

### 2. Groups and order

- `Monitor.group String?` (trimmed, max 80) and `Monitor.position Int @default(0)`.
- Monitor form: **Group** (free text with suggestions from existing groups) and **Position** (number, lower first).
- `/api/status` returns `group` per public monitor. The page renders one section per group, monitors sorted by
  `position` then name; groups ordered by their lowest `position`; monitors without a group last, under no heading
  (if every public monitor is ungrouped, the page looks exactly like today).
- Admin dashboard: same grouping, so editors see what players see.

### 3. Player counts

- `MINECRAFT` config gets `showPlayers: boolean` (default `false`) in `shared/monitor-config.ts`. No migration needed.
- `Monitor.lastMeta Json?`, written with every result (local or worker), so the status API doesn't need a per-monitor query.
- `/api/status` adds `players: { online, max }` only when the monitor is `MINECRAFT`, `showPlayers` is on, and status is `UP`.
  Nothing else from `meta` is exposed.
- Public row: `142 / 500 players` next to the status badge.

### 4. Branding

**Env** (all optional; unset = today's look and name "Vigil"), read via Nuxt public runtime config so no rebuild:

| Variable | Example | Effect |
|---|---|---|
| `NUXT_PUBLIC_BRAND_NAME` | `HavenBay` | Page title ("HavenBay Status"), header text, admin header, `<title>` |
| `NUXT_PUBLIC_BRAND_COLOR_PRIMARY` | `#D6B25E` | `--ui-primary` (buttons, links, focus) |
| `NUXT_PUBLIC_BRAND_COLOR_BACKGROUND` | `#1B3A5C` | `--ui-bg` and derived elevated/border shades |
| `NUXT_PUBLIC_BRAND_COLOR_TEXT` | `#F5F2EA` | `--ui-text` and derived muted/dimmed shades |
| `NUXT_PUBLIC_BRAND_COLOR_MODE` | `dark` | `light` / `dark` / `system` (default `system`). Brand colours, when set, apply in **both** modes (a brand is one look); a forced mode just fixes Nuxt UI's own light/dark styles |
| `NUXT_PUBLIC_BRAND_LINKS` | `Website\|https://havenbay.de,Discord\|https://discord.gg/x` | Links in the public header/footer (https only) |

Colour values are validated (`#rgb`/`#rrggbb`); invalid ones are ignored with a startup warning.
Status colours (success/warning/error/info) are never overridden by brand settings.

**Folder**: mount at `/app/branding` (read-only). Recognised files, all optional:
`logo.svg` or `logo.png` (header, both pages), `favicon.svg` / `favicon.png` / `favicon.ico`, `custom.css`
(loaded after Vigil's CSS on both pages, for anything the variables don't cover). Served at `/branding/<file>` by a
route with a fixed filename allowlist (no path traversal), correct content types, short cache. Vigil checks once at
startup which files exist; restart to pick up changes (same as env).

**HavenBay setup** (documented in README as the example): name `HavenBay`, mode `dark`, background navy `#1B3A5C`,
primary sandgold `#D6B25E`, text warm white `#F5F2EA`, logo = `haven-bay-emblem.svg` (sandgold/white, made for dark
backgrounds) also as favicon.

## Docs to update

README (worker section, groups, players, branding table, compose example with `./branding:/app/branding:ro`),
SPEC.md (worker, offline rule, new fields), `.env.example`, UPGRADING.md (new migration, all additive).

## Tests (one runnable check each, per repo style in `test/`)

- Worker auth: wrong token 401; result for a monitor of another worker rejected.
- `recordResult` transitions identical for local and worker results.
- Offline detection: alert once, resolve once; polling alone doesn't keep a worker online.
- Stale: DOWN monitor with open outage goes stale, then OK result arrives: outage resolved, recovery sent.
- Status API: players only when switch on + UP; no `meta` fields beyond online/max; `group` present.
- Branding route: allowlist rejects `../`, unknown files 404.

## Left to the builder

- Exact derived shades for elevated/border/muted colours from background/text (e.g. `color-mix`).
- Worker log format, retry/backoff on failed polls (keep simple).
- Layout details of group headings and the links row, within the existing page style.
- Whether the compose snippet on worker creation is a code block or a copy button.
