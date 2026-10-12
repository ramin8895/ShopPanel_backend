-- کالای فایلی (دانلودی)
ALTER TABLE "Product" ADD COLUMN "isDigital" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Product" ADD COLUMN "downloadLimit" INTEGER;
ALTER TABLE "Product" ADD COLUMN "downloadExpiryDays" INTEGER;

CREATE TABLE "ProductFile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductFile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProductFile_storageKey_key" ON "ProductFile"("storageKey");
CREATE INDEX "ProductFile_tenantId_idx" ON "ProductFile"("tenantId");
CREATE INDEX "ProductFile_productId_idx" ON "ProductFile"("productId");
ALTER TABLE "ProductFile" ADD CONSTRAINT "ProductFile_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DownloadGrant" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "downloadCount" INTEGER NOT NULL DEFAULT 0,
    "maxDownloads" INTEGER,
    "expiresAt" TIMESTAMP(3),
    "lastDownloadedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DownloadGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DownloadGrant_token_key" ON "DownloadGrant"("token");
CREATE UNIQUE INDEX "DownloadGrant_orderId_fileId_key" ON "DownloadGrant"("orderId", "fileId");
CREATE INDEX "DownloadGrant_tenantId_idx" ON "DownloadGrant"("tenantId");
CREATE INDEX "DownloadGrant_orderId_idx" ON "DownloadGrant"("orderId");
ALTER TABLE "DownloadGrant" ADD CONSTRAINT "DownloadGrant_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "ProductFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- سفارش: پس‌کرایه و سفارش بدون ارسال
ALTER TABLE "Order" ADD COLUMN "shippingOnDelivery" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Order" ADD COLUMN "requiresShipping" BOOLEAN NOT NULL DEFAULT true;

-- روش ارسال: توضیح کوتاه (نوع ON_DELIVERY در ستون متنی type است، تغییر ستون لازم ندارد)
ALTER TABLE "ShippingMethod" ADD COLUMN "description" TEXT;
