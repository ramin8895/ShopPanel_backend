-- اعلان پیامکی سفارش جدید به فروشنده
ALTER TABLE "StoreSettings" ADD COLUMN "orderSmsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreSettings" ADD COLUMN "orderSmsPhones" TEXT[] DEFAULT ARRAY[]::TEXT[];
