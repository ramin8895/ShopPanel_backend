-- اسلایدر حرفه‌ای: فیلدهای اختیاری برای هر اسلاید + تنظیمات اسلایدر در Tenant.
-- همه افزایشی‌اند و روی داده‌ی فعلی اثری ندارند (مقادیر پیش‌فرض = رفتار قبلی).

-- AlterTable
ALTER TABLE "Slide"
  ADD COLUMN "mobileImageUrl" TEXT,
  ADD COLUMN "altText" TEXT,
  ADD COLUMN "textPosition" TEXT NOT NULL DEFAULT 'start',
  ADD COLUMN "textTone" TEXT NOT NULL DEFAULT 'light',
  ADD COLUMN "overlay" INTEGER NOT NULL DEFAULT 85,
  ADD COLUMN "openInNewTab" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "startsAt" TIMESTAMP(3),
  ADD COLUMN "endsAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN "sliderSettings" JSONB;
