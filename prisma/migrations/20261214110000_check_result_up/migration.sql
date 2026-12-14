-- CheckResult.up: whether a result counts as up for uptime, with the monitor's down rule applied.
-- Older rows (one location each) count as their raw result.
ALTER TABLE "CheckResult" ADD COLUMN "up" BOOLEAN;
UPDATE "CheckResult" SET "up" = "ok";
ALTER TABLE "CheckResult" ALTER COLUMN "up" SET NOT NULL;
