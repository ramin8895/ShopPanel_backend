-- ایمیل تماس فروشگاه
ALTER TABLE "StoreSettings" ADD COLUMN "email" TEXT;

-- چند درگاه پرداخت آنلاین هم‌زمان برای هر فروشگاه
ALTER TABLE "PaymentSetting" ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PaymentSetting" ADD COLUMN "isDefault" BOOLEAN NOT NULL DEFAULT false;

DROP INDEX IF EXISTS "PaymentSetting_tenantId_key";
CREATE UNIQUE INDEX "PaymentSetting_tenantId_gateway_key" ON "PaymentSetting"("tenantId", "gateway");

-- ردیف فعلی هر فروشگاه همان درگاه پیش‌فرض می‌شود (رفتار قبلی بدون تغییر)
UPDATE "PaymentSetting" SET "isDefault" = true;
