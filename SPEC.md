# Vigil — uptime monitor

## Stack
- Nuxt 4 + Nuxt UI 4 + Tailwind CSS 4, Bun (package manager + runtime in Docker)
- Prisma + Postgres 18
- Checks run in-process: `server/plugins/scheduler.ts` ticks every second, starts due checks (one at a time per monitor, next run planned from the last start), and deletes CheckResult rows older than 30 days hourly. Single container only.
- Auth: Discord OAuth via `nuxt-auth-utils`.
- Deploy: Docker on a VPS. Image pushed to `ghcr.io/dersimeon/vigil` by GitHub Actions.
  - `docker-compose.dev.yml` — Postgres only; `nuxt dev` runs on the host.
  - `docker-compose.yml` — production: `postgres:18` + app image.

## Users
- Discord login. Only allowlisted Discord user IDs get in (env).
- Roles: `EDITOR` (manage monitors/notifiers) and `VIEWER` (read-only dashboard).
- Public status page at `/` with no login. Shows monitors marked `public`.

## Monitor types
| Type | Up when | Config |
|---|---|---|
| HTTP | status in accepted list, optional keyword present, within timeout | url, method, headers, body, acceptedStatus, keyword, followRedirects, ignoreTls |
| SSL | handshake ok, chain valid, hostname match, expiry > threshold | host, port (443), warnDays (14) |
| POSTGRES | connects and query succeeds | connectionString (encrypted), query (`SELECT 1`) |
| MINECRAFT | Java Server List Ping answers | host, port (25565); records players online/max, version, latency |
| TCP | connect succeeds | host, port |
| UDP | sent payload gets a reply (optionally matching) | host, port, payload (hex/utf8), expect (optional regex/hex) |
| PING | ICMP echo reply | host, count |

Common: interval 15–60 s, timeout, `failThreshold` (consecutive failures before DOWN), enabled, public.
Status page layout: optional `group` (section) and `position` (order). MINECRAFT `showPlayers`: `/api/status` adds `players: { online, max }` (from `lastMeta`) only while UP and not stale.

Per-type config is stored as JSON and validated with zod (`server/checks/config.ts`) on write and before every check; invalid config is a failed check.
PING uses the `ping` binary (in the image). HTTP `ignoreTls` relies on the Bun runtime (dev and prod both run on Bun).

## Locations
- A monitor has 1–10 `MonitorLocation`s: Vigil (`workerId` null) and/or workers, one per checker, each with an optional address override (`target`: `url` for HTTP, `host`/`port` for SSL, MINECRAFT, TCP, UDP, `host` for PING; none for POSTGRES).
- Each location runs the state machine below on its own results. The monitor's state is the vote of its online locations (a result within 3 intervals + 30 s), by `downRule`: ALL = down only when every voter is down (any voter up = up); ANY = one voter down = down. No voters = no change (shown as No data).
- Monitor DOWN holds until the vote says UP: one outage, one alert. Uptime sample per result: ALL counts a failure as up when another voter is up; ANY counts every failure. Monitor `lastMeta` only from successful results.
- Edits take effect with the next result; pause, resume and type changes reset every location.

## State machine
`UP` → failure → `PENDING` (counts consecutive failures) → reaches `failThreshold` → `DOWN` (open Outage, alert FIRING)
`DOWN` → success → `UP` (close Outage, alert RESOLVED)
`PENDING` → success → `UP` (no alert)
Paused monitors are skipped. Alerts fire only when the state changes.
Monitors in an active maintenance window: no alerts, checks not counted in `DailyStat`.

