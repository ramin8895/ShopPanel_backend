-- افزودن «لومیر» به انواع یکپارچه‌سازی.
--
-- در PostgreSQL افزودن مقدار به enum نمی‌تواند داخل یک تراکنش با کوئری‌هایی که
-- از همان مقدار استفاده می‌کنند اجرا شود؛ اما چون این مهاجرت فقط همین یک دستور
-- را دارد، مشکلی پیش نمی‌آید.
--
-- IF NOT EXISTS گذاشته شده تا اجرای دوباره‌ی مهاجرت (مثلاً روی سروری که قبلاً
-- دستی اعمال شده) خطا ندهد.
DO $$ BEGIN
  CREATE TYPE "IntegrationType" AS ENUM ('SEARCH_CONSOLE', 'TOROB', 'GOOGLE_ANALYTICS', 'LUMIERE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- روی سروری که تایپ از قبل وجود دارد، CREATE بالا بی‌صدا رد می‌شود؛
-- این خط تضمین می‌کند مقدار جدید در آنجا هم اضافه شود.
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'LUMIERE';