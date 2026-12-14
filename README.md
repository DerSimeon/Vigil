# Vigil

Self-hosted uptime monitoring for game servers and web services, with Discord and Grafana IRM alerts, a public status page, and an MCP server so AIs can manage monitors, post incidents and schedule maintenance.

- **Checks:** HTTP(S), SSL certificate expiry, Postgres, Minecraft Java, TCP, UDP and ping, every 15–60 seconds.
- **Alerts:** Discord webhooks and Grafana IRM. One alert per outage, resolved automatically when the monitor recovers.
- **Public status page** at `/`: current status, 90 days of uptime, incidents and maintenance. No login needed.
- **Admin** at `/admin`: Discord login, with editors who can change things and viewers who can only look.
- **Incidents and maintenance:** post incident updates for your players; during maintenance, alerts are muted and checks don't count against uptime.
- **MCP server** at `/mcp`: AI clients sign in through the browser (OAuth) and can read status, set up monitors, post incidents and schedule maintenance.

Runs as one Docker container next to Postgres. Built with Nuxt 4, Nuxt UI, Prisma and Bun.

## Contents

- [Install](#install)
- [Configuration](#configuration)
- [Reverse proxy](#reverse-proxy)
- [First steps](#first-steps)
- [Monitor types](#monitor-types)
- [Alerts](#alerts)
- [Languages](#languages)
- [Workers: checking private networks](#workers-checking-private-networks)
- [Connecting an AI (MCP)](#connecting-an-ai-mcp)
- [Backups](#backups)
- [Development](#development)
- [Limits](#limits)

Upgrading an existing install: see [UPGRADING.md](UPGRADING.md).

## Install

You need a server with Docker (Compose 2.24 or newer), a domain pointing at it, and a Discord account.

**1. Create a Discord application** for the login.

1. Open https://discord.com/developers/applications and choose **New Application**.
2. Under **OAuth2**, copy the **Client ID** and **Client Secret**.
3. Under **OAuth2 → Redirects**, add `https://status.example.com/auth/discord` (your domain).

**2. Get the files** onto the server:

```sh
mkdir vigil && cd vigil
curl -fsSLO https://raw.githubusercontent.com/DerSimeon/Vigil/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/DerSimeon/Vigil/main/.env.example -o .env
```

**3. Fill in `.env`.** Generate the three secrets with `openssl rand -base64 32`, one each:

```sh
NUXT_SITE_URL=https://status.example.com
NUXT_OAUTH_DISCORD_REDIRECT_URL=https://status.example.com/auth/discord
NUXT_APP_SECRET=<random>
NUXT_ENCRYPTION_KEY=<random>
POSTGRES_PASSWORD=<random>
NUXT_OAUTH_DISCORD_CLIENT_ID=<from step 1>
NUXT_OAUTH_DISCORD_CLIENT_SECRET=<from step 1>
NUXT_EDITOR_DISCORD_IDS=<your Discord user ID>
```

Leave `DATABASE_URL` as it is: the compose file replaces it with the address of the bundled database. To find a Discord user ID, turn on **Developer Mode** in Discord's settings, then right-click the user and choose **Copy User ID**.

**4. Start it:**

```sh
docker compose up -d
docker compose ps   # wait until app shows (healthy), about 30 s
```

Vigil now listens on `127.0.0.1:3000`, which is reachable from the server itself only. Put a reverse proxy in front for HTTPS: see [Reverse proxy](#reverse-proxy).

If the image is private (the default for a new GitHub package), run `docker login ghcr.io` first with a GitHub token that has `read:packages`.

## Configuration

All settings are environment variables in `.env`.

| Variable | Required | What it does |
|---|---|---|
| `NUXT_SITE_URL` | yes | Public URL, no trailing slash. Used to sign and check AI sign-ins, and in links in alerts. Must match the address people use. |
| `NUXT_APP_SECRET` | yes | Encrypts login sessions. Changing it logs everyone out. |
| `NUXT_ENCRYPTION_KEY` | yes | Encrypts stored webhook URLs and Postgres connection strings, and signs AI client registrations. **Keep it**: changing it makes those unreadable, and you have to re-enter them. |
| `POSTGRES_PASSWORD` | yes | Password of the bundled Postgres. |
| `NUXT_OAUTH_DISCORD_CLIENT_ID` / `_SECRET` | yes | From your Discord application. |
| `NUXT_OAUTH_DISCORD_REDIRECT_URL` | recommended | `https://<your domain>/auth/discord`. Same as in the Discord portal. Without it, Vigil works it out from the request, which depends on your proxy's headers. |
| `NUXT_EDITOR_DISCORD_IDS` | yes | Comma-separated Discord user IDs who can change everything. |
| `NUXT_VIEWER_DISCORD_IDS` | no | Comma-separated IDs who can look but not change anything. |
| `VIGIL_TAG` | no | Image version, default `latest`. See [UPGRADING.md](UPGRADING.md). |

### Branding

Optional. Without these, Vigil looks as it does out of the box. Changes apply on restart (`docker compose up -d`).

| Variable | Example | What it does |
|---|---|---|
| `NUXT_PUBLIC_BRAND_NAME` | `Acme` | Name in the headers and tab titles ("Acme Status"). |
| `NUXT_PUBLIC_BRAND_COLOR_PRIMARY` | `#D6B25E` | Buttons, links, charts. Set alone, it is darkened in light mode so it stays readable on white. |
| `NUXT_PUBLIC_BRAND_COLOR_BACKGROUND` | `#1B3A5C` | Page background, in both modes. With a text colour too, borders and panels are mixed from both. Leave it out to keep the built-in light and dark palettes. |
| `NUXT_PUBLIC_BRAND_COLOR_TEXT` | `#F5F2EA` | Text colour. |
| `NUXT_PUBLIC_BRAND_COLOR_MODE` | `dark` | `light`, `dark` or `system` (default: the visitor's setting). Brand colours apply in both modes. |
| `NUXT_PUBLIC_BRAND_LINKS` | `Website\|https://example.com,Discord\|https://discord.gg/…` | Links in the status page header: `Label\|https://…`, comma-separated, up to 6. |

Colours are `#rgb` or `#rrggbb`. Invalid values are skipped with a warning in the log. Up/down colours (green, amber, red) never change.

For a logo, favicon or your own CSS, mount a folder at `/app/branding` (uncomment the line in `docker-compose.yml`) with any of: `logo.svg` or `logo.png` (both headers), `favicon.svg`, `favicon.png` or `favicon.ico`, and `custom.css` (loaded last on every page, for anything the variables don't cover).

Example (Acme): navy background, gold buttons, warm white text, always dark, your logo as logo and favicon:

```sh
NUXT_PUBLIC_BRAND_NAME=Acme
NUXT_PUBLIC_BRAND_COLOR_MODE=dark
NUXT_PUBLIC_BRAND_COLOR_BACKGROUND=#1B3A5C
NUXT_PUBLIC_BRAND_COLOR_PRIMARY=#D6B25E
NUXT_PUBLIC_BRAND_COLOR_TEXT=#F5F2EA
NUXT_PUBLIC_BRAND_LINKS=Website|https://example.com
# ./branding/logo.svg and ./branding/favicon.svg: your logo
```

People on neither list can't log in. Changes to the lists apply at someone's next login, and immediately for their AI clients.

## Reverse proxy

Templates are in [`deploy/`](deploy). Each one has setup steps at the top; replace `status.example.com` with your domain.

| Proxy | File | Notes |
|---|---|---|
| Caddy | [`deploy/caddy/Caddyfile`](deploy/caddy/Caddyfile) | Gets HTTPS certificates by itself. The shortest setup. |
| nginx | [`deploy/nginx/vigil.conf`](deploy/nginx/vigil.conf) | Certificates via certbot. |
| Traefik | [`deploy/traefik/docker-compose.traefik.yml`](deploy/traefik/docker-compose.traefik.yml) | For a Traefik already running in Docker. Start Vigil with both compose files. |

Caddy and nginx connect to `127.0.0.1:3000`. Don't publish port 3000 on all interfaces: Docker's published ports bypass firewalls like ufw.

## First steps

1. Open `https://status.example.com/admin` and log in with Discord.
2. **Notifiers:** add a Discord webhook or a Grafana IRM integration (see [Alerts](#alerts)) and press **Send test**.
3. **Monitors → New monitor:** pick a type, fill in the target, and press **Test check** before saving. Choose the notifiers it should alert, and turn on **Show on public status page** for monitors your players should see.
4. Open `https://status.example.com/`. That's the page to share with your players.

**Grouping the status page:** give monitors a **Group** (e.g. "Network") and a **Position** (lower first). Each group gets its own section, in the order of its lowest position; monitors without a group come last. Minecraft monitors have a **Show player count** switch: when on, the page shows players online / max while the server is up.

## Monitor types

Every monitor has an interval (15–60 s), a timeout, and **Down after**: how many failed checks in a row before it counts as down and alerts. While it's failing but below that number, it shows as *pending*.

| Type | Checks | Options |
|---|---|---|
| HTTP(S) | Gets a URL. | Method, headers, body, accepted status codes (e.g. `200-299, 301`), text the response must contain, follow redirects, ignore TLS errors |
| SSL | Connects with TLS and reads the certificate. | Port, warn this many days before expiry (fails from then on) |
| Postgres | Connects and runs a query. | Connection string (stored encrypted), query (default `SELECT 1`) |
| Minecraft (Java) | Server list ping. Shows players online and version. | Port (default 25565) |
| TCP | Opens a connection. | Port |
| UDP | Sends a packet and waits for a reply. | Payload (text or hex), regex the reply must match |
| Ping | ICMP echo. | Number of pings |

UDP has no handshake, so the check only means something if the server answers the payload you send.

## Alerts

Each monitor alerts the notifiers you pick for it, once when it goes down and once when it recovers.

**Discord:** in the channel, open **Settings → Integrations → Webhooks → New Webhook**, copy the URL, and add it as a Discord notifier. Messages never ping roles or `@everyone`.

**Grafana IRM:** in IRM, open **Integrations → New integration → Webhook** (the formatted webhook), copy its URL, and add it as a Grafana IRM notifier. Each outage opens its own alert group, and the recovery resolves it.

Pausing or deleting a monitor that's down sends a "monitoring paused" message and resolves its Grafana IRM alert, so no alert is left open.

Incidents and maintenance can also be announced in Discord: the **Also post to Discord** switch sends them to the Discord notifiers of the affected monitors.

**Slow:** set **Slow above** (milliseconds) on a monitor. After 3 slow checks in a row it is marked slow on the status page and its notifiers get a "slow" alert; one normal check ends it.

### Subscribers

Anyone can get updates in their own Discord: **Get updates** on the status page takes a Discord webhook URL and sends a welcome message to check it. Subscribers get outages of public monitors, incidents and maintenance, in the language they had open. Only Discord webhook URLs are accepted, at most 10 tries per IP an hour; a webhook Discord deletes is dropped automatically, and **Unsubscribe** in the same dialog removes one.

### Status badge

`/badge.svg` is a live badge for READMEs and websites; `/badge.svg?monitor=<id>` shows one public monitor, `&lang=de` its language. **Embed badge** at the bottom of the status page gives the code.

## Languages

The status page, badge and subscriber messages come in English and German, picked from the visitor's browser or the language menu. Each monitor can have a translated name, group and description under **Translations** in its settings; anything left empty shows the English text.

To add a language, add `i18n/<code>.json` (for example `fr.json`) with `"_name": "Français"` and any keys from `i18n/en.json`. Missing keys fall back to English, and the admin form shows translation fields for it automatically. The admin area stays English.

## Workers: checking private networks

Vigil checks everything from its own container. For services it can't reach, such as game servers or a database inside a private Docker network on another host, run a **worker** there. The worker checks the monitors assigned to it and sends the results to Vigil over HTTPS. Vigil still decides up or down, keeps the uptime and sends the alerts.

The worker needs no open port, no VPN, no database and no encryption key: only Vigil's URL and its own token. It runs from the same image as Vigil.

1. **Admin → Workers → New worker.** Copy the token: it is shown only once.
2. Start the worker on the other host, in the network it should check. Template: [`deploy/worker/docker-compose.worker.yml`](deploy/worker/docker-compose.worker.yml).

   ```yaml
   services:
     vigil-worker:
       image: ghcr.io/dersimeon/vigil:latest
       command: ["bun", ".output/worker.mjs"]
       restart: unless-stopped
       healthcheck:
         test: ["CMD", "bun", ".output/worker.mjs", "--healthcheck"]
         interval: 30s
         start_period: 30s
       environment:
         VIGIL_URL: https://status.example.com
         VIGIL_WORKER_TOKEN: vgw_...
       networks: [internal]
   networks:
     internal:
       external: true
       name: my-private-network
   ```

3. In each monitor, add the worker under **Checked from**. Use the names the services have inside that network (e.g. `postgres:5432`, `game-server:25565`).

If no results arrive from a worker for 90 seconds, Vigil sends one "worker stopped reporting" alert to the notifiers of its monitors, and resolves it when results come back. Monitors with no result for 3 intervals plus 30 seconds (from a worker or not) show **No data** on the status page, and the banner says "Some systems are not reporting". Open outages stay open while there's no data: nobody has seen them recover.

Tip: keep the check that players depend on from outside (e.g. the proxy's public address) on Vigil itself. If the whole host goes down, the worker goes silent, but that check turns red.

**Health:** `bun .output/worker.mjs --healthcheck` exits 0 when the worker has reached Vigil in the last 90 seconds, otherwise 1 (with the reason). The template uses it as the container's healthcheck, so `docker ps` shows a worker that can't reach Vigil, or whose token was revoked, as unhealthy. Set the healthcheck in the worker's compose file: the image's built-in one checks the Vigil app and always fails for a worker. The heartbeat is a file in the temp folder; set `VIGIL_WORKER_HEALTH_FILE` to move it.

Deleting a worker revokes its token. Monitors that only it checked are then checked by Vigil again.

### Checking from several locations

A monitor can be checked from Vigil and several workers at once. Pick them all under **Checked from**, then choose **Down when**:

- **All online locations report down** (default): fewer false alarms. One location losing its network doesn't page anyone; the monitor is down only when every location that is still reporting says so. A worker that stopped reporting doesn't vote.
- **Any location reports down**: catches problems only some locations see.

Each location counts its own failures against **Down after**. There is still one outage, one alert and one uptime number per monitor; the monitor page shows each location's own state. When a location reaches the server under a different address, set it per location (host and port, or the URL for HTTP). Postgres monitors use their one connection string everywhere.

Example (Acme proxy): Minecraft monitor on `play.example.com:25565`, checked from **Vigil** (players' view from outside) and from the worker with the address `game-proxy:25577` (inside the Docker network), down when **all** report down. A network problem between Vigil and the host no longer pages anyone, as long as the proxy answers inside.

## Connecting an AI (MCP)

The MCP server is at `https://status.example.com/mcp`. In Claude Code:

```sh
claude mcp add --transport http vigil https://status.example.com/mcp
```

Then run `/mcp`, pick **vigil** and choose **Authenticate**. A browser window opens: log in with Discord and approve. You choose how long the access lasts (1 to 90 days).

The AI gets the same role as the person who approved it:
- **Everyone:** list monitors (and each one's full settings, secrets blanked), workers, alert channels, downtime, incidents and maintenance.
- **Editors also:** create, change and delete monitors; create and update incidents; and schedule, change and end maintenance, optionally announcing in Discord.

**Admin → AI access** lists every connected AI, when it was last used, and a **Revoke** button that cuts it off on its next request. The same command is shown there with the right URL, ready to copy.

## Backups

All data is in the `pgdata` volume. To dump it:

```sh
docker compose exec -T db pg_dump -U vigil vigil | gzip > vigil-$(date +%F).sql.gz
```

To restore, replace the database with the dump (this deletes what's there now):

```sh
docker compose stop app
docker compose exec -T db psql -U vigil -d postgres -c "DROP DATABASE vigil WITH (FORCE)" -c "CREATE DATABASE vigil OWNER vigil"
gunzip -c vigil-2026-12-13.sql.gz | docker compose exec -T db psql -U vigil -q vigil
docker compose start app
```

Back up `.env` as well: without the same `NUXT_ENCRYPTION_KEY`, the stored webhook URLs and connection strings can't be decrypted.

## Development

Needs [Bun](https://bun.sh) 1.4 and Docker.

```sh
cp .env.example .env              # fill in the Discord app, your ID and the two secrets; redirect http://localhost:3000/auth/discord
docker compose -f docker-compose.dev.yml up -d   # Postgres on localhost:5432
bun install
bunx --bun prisma migrate deploy
bun run dev                        # http://localhost:3000
```

| Command | Does |
|---|---|
| `bun run test` | Unit tests |
| `bun run typecheck` | Type check |
| `bunx --bun prisma migrate dev --name <change>` | New migration after editing `prisma/schema.prisma`, then `bunx --bun prisma generate` |
| `bun run build` | Production build into `.output` |

`SPEC.md` describes the design in more detail. CI runs the type check and tests on every push and pull request. Pushing to `main` builds `ghcr.io/dersimeon/vigil:latest`; changes to docs, `deploy/` or the compose files build nothing. Pushing a tag `v1.2.3` publishes `1.2.3` by re-tagging the image `main` already built for that commit.

## Limits

- **One instance.** The checks run inside the app. Two app containers would run every check and send every alert twice.
- **A location only votes while it reports.** A monitor checked only from a worker shows No data while that worker can't reach Vigil. Add Vigil or a second worker as a location to keep a vote.
- **Raw check results are kept 30 days.** Daily uptime totals are kept forever.
- **Ping** needs the container's raw-socket permission, which Docker grants by default. It fails if you drop `NET_RAW`.
