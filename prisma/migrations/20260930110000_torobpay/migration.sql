-- ترب‌پی: درگاه اعتباری per-merchant + وضعیت ریز پرداخت روی سفارش
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'REFUNDED';

ALTER TABLE "Order" ADD COLUMN "paymentState" TEXT;
ALTER TABLE "Order" ADD COLUMN "paymentSettledAt" TIMESTAMP(3);

CREATE TABLE "PaymentProvider" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "credentials" TEXT,
    "lastError" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentProvider_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentProvider_tenantId_provider_key" ON "PaymentProvider"("tenantId", "provider");
CREATE INDEX "PaymentProvider_tenantId_idx" ON "PaymentProvider"("tenantId");
-- کوئری cron تطبیق ترب‌پی
CREATE INDEX "Order_paymentGateway_paymentStatus_idx" ON "Order"("paymentGateway", "paymentStatus");

ALTER TABLE "PaymentProvider" ADD CONSTRAINT "PaymentProvider_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
