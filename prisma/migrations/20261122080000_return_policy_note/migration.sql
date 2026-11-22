ALTER TABLE "StoreSettings" ADD COLUMN "returnPolicyEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreSettings" ADD COLUMN "returnPolicyText" TEXT;
