-- برند دلخواه فوتر فروشگاه (به‌جای «ساخته‌شده با نکس‌کارت») — پلن رشد به بالا
ALTER TABLE "StoreSettings"
  ADD COLUMN "footerBrandText" TEXT,
  ADD COLUMN "footerBrandUrl" TEXT;
