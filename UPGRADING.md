# Upgrading Vigil

## Normal upgrade

Run these in the folder with `docker-compose.yml` and `.env`:

```sh
# 1. Back up the database (see "Rolling back" for why)
docker compose exec -T db pg_dump -U vigil vigil | gzip > vigil-before-upgrade-$(date +%F).sql.gz

# 2. Get the new image and restart
docker compose pull app
docker compose up -d

# 3. Check it came up
docker compose ps          # app should show (healthy) after about 30 s
docker compose logs app    # look for migration errors
```

Database migrations run by themselves each time the container starts, before the app does. If a migration fails, the app doesn't start on a half-updated database: the container exits and Docker keeps retrying. The error is in `docker compose logs app`.

Checks pause for the few seconds the app is restarting. That gap doesn't count as downtime and sends no alerts.

**Before each upgrade,** read the notes for the versions you're skipping over (below), and compare your `docker-compose.yml` and `.env` with the current [`docker-compose.yml`](docker-compose.yml) and [`.env.example`](.env.example) in the repository. New settings are added there.

## Choosing a version

By default the compose file runs `latest`, which follows the `main` branch. To stay on a fixed version, set `VIGIL_TAG` in `.env`:

| `VIGIL_TAG` | Image |
|---|---|
| `latest` (default) | Newest build of `main` |
| `1.2.0` | A release; built from the Git tag `v1.2.0` |
| `sha-43d14ca` | One exact commit |

Then run `docker compose up -d`; Compose pulls the image if it isn't on the server yet. Pinning a release is the safer choice for a server your players rely on: you upgrade when you decide to, by changing the tag.

## Rolling back

Migrations only go forward. An older image may not start against a database that a newer image has already migrated. To go back, restore the backup taken before the upgrade:

```sh
# 1. Pin the old version in .env, e.g. VIGIL_TAG=1.1.0
# 2. Stop the app and replace the database with the backup
docker compose stop app
docker compose exec -T db psql -U vigil -d postgres -c "DROP DATABASE vigil WITH (FORCE)" -c "CREATE DATABASE vigil OWNER vigil"
gunzip -c vigil-before-upgrade-2026-12-13.sql.gz | docker compose exec -T db psql -U vigil -q vigil
# 3. Start the old version
docker compose up -d
```

Check results, incidents and settings changed after the backup are lost.

If the upgrade added no migrations (the notes say so, or the logs show "No pending migrations to apply"), you can skip the restore and just pin the old tag.

## Upgrading Postgres

The compose file uses `postgres:18`. Minor updates (18.1 to 18.2) only need `docker compose pull db && docker compose up -d`.

A major version (18 to 19) can't read the old data files. Move the data with a dump:

```sh
docker compose exec -T db pg_dump -U vigil vigil | gzip > vigil-pg18.sql.gz
docker compose down
docker volume rm vigil_pgdata      # the name is <folder>_pgdata; check with: docker volume ls
# edit docker-compose.yml: image: postgres:19
docker compose up -d db
gunzip -c vigil-pg18.sql.gz | docker compose exec -T db psql -U vigil -q vigil
docker compose up -d
```

Keep the dump until you've confirmed everything works: removing the volume deletes the old data.

## Changing secrets

| Secret | What happens if you change it |
|---|---|
| `NUXT_APP_SECRET` | Everyone is logged out of the admin. Nothing else. |
| `NUXT_ENCRYPTION_KEY` | Stored webhook URLs and Postgres connection strings can no longer be decrypted: re-enter them on the notifiers and the Postgres monitors. Connected AI clients have to register and sign in again. |
| `POSTGRES_PASSWORD` | Postgres only reads it when the volume is first created. To change it later, change it in the database too: `docker compose exec db psql -U vigil -c "ALTER USER vigil PASSWORD 'new'"`, then update `.env` and run `docker compose up -d`. |
| Discord client secret | Update `.env` and run `docker compose up -d`. |

## Version notes

Steps that a specific version needs beyond the normal upgrade are listed here, newest first.

### 0.4.2 (badge caching)

No database migration. Pull the new image and restart. If a CDN such as Cloudflare sits in front, purge `/badge.svg*` once so old copies go away.

### 0.4.1 (smoother response time chart)

No database migration. Nothing to do: pull the new image and restart.

### 0.4.0 (new status page)

Has a database migration (monitor descriptions, translations, slow limits, subscribers, daily player stats). It runs by itself on start; take the backup in step 1 as usual.

- If you set `NUXT_PUBLIC_BRAND_COLOR_BACKGROUND` and `NUXT_PUBLIC_BRAND_COLOR_TEXT`, the page uses them in both light and dark. To get the new built-in light and dark palettes, keep only `NUXT_PUBLIC_BRAND_COLOR_PRIMARY`.
- Player charts beyond 30 days fill in from the day you upgrade.

### 0.3.0 (monitors over MCP)

No database migration. Nothing to do: pull the new image and restart. Connected AI clients see the new tools on their next request.

### 0.2.2 (MCP sign-in fix)

No database migration. Nothing to do: pull the new image and restart.

### 0.2.1 (worker healthcheck)

No database migration. If you run a worker, add its healthcheck to the worker's compose file, as in [`deploy/worker/docker-compose.worker.yml`](deploy/worker/docker-compose.worker.yml). Without it the worker inherits the app's healthcheck and always shows as unhealthy:

```yaml
    healthcheck:
      test: ["CMD", "bun", ".output/worker.mjs", "--healthcheck"]
      interval: 30s
      start_period: 30s
```

### 0.2.0 (workers, groups, branding, several locations)

Four database migrations; they run by themselves on start. Nothing to do. The second moves each monitor's "checked from" into a location of its own, with its current state: every existing monitor keeps behaving and counting uptime exactly as before. Optional new features: workers (README → Workers), monitor groups and player counts, and branding variables plus a `./branding` volume (compare your `docker-compose.yml` and `.env` with the current ones).

### 0.1.0

First release. Nothing to do.

If you installed from the very first commit: the app port is now bound to `127.0.0.1:3000` instead of all interfaces. Copy the new `ports:` line from [`docker-compose.yml`](docker-compose.yml) and put a reverse proxy in front (see [`deploy/`](deploy)).
