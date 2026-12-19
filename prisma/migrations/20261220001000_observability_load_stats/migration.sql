-- End-to-end client load stats (RUM), aggregated per day/area/client/page and retained 30 days.
-- CreateTable
CREATE TABLE "ObservabilityLoadStat" (
    "day" DATE NOT NULL,
    "area" TEXT NOT NULL,
    "client" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "readyCount" INTEGER NOT NULL DEFAULT 0,
    "cachedCount" INTEGER NOT NULL DEFAULT 0,
    "slowCount" INTEGER NOT NULL DEFAULT 0,
    "stalledCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "offlineCount" INTEGER NOT NULL DEFAULT 0,
    "totalBootMs" BIGINT NOT NULL DEFAULT 0,
    "dataCount" INTEGER NOT NULL DEFAULT 0,
    "totalDataMs" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ObservabilityLoadStat_pkey" PRIMARY KEY ("day","area","client","page")
);
