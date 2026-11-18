-- رنگ پس‌زمینه و متن نوار اعلان بالای سایت (#RRGGBB؛ خالی = رنگ پیش‌فرض قالب)
ALTER TABLE "StoreSettings"
  ADD COLUMN "announcementBgColor" TEXT,
  ADD COLUMN "announcementTextColor" TEXT;
