# Multi-location checks — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Check a monitor from several locations (Vigil and/or workers), with per-location host overrides, and decide its overall state by an All/Any rule.

**Architecture:** A `MonitorLocation` row per (monitor, checker) holds that location's state. Every result updates its location (existing `transition`), then pure `combine` + `overallTransition` derive the monitor's overall state, which drives outages, alerts and uptime as before. `Monitor.workerId` goes away; a migration turns it into one location per monitor.

**Tech Stack:** Nuxt 4, Nuxt UI 4, Prisma 7 + Postgres, Bun, zod 4.

**Spec:** `docs/superpowers/specs/2026-12-14-multi-location-design.md` (builds on `2026-12-13-worker-groups-branding-design.md`).

## Global Constraints

- Down rule enum `DownRule { ALL ANY }`, default `ALL` for new monitors.
- Voting location = `lastCheckedAt` set and not `isStale(lastCheckedAt, intervalSec, now)`. No voters → `UNKNOWN`.
- All: `UP` if any voter UP; `DOWN` if every voter DOWN; else `PENDING`. Any: `DOWN` if any voter DOWN; `PENDING` if any PENDING; else `UP`.
- Overall `DOWN` sticks until combined `UP`. One `down` event on entering DOWN, one `up` event on DOWN → UP. Compare-and-set on monitor status.
- DailyStat sample: All → `r.ok || another voter is UP`; Any → `r.ok`. Single location = today's `r.ok`.
- Monitor `lastMeta` only from ok results; `lastLatencyMs`/`lastMessage` only from results agreeing with the overall status (ok ⇔ UP).
- Overrides: HTTP `url`; SSL/MINECRAFT/TCP/UDP `host` + `port`; PING `host`; POSTGRES none. Type change clears overrides.
- Edits don't recompute state; pause/resume/type change reset every location to `UNKNOWN`, streak 0.
- Existing monitors: exactly one location after migration, behaviour unchanged.
- Max 10 locations per monitor; at most one per checker (Vigil counts as one checker).
- Tests: `bun test test/`; typecheck `bun run typecheck`. Runtime checks need the dev server on port 3000 — **wait for the user's go before starting it.**

## Review Focus

1. Monitor with two locations where one worker dies: its location goes stale and drops out; the monitor stays UP from Vigil, no alert → Task 1 test `combine: stale voter ignored`.
2. Both locations report DOWN at the same moment: exactly one outage and one alert → compare-and-set in Task 3, runtime check in Task 3 step.
3. Override with an HTTP `url` on a TCP monitor (or a `port` on PING) must be rejected, not silently stored → Task 1 test `locationTargetSchema rejects fields of other types`.
4. Monitor edited from 2 locations to 1 (removing the failing one) while DOWN: next result recovers it normally → Task 3 runtime check.
5. Worker deleted that was the only location: monitor falls back to a Vigil location, still checked → Task 3 runtime check.

---

### Task 1: Pure location logic

**Files:** Create `shared/locations.ts`; Test `test/locations.test.ts`

**Interfaces (produced):**
- `type LocState = { status: string, lastCheckedAt: Date | string | null }`
- `combine(rule: 'ALL' | 'ANY', locs: LocState[], intervalSec: number, now: number): 'UP' | 'PENDING' | 'DOWN' | 'UNKNOWN'`
- `overallTransition(prev: string, combined: string): { status: string, event: 'down' | 'up' | null }` — `prev` DOWN and combined not UP → stays DOWN; combined UNKNOWN keeps `prev` (no data is not a state change).
- `uptimeOk(rule: 'ALL' | 'ANY', ok: boolean, otherVoterUp: boolean): boolean`
- `locationTargetSchema(type: MonitorType)`: zod object of the allowed override fields, all optional, `.strict()`; POSTGRES → `z.object({}).strict()`.
- `locationConfig(type: MonitorType, config: Record<string, unknown>, target: Record<string, unknown> | null): Record<string, unknown>` → `{ ...config, ...target }` (only allowed keys).

