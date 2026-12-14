-- AlterTable
ALTER TABLE "DailyStat" ADD COLUMN     "playersAvg" INTEGER,
ADD COLUMN     "playersMax" INTEGER,
ADD COLUMN     "playersN" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Monitor" ADD COLUMN     "description" TEXT,
ADD COLUMN     "slow" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "slowMs" INTEGER,
ADD COLUMN     "slowStreak" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "translations" JSONB;

-- CreateTable
CREATE TABLE "SlowPeriod" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "peakMs" INTEGER NOT NULL,
    "alerted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "SlowPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscriber" (
    "id" TEXT NOT NULL,
    "urlHash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "lang" TEXT NOT NULL DEFAULT 'en',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "failures" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Subscriber_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SlowPeriod_monitorId_startedAt_idx" ON "SlowPeriod"("monitorId", "startedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "Subscriber_urlHash_key" ON "Subscriber"("urlHash");

-- AddForeignKey
ALTER TABLE "SlowPeriod" ADD CONSTRAINT "SlowPeriod_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "Monitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;
