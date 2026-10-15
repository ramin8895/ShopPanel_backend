-- موجودی محصولِ دارای تنوع = جمع موجودی تنوع‌های فعال.
-- قبلاً فیلد «موجودی» محصول جدا از تنوع‌ها ذخیره می‌شد و با فروش تنوع کم
-- نمی‌شد؛ فهرست‌ها و کارت محصول عددی نشان می‌دادند که با واقعیت فرق داشت.
-- از این به بعد کد هر دو را هم‌گام نگه می‌دارد؛ این‌جا یک‌بار هم‌گام می‌شوند.
UPDATE "Product" AS p
SET "stock" = s.total
FROM (
  SELECT "productId", GREATEST(COALESCE(SUM("stock"), 0), 0)::int AS total
  FROM "ProductVariant"
  WHERE "isActive" = true
  GROUP BY "productId"
) AS s
WHERE p."id" = s."productId"
  AND p."isDigital" = false;
