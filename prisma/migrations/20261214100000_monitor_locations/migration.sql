-- Multi-location checks: each monitor gets one location per checker (Vigil = workerId NULL, or a worker).
-- Existing monitors become one location carrying their old checker and state, so they behave exactly as before.

-- CreateEnum
CREATE TYPE "DownRule" AS ENUM ('ALL', 'ANY');

-- CreateTable
CREATE TABLE "MonitorLocation" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "workerId" TEXT,
    "target" JSONB,
    "status" "MonitorStatus" NOT NULL DEFAULT 'UNKNOWN',
    "failStreak" INTEGER NOT NULL DEFAULT 0,
    "lastCheckedAt" TIMESTAMP(3),
    "lastLatencyMs" INTEGER,
    "lastMessage" TEXT,
    "lastMeta" JSONB,

    CONSTRAINT "MonitorLocation_pkey" PRIMARY KEY ("id")
);

-- Copy every monitor's checker and current state into its single location.
INSERT INTO "MonitorLocation" ("id", "monitorId", "workerId", "status", "failStreak", "lastCheckedAt", "lastLatencyMs", "lastMessage", "lastMeta")
SELECT gen_random_uuid()::text, "id", "workerId", "status", "failStreak", "lastCheckedAt", "lastLatencyMs", "lastMessage", "lastMeta"
FROM "Monitor";

-- CreateIndex
CREATE INDEX "MonitorLocation_monitorId_idx" ON "MonitorLocation"("monitorId");
CREATE INDEX "MonitorLocation_workerId_idx" ON "MonitorLocation"("workerId");
-- One location per checker per monitor, Vigil (NULL) included.
CREATE UNIQUE INDEX "MonitorLocation_monitor_checker_key" ON "MonitorLocation" ("monitorId", COALESCE("workerId", ''));

-- AddForeignKey
ALTER TABLE "MonitorLocation" ADD CONSTRAINT "MonitorLocation_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MonitorLocation" ADD CONSTRAINT "MonitorLocation_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CheckResult: which location produced it (NULL for older rows).
ALTER TABLE "CheckResult" ADD COLUMN "locationId" TEXT;
ALTER TABLE "CheckResult" ADD CONSTRAINT "CheckResult_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "MonitorLocation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Monitor: the rule replaces the single checker. Existing monitors keep the default ALL: with one location ALL and ANY are the same.
ALTER TABLE "Monitor" ADD COLUMN "downRule" "DownRule" NOT NULL DEFAULT 'ALL';
ALTER TABLE "Monitor" DROP CONSTRAINT "Monitor_workerId_fkey";
DROP INDEX "Monitor_workerId_idx";
ALTER TABLE "Monitor" DROP COLUMN "workerId";
