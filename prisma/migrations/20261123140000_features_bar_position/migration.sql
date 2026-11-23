-- جای نوار ویژگی‌های صفحه‌ی اصلی ویترین: top | bottom | hidden
ALTER TABLE "StoreSettings" ADD COLUMN "featuresBarPosition" TEXT NOT NULL DEFAULT 'top';
