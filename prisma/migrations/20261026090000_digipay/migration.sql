-- دیجی‌پی: داده‌های اضافه‌ی درگاه روی سفارش (نوع خرید، کد رهگیری، شمارنده‌ی تلاش‌ها).
ALTER TABLE "Order" ADD COLUMN "paymentMeta" JSONB;
