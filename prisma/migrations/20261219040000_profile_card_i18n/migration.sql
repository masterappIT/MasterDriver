-- 名片頁多語言與報價條件 (2026-12-19)
-- AlterTable
ALTER TABLE "ProfilePage" ADD COLUMN     "enName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "enIntro" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "BookingRequest" ADD COLUMN     "locale" TEXT NOT NULL DEFAULT 'zh-Hant',
ADD COLUMN     "quoteTags" TEXT[] DEFAULT ARRAY[]::TEXT[];
