-- شرکت ارسال (POST | TIPAX | COURIER | OTHER) روی روش ارسال و سفارش
ALTER TABLE "ShippingMethod" ADD COLUMN "carrier" TEXT;
ALTER TABLE "Order" ADD COLUMN "shippingCarrier" TEXT;
