-- 用戶編號 (2026-11-28): six characters of Crockford's Base32 (digits and capital letters without I, L, O
-- and U, so nothing reads as another), random rather than counted so it does not tell how many users there
-- are. It is the customer id MasterBox shows (客戶編號) and what the driver and staff tell each other; the
-- long id stays the key everywhere else. Made here, so every way a user is created gets one.
CREATE OR REPLACE FUNCTION md_user_code() RETURNS TEXT AS $$
DECLARE
  alphabet CONSTANT TEXT := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  candidate TEXT;
BEGIN
  LOOP
    candidate := '';
    FOR i IN 1..6 LOOP
      candidate := candidate || substr(alphabet, 1 + floor(random() * 32)::INT, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM "User" WHERE "code" = candidate);
  END LOOP;
  RETURN candidate;
END;
$$ LANGUAGE plpgsql VOLATILE;

-- AlterTable: the users there already get one each, one at a time, so each sees the codes given before it.
ALTER TABLE "User" ADD COLUMN "code" TEXT;
DO $$
DECLARE
  pending RECORD;
BEGIN
  FOR pending IN SELECT "id" FROM "User" WHERE "code" IS NULL ORDER BY "createdAt" LOOP
    UPDATE "User" SET "code" = md_user_code() WHERE "id" = pending."id";
  END LOOP;
END $$;
ALTER TABLE "User" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "User" ALTER COLUMN "code" SET DEFAULT md_user_code();

-- CreateIndex
CREATE UNIQUE INDEX "User_code_key" ON "User"("code");
