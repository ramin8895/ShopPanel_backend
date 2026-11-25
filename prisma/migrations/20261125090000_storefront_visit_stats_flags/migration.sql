-- فلگ‌های نمایش آمار بازدید در ویترین (افزایشی؛ پیش‌فرض خاموش)
ALTER TABLE "StoreSettings" ADD COLUMN "showPageViews" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreSettings" ADD COLUMN "showLiveVisitors" BOOLEAN NOT NULL DEFAULT false;
