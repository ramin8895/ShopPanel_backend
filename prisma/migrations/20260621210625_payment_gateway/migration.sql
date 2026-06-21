-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "paymentAuthority" TEXT,
ADD COLUMN     "paymentGateway" TEXT,
ADD COLUMN     "paymentRefId" TEXT;

-- CreateTable
CREATE TABLE "PaymentSetting" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "gateway" TEXT NOT NULL DEFAULT 'ZARINPAL',
    "merchantId" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "testMode" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentSetting_tenantId_key" ON "PaymentSetting"("tenantId");

-- CreateIndex
CREATE INDEX "Order_paymentAuthority_idx" ON "Order"("paymentAuthority");

-- AddForeignKey
ALTER TABLE "PaymentSetting" ADD CONSTRAINT "PaymentSetting_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