- [ ] **Step 1: Failing tests:** All truth table: [UP, DOWN] → UP; [DOWN, DOWN] → DOWN; [DOWN, PENDING] → PENDING. Any: [UP, DOWN] → DOWN; [UP, PENDING] → PENDING; [UP, UP] → UP. `combine: stale voter ignored`: All [UP fresh, DOWN stale] → UP and [DOWN fresh, UP stale] → DOWN. Never-checked only → UNKNOWN. `overallTransition`: (UP, DOWN) → DOWN 'down'; (DOWN, PENDING) → DOWN null; (DOWN, UP) → UP 'up'; (UP, UNKNOWN) → UP null; (PENDING, UP) → UP null. `uptimeOk`: ALL false+true → true, ANY false+true → false, ALL false+false → false. `locationTargetSchema rejects fields of other types`: TCP `{ url }` fails, PING `{ port: 1 }` fails, POSTGRES `{ host: 'x' }` fails, MINECRAFT `{ host: 'haven-proxy', port: 25577 }` passes. `locationConfig` merges target over config.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** PASS + typecheck.
- [ ] **Step 5:** Commit `Add pure multi-location vote, transition and override helpers`.

### Task 2: Schema, migration, validation

**Files:** Modify `prisma/schema.prisma`, `shared/monitor-config.ts`, `test/monitor-config.test.ts`; Create migration `prisma/migrations/20261214100000_monitor_locations/migration.sql` (via `prisma migrate diff` from the old schema, then hand-add the data copy and the unique index)

**Interfaces (produced):**
- Prisma: `enum DownRule { ALL ANY }`; `Monitor.downRule DownRule @default(ALL)`, `Monitor.locations MonitorLocation[]`, `Monitor.workerId` removed; `Worker.monitors` → `Worker.locations MonitorLocation[]`.
  `model MonitorLocation { id String @id @default(cuid()); monitorId String (Cascade); workerId String? (Cascade); target Json?; status MonitorStatus @default(UNKNOWN); failStreak Int @default(0); lastCheckedAt DateTime?; lastLatencyMs Int?; lastMessage String?; lastMeta Json?; results CheckResult[]; @@index([workerId]) }`.
  `CheckResult.locationId String?` (relation, `onDelete: SetNull`).
- Migration SQL order: create enum/table/column → `INSERT INTO "MonitorLocation" (id, "monitorId", "workerId", status, "failStreak", "lastCheckedAt", "lastLatencyMs", "lastMessage", "lastMeta") SELECT gen_random_uuid()::text, id, "workerId", status, "failStreak", "lastCheckedAt", "lastLatencyMs", "lastMessage", "lastMeta" FROM "Monitor"` → `UPDATE "Monitor" SET "downRule" = 'ANY'`?? **No:** existing monitors keep the default `ALL` (single location: identical) → `CREATE UNIQUE INDEX "MonitorLocation_monitor_checker_key" ON "MonitorLocation" ("monitorId", COALESCE("workerId", ''))` → drop `Monitor.workerId` FK, index, column.
- zod: `monitorSchema` replaces `workerId` with `downRule: z.enum(['ALL','ANY']).default('ALL')` and `locations: z.array(z.object({ workerId: z.string().max(40).nullable(), target: z.record(z.string(), z.unknown()).nullable().default(null) })).min(1, 'Pick at least one location').max(10).default([{ workerId: null, target: null }])` with a refine `one location per checker`. `monitorDefaults` accordingly.

- [ ] **Step 1: Failing tests** (update `test/monitor-config.test.ts`): `locations default to Vigil only`; `two Vigil locations rejected`; `empty locations rejected`; `downRule defaults to ALL`. Remove the `workerId` assertion from `monitorSchema accepts new fields`.
- [ ] **Step 2:** FAIL. **Step 3:** implement schema + zod; generate migration; `bunx prisma generate`. Typecheck will fail in callers — fixed in Task 3; commit after Task 3's typecheck passes (one commit per task still: Task 2 commit may be made with `--no-verify`-free broken typecheck? **No** — keep Task 2 and Task 3 in one commit boundary: commit at end of Task 3 if typecheck can't pass alone).
- [ ] **Step 4:** `bun test test/` PASS.
- [ ] **Step 5:** `bunx prisma migrate deploy` against dev DB (Docker DB, no app server needed); check every monitor has exactly one location with its old worker.

### Task 3: Recording, scheduling, worker API on locations

**Files:** Modify `server/utils/record.ts`, `server/plugins/scheduler.ts`, `server/api/worker/monitors.get.ts`, `server/api/worker/results.post.ts`, `server/utils/workers.ts` (`workerLimits` via locations), `server/utils/alerts.ts` (`sendWorkerAlert` notifiers via `monitors: { some: { locations: { some: { workerId } } } }`), `server/api/workers/[id].delete.ts`, `server/api/workers/index.get.ts` (count = locations)

