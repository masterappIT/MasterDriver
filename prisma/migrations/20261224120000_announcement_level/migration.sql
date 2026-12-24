-- CreateEnum
CREATE TYPE "AnnouncementLevel" AS ENUM ('INFO', 'IMPORTANT', 'URGENT');

-- AlterTable
ALTER TABLE "AppSetting" ADD COLUMN "announcementLevel" "AnnouncementLevel" NOT NULL DEFAULT 'IMPORTANT';
