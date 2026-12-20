-- Anti-abuse limits, pool block, profile booking pause, spam marking, and driver blocked passengers.

-- AlterTable: User
ALTER TABLE "User"
  ADD COLUMN "poolBlockedAt" TIMESTAMP(3),
  ADD COLUMN "poolBlockedReason" TEXT;

-- AlterTable: LimitSetting
ALTER TABLE "LimitSetting"
  ADD COLUMN "orderCreatePerMinute" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "orderCreatePerHour" INTEGER NOT NULL DEFAULT 40,
  ADD COLUMN "orderCreatePerDay" INTEGER NOT NULL DEFAULT 150,
  ADD COLUMN "openPoolOrdersPerDriver" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "openDealsPerDriver" INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN "openCarpoolsPerDriver" INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN "releaseLimitPerHour" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "releaseCooldownMinutes" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN "bookingPerPhonePerPagePerDay" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "bookingPerPhonePerDay" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "bookingPendingPerPage" INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN "carpoolSeatPerPhonePerDay" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "carpoolSeatPerIpPerDay" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "carpoolSeatPerDriverPerDay" INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN "crossDriverPagesPerPhone" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "crossDriverPagesPerIp" INTEGER NOT NULL DEFAULT 10;

-- AlterTable: ProfilePage
ALTER TABLE "ProfilePage"
  ADD COLUMN "acceptingBookings" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable: BookingRequest
ALTER TABLE "BookingRequest"
  ADD COLUMN "spamAt" TIMESTAMP(3);

-- CreateTable: DriverBlockedPassenger
CREATE TABLE "DriverBlockedPassenger" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "passengerContact" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DriverBlockedPassenger_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BookingRequest_pageId_status_idx" ON "BookingRequest"("pageId", "status");
CREATE INDEX "BookingRequest_passengerContact_createdAt_idx" ON "BookingRequest"("passengerContact", "createdAt");
CREATE INDEX "CarpoolSeat_passengerContact_createdAt_idx" ON "CarpoolSeat"("passengerContact", "createdAt");
CREATE UNIQUE INDEX "DriverBlockedPassenger_ownerId_passengerContact_key" ON "DriverBlockedPassenger"("ownerId", "passengerContact");
CREATE INDEX "DriverBlockedPassenger_ownerId_createdAt_idx" ON "DriverBlockedPassenger"("ownerId", "createdAt");

-- AddForeignKey
ALTER TABLE "DriverBlockedPassenger"
  ADD CONSTRAINT "DriverBlockedPassenger_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
