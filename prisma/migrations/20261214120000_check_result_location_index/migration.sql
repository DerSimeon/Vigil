-- Lets deleting a location (or a worker) find its check results without scanning the table.
CREATE INDEX "CheckResult_locationId_idx" ON "CheckResult"("locationId");
