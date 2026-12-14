# Multi-location checks with a down rule

Date: 2026-12-14. Status: draft for approval. Builds on `2026-12-13-worker-groups-branding-design.md` (same branch).

## Why

One network hiccup between one checker and a server should not page anyone or turn the status page red.
HavenBay wants the proxy checked from outside (Vigil) and inside (the worker on the `haven` network), and only
called down when **all** of them agree. Goal named by the user: **avoid false alarms**.

## Goals

1. A monitor can be checked from several **locations**: Vigil itself and/or any number of workers.
2. Per monitor, a **down rule**:
   - **All** (default for new monitors): down only when every *online* location reports down.
   - **Any**: one location reporting down is enough.
3. One outage, one alert, one uptime number per monitor, as today. Per-location detail only in the admin.

## Non-goals

- No quorum numbers ("2 of 3"). Only All / Any (user's two options).
- No per-location uptime bars on the public page.
- No per-location thresholds or intervals: the monitor's interval, timeout and **Down after** apply to every location.

## Anti-goals

- A dead worker making a monitor look down (or keeping it in No data while another location still reports).
- Two alerts for one outage because two locations saw it.
- Existing single-location monitors behaving differently after the upgrade.

## Approaches considered (user picked A)

| | Approach | Trade-off |
|---|---|---|
| **A** | `MonitorLocation` table with per-location state; overall state recomputed from online locations | Migration from `workerId`; clean, fast, vote is a pure function |
| B | No table; rebuild streaks from recent `CheckResult` rows per location | Breaks across retention, pauses, edits; slower |
| C | One monitor per location + aggregate monitor | Duplicated config, split uptime, new monitor kind; most code |

## Design

### Data

- New `MonitorLocation { id, monitorId (cascade), workerId? (null = Vigil; cascade on worker delete), status, failStreak,
  lastCheckedAt?, lastLatencyMs?, lastMessage?, lastMeta? }`, one row per (monitor, checker). Uniqueness including the
  null "Vigil" location is enforced in the migration with a unique index on `("monitorId", COALESCE("workerId", ''))`.
- `Monitor.downRule` enum `ALL | ANY`, default `ALL`.
- `Monitor.workerId` is **removed**. Migration: every monitor gets one location carrying its old `workerId` and its current
  `status`, `failStreak`, `lastCheckedAt`, `lastLatencyMs`, `lastMessage`, `lastMeta`. Existing monitors therefore have one
  location, where All and Any are identical: behaviour unchanged.
- `CheckResult.locationId String?` (null for rows from before the upgrade; set null if a location is removed).
- `Monitor.status`, `failStreak`, `lastCheckedAt`, `lastLatencyMs`, `lastMessage`, `lastMeta` stay and now hold the
  **overall** state / the latest result from any location (so `/api/status`, dashboard and MCP keep working unchanged).
- Deleting a worker deletes its locations. A monitor left with no location is checked by Vigil: the delete route creates a
  Vigil location for it (keeps today's "falls back to Vigil" behaviour).

### Recording a result (local or worker)

1. Load the location (by monitor + checker). Ignore the result if the location doesn't exist or the monitor is disabled,
   retyped meanwhile (today's guard) — this replaces the `workerId` guard.
2. Location transition: the existing `transition(status, failStreak, ok, failThreshold)` on the **location's** state;
   compare-and-set on the location row (as on the monitor today). Write CheckResult with `locationId`.
3. Overall: `combine(rule, locations, now)` (pure, below) over all locations of the monitor, using fresh rows.
4. Overall transition (pure `overallTransition(prev, combined)`):
   - `DOWN` sticks until combined is `UP` (a location climbing back to PENDING doesn't close the outage).
   - Event `down` when combined becomes `DOWN` from anything else; event `up` when `DOWN` → `UP`.
   - Compare-and-set on the monitor's `status` (keeps one outage / one alert when two locations report at once).
5. DailyStat: one sample per recorded result (maintenance excluded as today). **Rule All:** `ok` = this result ok, or
   another voting location is `UP` (a failure only one location sees isn't downtime). **Rule Any:** `ok` = this result ok.
   With one location both equal today's `r.ok`, so existing monitors' uptime is computed exactly as before.
6. Monitor's "last" fields: `lastCheckedAt` = every result. `lastMeta` = only from ok results (a failing location never
   wipes the player count while the monitor is UP). `lastLatencyMs` / `lastMessage` = from the latest result that agrees
   with the overall status (ok while UP, failed while DOWN/PENDING); otherwise unchanged. Per-location values live on
   the location rows.
7. Outage cause / alert text names the locations, e.g. `Down from all 2 locations — Vigil: Timed out after 10000 ms; Haven host: ECONNREFUSED`.

### The vote: `combine(rule, locations, now)`

- **Voting** locations: `lastCheckedAt` not stale (`isStale(lastCheckedAt, intervalSec, now)` — the same rule as today).
  Never-checked and stale locations don't vote. (A dead worker's location goes stale and drops out.)
- No voting location → `UNKNOWN` (shown as No data).
- **All**: `UP` if any voter is `UP`; `DOWN` if every voter is `DOWN`; otherwise `PENDING`.
- **Any**: `DOWN` if any voter is `DOWN`; `PENDING` if any voter is `PENDING`; otherwise `UP`.
- Monitor-level stale (No data on the public page) keeps working: `Monitor.lastCheckedAt` is updated by every location's
  result, so it's stale only when no location reports.

### Scheduling

- Vigil's scheduler checks locations with `workerId = null` of enabled monitors (one run per location at a time, next run
  from the start, as today).
- `GET /api/worker/monitors` returns monitors that have a location for this worker (unchanged shape).
  `POST /api/worker/results` records against (monitor, this worker)'s location; results for monitors without such a
  location are ignored (replaces today's "assigned" check).
- Worker liveness and offline alerts: unchanged. `workerLimits` reads intervals via the worker's locations.
- **Edits don't recompute.** Changing locations or the rule, or deleting a worker, takes effect with the next result
  (at most one interval). No second alerting path. Removing a location deletes its row; on pause, resume or type change
  every location resets to `UNKNOWN` / streak 0 (as the monitor does today).

### Admin UI

- Monitor form: **Checked from** becomes a multi-select (Vigil + workers, at least one, default Vigil).
  **Down when** select, shown only with 2+ locations: "All online locations report down (fewer false alarms)" (default)
  / "Any location reports down". "Test check" runs from Vigil only; disabled with a note when Vigil isn't among the locations.
- **Per-location target override:** under each selected location in the form, optional fields with the monitor's own
  values as placeholders: `url` for HTTP; `host` + `port` for SSL, MINECRAFT, TCP, UDP; `host` for PING. Not for
  POSTGRES (its connection string is a secret; one per monitor). Vigil's location may have one too (uniform rule).
  Changing the monitor type clears all overrides. "Test check" uses the Vigil location's override when it has one.
- Monitor detail page: a "Locations" table: location name, status (with No data for stale), last check, latency, message.
- Dashboard: target line shows the monitor's own target, then `· via Vigil + Haven host` (location names).
- Workers page: monitor count = locations of that worker.

### HavenBay setup (documented as README example)

Proxy: locations Vigil (public address, e.g. `play.havenbay.de:25565`) **and** the worker (`haven-proxy:25577`),
rule **All**. Because each location checks its own host, a location needs its own host/port when inside and outside
addresses differ.

→ **Consequence:** host/port become per-location overrides. `MonitorLocation.target Json?` (optional; same shape as the
type's host/port fields, or `url` for HTTP) overrides the monitor config for that location. Empty = use the monitor's.
(Confirmed by the user 2026-12-14.)

## Tests (pure, per repo convention)

- DailyStat `ok` rule: All + failed result + another voter UP → ok; Any → not ok; single location → `r.ok`.

- `combine`: All/Any truth table incl. stale and never-checked voters, no voters → UNKNOWN.
- `overallTransition`: DOWN sticks through PENDING; single down event; single up event.
- Migration check (manual): existing monitors keep status and keep alerting exactly as before.
- Location target override merges into config (pure helper), never touches secrets.

## Docs

README (multi-location + rule, HavenBay proxy example), SPEC (state machine section), UPGRADING (migration moves
`workerId` into locations; automatic).

## Left to the builder

- Exact migration SQL ordering, index names.
- Layout of the Locations table and the multi-select.
- Wording of the alert cause line beyond the example.
