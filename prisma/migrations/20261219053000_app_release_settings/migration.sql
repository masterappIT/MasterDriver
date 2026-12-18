-- App 版本更新提示（Android 與 iOS）(2026-12-19)
-- CreateTable
CREATE TABLE "AppReleaseSetting" (
    "platform" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "latestVersionCode" INTEGER NOT NULL DEFAULT 1,
    "latestVersionName" TEXT NOT NULL DEFAULT '1.0.0',
    "minVersionCode" INTEGER NOT NULL DEFAULT 0,
    "releaseNotes" TEXT NOT NULL DEFAULT '',
    "downloadUrl" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "AppReleaseSetting_pkey" PRIMARY KEY ("platform")
);
