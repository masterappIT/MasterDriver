-- AlterTable
ALTER TABLE "ObservabilityLoadStat" ADD COLUMN "region" TEXT NOT NULL DEFAULT '未知地區';

-- Backfill readable region labels for pre-existing rows
UPDATE "ObservabilityLoadStat"
SET "region" = CASE "area"
  WHEN 'MAINLAND' THEN '中國內地'
  WHEN 'HONG_KONG' THEN '香港'
  WHEN 'MACAU' THEN '澳門'
  WHEN 'OTHER' THEN '其他地區'
  WHEN 'INTERNAL' THEN '本機／內網'
  ELSE '未知地區'
END;

-- Replace primary key to include region
ALTER TABLE "ObservabilityLoadStat" DROP CONSTRAINT "ObservabilityLoadStat_pkey";
ALTER TABLE "ObservabilityLoadStat" ADD CONSTRAINT "ObservabilityLoadStat_pkey" PRIMARY KEY ("day", "area", "region", "client", "page");
