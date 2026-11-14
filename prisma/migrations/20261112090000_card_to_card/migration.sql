-- کارت‌به‌کارت: تنظیمات فروشنده
CREATE TABLE "CardPaymentSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "cardNumber" TEXT,
    "holderName" TEXT,
    "bankName" TEXT,
    "note" TEXT,
    "expireHours" INTEGER NOT NULL DEFAULT 24,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CardPaymentSetting_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CardPaymentSetting_tenantId_key" ON "CardPaymentSetting"("tenantId");
ALTER TABLE "CardPaymentSetting" ADD CONSTRAINT "CardPaymentSetting_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
