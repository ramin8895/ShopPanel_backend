-- نحوه‌ی کار فروشگاه
ALTER TABLE "StoreSettings" ADD COLUMN "catalogSettings" JSONB;

-- محصول: ساخت سفارشی + قیمت با تماس
ALTER TABLE "Product" ADD COLUMN "customOrder" BOOLEAN;
ALTER TABLE "Product" ADD COLUMN "customInstructions" TEXT;
ALTER TABLE "Product" ADD COLUMN "leadTimeDays" INTEGER;
ALTER TABLE "Product" ADD COLUMN "priceOnRequest" BOOLEAN NOT NULL DEFAULT false;

-- قلم سفارش: وضعیت ساخت سفارشی
ALTER TABLE "OrderItem" ADD COLUMN "isCustom" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OrderItem" ADD COLUMN "customStatus" TEXT;
ALTER TABLE "OrderItem" ADD COLUMN "customNote" TEXT;
ALTER TABLE "OrderItem" ADD COLUMN "customSubmittedAt" TIMESTAMP(3);

-- سفارش
ALTER TABLE "Order" ADD COLUMN "hasCustom" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Order" ADD COLUMN "customReminders" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "Order_tenantId_hasCustom_idx" ON "Order"("tenantId", "hasCustom");

-- طرح‌های آپلودی مشتری
CREATE TABLE "OrderItemFile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "uploadedBy" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrderItemFile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OrderItemFile_storageKey_key" ON "OrderItemFile"("storageKey");
CREATE INDEX "OrderItemFile_tenantId_idx" ON "OrderItemFile"("tenantId");
CREATE INDEX "OrderItemFile_orderId_idx" ON "OrderItemFile"("orderId");
CREATE INDEX "OrderItemFile_orderItemId_idx" ON "OrderItemFile"("orderItemId");
ALTER TABLE "OrderItemFile" ADD CONSTRAINT "OrderItemFile_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
