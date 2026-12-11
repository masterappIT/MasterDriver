-- Dual-platform App foundation (2026-12-12):
-- 1. APP_REVIEW verification mode & AppReviewLoginSetting for isolated single-number store review sign-in
-- 2. POOL notification group & Order.poolBroadcastAt for 接單池新單 push broadcasts
-- 3. PushPlatform & DevicePushToken tied to Session and User (onDelete: Cascade)

-- AlterEnum
ALTER TYPE "VerificationMode" ADD VALUE 'APP_REVIEW';

-- AlterEnum
ALTER TYPE "NotificationGroup" ADD VALUE 'POOL';

-- CreateEnum
CREATE TYPE "PushPlatform" AS ENUM ('IOS', 'ANDROID');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "poolBroadcastAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "AppReviewLoginSetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "countryCode" TEXT NOT NULL DEFAULT '+86',
    "phone" TEXT NOT NULL DEFAULT '',
    "verificationCodeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "AppReviewLoginSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevicePushToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "platform" "PushPlatform" NOT NULL,
    "token" TEXT NOT NULL,
    "appVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DevicePushToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DevicePushToken_token_key" ON "DevicePushToken"("token");

-- CreateIndex
CREATE INDEX "DevicePushToken_userId_idx" ON "DevicePushToken"("userId");

-- CreateIndex
CREATE INDEX "DevicePushToken_sessionId_idx" ON "DevicePushToken"("sessionId");

-- AddForeignKey
ALTER TABLE "DevicePushToken" ADD CONSTRAINT "DevicePushToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevicePushToken" ADD CONSTRAINT "DevicePushToken_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;