**Interfaces:**
- Consumes Task 1 helpers, Task 2 models.
- Produces `recordResult(loc: MonitorLocation & { monitor: Monitor }, r: CheckResult, at: Date, inMaintenance: boolean): Promise<void>`:
  1. location `transition`; CAS `updateMany` on location `{ id, status, failStreak }` + monitor still `enabled` and same `type` (check via the loaded monitor; skip if `count` 0).
  2. `CheckResult` with `locationId`.
  3. reload all locations of the monitor; `combine` → `overallTransition(monitor.status, combined)`.
  4. monitor CAS `updateMany({ where: { id, status: monitor.status, enabled: true, type }, data: { status, lastCheckedAt: at, ...last fields per Global Constraints } })`; if `count` 0 → stop (concurrent result handled it).
  5. DailyStat with `uptimeOk(rule, r.ok, otherVoterUp)`; outage/alerts on event as today; cause = `Down from all N locations — <name>: <message>; …` (All) or `Down from <name>: <message>` (Any).
- Scheduler: `prisma.monitorLocation.findMany({ where: { workerId: null, monitor: { enabled: true } }, include: { monitor: true } })`; key `running`/`nextAt` by location id; config = `locationConfig(type, safe-unsealed config, loc.target)`.
- Worker GET: locations of this worker for enabled monitors; returns `WorkerMonitor` with `id = monitor id`, config merged with target (unchanged API shape).
- Worker POST: loads locations `{ workerId: worker.id, monitorId: { in: ids }, monitor: { enabled: true } }`; `assignedResults` against those monitor ids; `recordResult(loc, …)`.
- Worker delete: in one transaction, for monitors whose only location is this worker, create a Vigil location; then delete the worker.

- [ ] **Step 1:** Implement. **Step 2:** `bun run typecheck` and `bun test test/` PASS.
- [ ] **Step 3: Runtime (after the user frees port 3000):** dev server + worker; monitor with Vigil + worker locations, rule All: stop the target only for the worker (point its override at a dead port) → monitor stays UP, location shows DOWN; point both at dead ports → exactly one outage, one alert row; recover → one up. Delete a worker that was a monitor's only location → monitor gets a Vigil location and keeps being checked.
- [ ] **Step 4:** Commit `Record checks per location and combine them with the down rule` (includes Task 2 files if not yet committed).

### Task 4: Monitor API and form

**Files:** Modify `server/utils/monitors.ts` (`readMonitorInput`: validate worker ids exist, validate each `target` with `locationTargetSchema(type)`; drop targets on type change), `server/api/monitors/index.post.ts` (create locations), `server/api/monitors/[id].put.ts` (sync locations: delete removed, create new, update targets; reset all to UNKNOWN/0 on pause/resume/type change), `server/api/monitors/[id].get.ts` and `index.get.ts` (return `downRule`, `locations: [{ id, workerId, name, target, status (stale → 'UNKNOWN'), lastCheckedAt, lastLatencyMs, lastMessage }]`, drop `workerId`/`workerName`), `server/api/monitors/test.post.ts` (body gains `target`; merged via `locationConfig`), `app/components/MonitorForm.vue`, `app/pages/admin/index.vue`, `app/pages/admin/monitors/[id]/index.vue`

**UI:**
- "Checked from": `USelectMenu` multiple (Vigil + workers), at least one. Under it, per selected location, a compact row: location name + override inputs for the type (placeholders = monitor values). POSTGRES: no override row.
- "Down when" (`USelect`), only with 2+ locations: `All online locations report down (fewer false alarms)` / `Any location reports down`.
- Test check: enabled only if Vigil is selected; sends Vigil's target; note otherwise `Runs on the workers; save and watch the result.`
- Detail page: "Locations" table (name, status badge with No data for stale, last check relative, latency, message).
- Dashboard target line: `<target> · via Vigil + Haven host`.

- [ ] **Step 1:** Implement. **Step 2:** typecheck + tests PASS.
- [ ] **Step 3: Runtime (after go):** create a Minecraft monitor with Vigil (`play.example:25565`) + worker (`haven-proxy:25577`), rule All; reopen edit form: values and overrides persist; switch type → overrides gone.
- [ ] **Step 4:** Commit `Monitor form and API for locations, overrides and the down rule`.

### Task 5: Docs and final verification

**Files:** `README.md` (section "Checking from several locations", HavenBay proxy example), `SPEC.md` (state machine: locations + rule), `UPGRADING.md` (migration converts worker assignment into locations; automatic)

- [ ] **Step 1:** Write docs. **Step 2:** `bun test test/`, `bun run typecheck`, `docker build .` PASS.
- [ ] **Step 3:** Commit `Document multi-location checks`.
