ALTER TABLE "SmsChannel"
  ADD COLUMN "unitPriceMicros" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "priceCurrency" TEXT NOT NULL DEFAULT 'CNY';

ALTER TABLE "SpugSetting"
  ADD COLUMN "unitPriceMicros" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "priceCurrency" TEXT NOT NULL DEFAULT 'CNY';

ALTER TABLE "AccessYouSetting"
  ADD COLUMN "unitPriceMicros" INTEGER NOT NULL DEFAULT 300000,
  ADD COLUMN "priceCurrency" TEXT NOT NULL DEFAULT 'HKD';

ALTER TABLE "SmsMessage"
  ADD COLUMN "costMicros" INTEGER,
  ADD COLUMN "costCurrency" TEXT;

CREATE INDEX "SmsMessage_status_createdAt_idx" ON "SmsMessage"("status", "createdAt");
