-- AlterTable
ALTER TABLE "AppSetting"
  ADD COLUMN "announcementTextHans" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "announcementOnWeb" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "announcementOnIos" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "announcementOnAndroid" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "announcementOnHant" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "announcementOnHans" BOOLEAN NOT NULL DEFAULT true;
