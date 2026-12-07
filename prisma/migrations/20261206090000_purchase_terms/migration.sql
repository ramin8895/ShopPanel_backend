ALTER TABLE "StoreSettings"
  ADD COLUMN "purchaseTermsEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "purchaseTermsText" TEXT;

ALTER TABLE "Order"
  ADD COLUMN "purchaseTermsText" TEXT,
  ADD COLUMN "purchaseTermsAcceptedAt" TIMESTAMP(3);
