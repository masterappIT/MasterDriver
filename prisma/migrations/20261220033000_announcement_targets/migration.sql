-- 頂部公告與彈窗廣告點擊指向目的地 (2026-12-20)
ALTER TABLE "AppSetting" ADD COLUMN "announcementTarget" TEXT NOT NULL DEFAULT '';
ALTER TABLE "UpdateNotice" ADD COLUMN "targetUrl" TEXT NOT NULL DEFAULT '';