## Workers
- A `Worker` runs checks for monitors with its `workerId` (null = Vigil's own scheduler). Same image, `bun .output/worker.mjs`; env `VIGIL_URL`, `VIGIL_WORKER_TOKEN` only (no DB, no encryption key).
- `GET /api/worker/monitors` (Bearer worker token): enabled monitors of the worker, secrets unsealed; sets `lastPollAt`. Worker polls every 30 s.
- `POST /api/worker/results` `{ results: [{ monitorId, ok, latencyMs?, message?, meta? }] }` (max 100, message ≤ 500, meta ≤ 2 kB): results for monitors not assigned to this worker (or disabled) are ignored; the rest go through `recordResult`, the same code as local checks. Timestamp = receipt time. Sets `lastSeenAt`.
- Offline = no result for 90 s (polling doesn't count). One alert (`alert_uid: vigil-worker-<id>`), resolved by the next result or on deleting the worker.
- Stale (display only, any monitor): no result for `3 × interval + 30 s` → shown as No data (`UNKNOWN`) in `/api/status` and the admin. Stored status and open outages are untouched; when results resume the state machine continues.

## Alerting
- **Discord**: webhook URL, one embed per event (red = down, green = recovered), with cause and duration.
- **Grafana IRM**: Formatted webhook integration URL. POST `{ alert_uid: "vigil-<outageId>", title, state: "alerting"|"ok", message, link_to_upstream_details }`.
  The same `alert_uid` for alerting and ok lets IRM group each outage and auto-resolve it.
- Monitors link to many notifiers (many-to-many).
- A failed notification delivery is logged and does not stop checks.

## Incidents and maintenance
- **Outage**: downtime the scheduler detects (DOWN until UP). Shown to AIs via `get_downtime`.
- **Incident**: a status post on the public page with a timeline of updates (investigating → identified → monitoring → resolved), impact, affected monitors. Open ones plus those resolved in the last 7 days are shown.
- **Maintenance**: a time window with affected monitors. Mutes alerts, excluded from uptime, listed on the public page while active or upcoming.
- Posts can be announced in Discord (to the Discord notifiers of the affected monitors, all Discord notifiers if none). Mentions are always disabled.

## MCP server (`/mcp`)
- Streamable HTTP, stateless, JSON responses. `@modelcontextprotocol/server`.
- Auth: OAuth 2.1, Vigil is its own authorization server (design from Chronos). Dynamic client registration with signed client ids (nothing stored), authorization code + PKCE S256, 60 s in-memory codes, consent page `/oauth/authorize` after Discord login, grant lifetime 1/7/30/90 days, 1 h access tokens, rotating refresh tokens (reuse revokes the grant). Tokens only valid on `/mcp`.
- Permissions follow the user's role, re-read from the allowlist on every request: viewers get read tools, editors also write tools.
- Read: `list_monitors`, `get_downtime`, `list_incidents`, `list_maintenance`. Write: `create_incident`, `update_incident`, `schedule_maintenance`, `update_maintenance`, `end_maintenance` (each with `announce`).

## Branding
- Env `NUXT_PUBLIC_BRAND_*` (name, primary/background/text colour, colour mode, links), parsed by `shared/branding.ts`; invalid values are dropped with a log warning. Applied as Nuxt UI CSS variables in both modes; status colours never change.
- Folder `/app/branding` (`VIGIL_BRANDING_DIR`): `logo.svg|png`, `favicon.svg|png|ico`, `custom.css`, served at `/branding/<file>` from a fixed allowlist. Read once per process: restart to apply.

## Data retention
- `CheckResult` raw rows: kept 30 days (deleted by an hourly cleanup job in the same scheduler).
- `DailyStat` rollup per monitor per day (up/total/avg latency): kept forever and drives the 90-day status bars.

## Secrets
- Postgres connection strings and webhook URLs are encrypted with AES-256-GCM using `NUXT_ENCRYPTION_KEY`; it also signs MCP client ids.
- Env: `DATABASE_URL`, `NUXT_APP_SECRET`, `NUXT_OAUTH_DISCORD_CLIENT_ID`, `NUXT_OAUTH_DISCORD_CLIENT_SECRET`, `NUXT_ENCRYPTION_KEY`, `NUXT_EDITOR_DISCORD_IDS`, `NUXT_VIEWER_DISCORD_IDS`, `NUXT_SITE_URL` (public URL; OAuth issuer).

## Pages
- `/` — public status page (no login)
- `/admin` — dashboard: all monitors, status, latency sparkline, uptime 24h/30d
- `/admin/monitors/new`, `/admin/monitors/[id]` — detail page (latency chart, incidents, recent checks) and edit
- `/admin/notifiers` — manage Discord / Grafana IRM targets, plus a "send test" button
- `/admin/incidents` — post incidents and timeline updates, resolve, reopen, delete (editors); viewers read
- `/admin/maintenance` — schedule windows, edit or end a running one, edit or cancel an upcoming one; ended ones are read-only (editors); viewers read
- `/admin/connections` — AI access: active MCP sign-ins with last use and expiry; revoke takes effect on the next request (own sign-ins for everyone, all for editors)
- `/login` — Discord login (returns to `next`)
- `/oauth/authorize` — MCP consent page (login required)

The admin API and the MCP write tools share one implementation (`server/utils/posts.ts`), so both behave the same, including the optional Discord announcement.

## Out of scope (v1)
Multi-region probes, alert reminders, OAuth client metadata documents (CIMD), DNS/heartbeat monitors, Bedrock.
