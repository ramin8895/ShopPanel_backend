-- آمار بازدید: ستون‌های نوع صفحه، کالا/دسته، بازدیدکننده، نشست و منبع ورود
ALTER TABLE "StorefrontVisit"
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'OTHER',
  ADD COLUMN "productId" TEXT,
  ADD COLUMN "categoryId" TEXT,
  ADD COLUMN "visitorId" TEXT,
  ADD COLUMN "sessionId" TEXT,
  ADD COLUMN "isEntry" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "source" TEXT,
  ADD COLUMN "referrerHost" TEXT,
  ADD COLUMN "device" TEXT;

CREATE INDEX "StorefrontVisit_tenantId_kind_createdAt_idx" ON "StorefrontVisit"("tenantId", "kind", "createdAt");
CREATE INDEX "StorefrontVisit_tenantId_productId_createdAt_idx" ON "StorefrontVisit"("tenantId", "productId", "createdAt");
CREATE INDEX "StorefrontVisit_tenantId_categoryId_createdAt_idx" ON "StorefrontVisit"("tenantId", "categoryId", "createdAt");
