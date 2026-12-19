-- AlterTable
ALTER TABLE "Session"
  ADD COLUMN "client" TEXT,
  ADD COLUMN "appVersion" TEXT,
  ADD COLUMN "appBuild" INTEGER;

-- CreateIndex
CREATE INDEX "Session_userId_lastSeenAt_idx" ON "Session"("userId", "lastSeenAt");
