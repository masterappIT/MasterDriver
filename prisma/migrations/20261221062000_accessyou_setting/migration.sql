-- AlterEnum
ALTER TYPE "SmsProviderKind" ADD VALUE 'ACCESSYOU';

-- CreateEnum
CREATE TYPE "AccessYouMode" AS ENUM ('VERCODE', 'OTP_TEMPLATE');

-- CreateTable
CREATE TABLE "AccessYouSetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "mode" "AccessYouMode" NOT NULL DEFAULT 'VERCODE',
    "endpoint" TEXT NOT NULL DEFAULT '',
    "accountNo" TEXT NOT NULL DEFAULT '',
    "apiUser" TEXT NOT NULL DEFAULT '',
    "apiPwdEnc" TEXT,
    "senderId" TEXT NOT NULL DEFAULT '',
    "template" TEXT NOT NULL DEFAULT '',
    "templateId" TEXT NOT NULL DEFAULT '',
    "codeVar" TEXT NOT NULL DEFAULT 'a',
    "minutesVar" TEXT NOT NULL DEFAULT '',
    "testPhone" TEXT NOT NULL DEFAULT '',
    "lastTestedAt" TIMESTAMP(3),
    "lastTestStatus" TEXT,
    "lastTestMessage" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "AccessYouSetting_pkey" PRIMARY KEY ("id")
);
