# تغییرات ۳۰ آبان ۱۴۰۵ — حسابداری و انبارداری (پلن حرفه‌ای)

امکان جدید `ACCOUNTING_INVENTORY` فقط در **پلن حرفه‌ای** (و پلن قدیمی `panel` که همه‌ی امکانات را دارد). رشد و شروع `403 PLAN_UPGRADE_REQUIRED` می‌گیرند.

## دسترسی
- انبار (مشاهده/اصلاح/انبارگردانی): همه‌ی اعضای فروشگاه.
- بها، ارزش موجودی، تأمین‌کننده، فاکتور خرید، هزینه‌ها و گزارش سود: فقط **مالک / MANAGER / سوپرادمین** (`FinanceAccessGuard`). کارمند STAFF فیلدهای بها را در `GET /inventory/items` نمی‌بیند و بقیه ۴۰۳ می‌گیرد.

## دفتر حرکت موجودی (برای همه‌ی پلن‌ها ثبت می‌شود)
`applyStock` (`common/utils/stock.ts`) حالا برای هر تغییر موفق یک ردیف `StockMovement` می‌نویسد (نوع، تعداد علامت‌دار، موجودی قبل/بعد، سفارش/فاکتور، کاربر). همه‌ی مسیرهای سفارش (ثبت، لغو، رها شدن، درگاه‌ها، کارت‌به‌کارت) `orderId` می‌دهند. ثبت در همان تراکنش است؛ rollback ردیف را هم برمی‌گرداند. مشاهده‌ی دفتر قفل پلن است، ثبتش نه (تا بعد از ارتقا تاریخچه کامل باشد).

## API
**انبار** (`/inventory`): `GET overview` · `GET items?search&status=all|low|out&page&limit` · `GET movements?productId&type&from&to` · `POST adjust {productId, variantId?, delta | newStock, type?, note?}` · `POST count {lines:[{productId, variantId?, counted}], note?}` (انبارگردانی) · `PATCH products/:id {costPrice?, lowStockThreshold?}` · `PATCH variants/:id/cost {costPrice}`.

**تأمین‌کننده و خرید**: `GET/POST/PATCH/DELETE /suppliers` (دارای فاکتور = غیرفعال می‌شود، حذف نمی‌شود) · `GET/POST /purchases` · `GET/PATCH /purchases/:id` (فقط پیش‌نویس) · `POST /purchases/:id/receive` · `POST /purchases/:id/cancel` (فقط پیش‌نویس) · `POST /purchases/:id/payments {amount, paidAt?, method?}`.
- «دریافت»: موجودی زیاد می‌شود و بهای تمام‌شده **میانگین موزون** می‌شود؛ اگر موجودی فعلی صفر یا بها ثبت نشده باشد، بهای خرید جایگزین می‌شود. ادعای DRAFT→RECEIVED اتمیک است (دو دریافت هم‌زمان دوبار موجودی نمی‌افزاید).
- پرداخت بیشتر از مانده رد می‌شود. مانده‌ی فاکتورهای دریافت‌شده = بدهی به تأمین‌کننده.

**حسابداری** (`/accounting`): `GET summary?from&to` · `GET daily` · `GET top-products?limit` · `GET/POST/PATCH/DELETE expenses`. بازه پیش‌فرض ۳۰ روز، حداکثر ۴۰۰ روز؛ `to` فقط‌تاریخ شامل همان روز است؛ روزِ نمودار به وقت تهران.

## تعریف‌ها
- فروش = سفارش `paymentStatus=SUCCESS` و لغونشده (همان تعریف داشبورد).
- بهای تمام‌شده = snapshot لحظه‌ی سفارش (`OrderItem.unitCost`)، وگرنه بهای فعلی تنوع/محصول، وگرنه صفر. **`costCoveragePercent`** می‌گوید چند درصد از فروش بهای معلوم داشته؛ زیر ۱۰۰ یعنی سود ناخالص خوش‌بینانه است. سفارش‌های قبل از این دیپلوی snapshot ندارند.
- سود ناخالص = فروش کالا − تخفیف − امتیاز − بها. سود خالص = ناخالص − هزینه‌ها. ارسال و مالیات در سود نمی‌آید (جدا گزارش می‌شود).
- مطالبات = سفارش‌های `PENDING` لغونشده (پرداخت در محل/کارت‌به‌کارت/در جریان).

## دیتابیس
مایگریشن `20261120090000_accounting_inventory` (افزایشی): جدول‌های `StockMovement`، `Supplier`، `Purchase`، `PurchaseItem`، `PurchasePayment`، `StoreExpense`؛ ستون‌های `Product.costPrice/lowStockThreshold`، `ProductVariant.costPrice`، `OrderItem.unitCost`. روی Postgres 16 همراه همه‌ی مایگریشن‌های قبلی اجرا شد.

## دیپلوی
```bash
npx prisma migrate deploy && npm run build && pm2 restart <api>
```
اگر `build.py` لندینگ `TIERS` دارد، «حسابداری و انبارداری» را به پلن حرفه‌ای اضافه کن (`plans.config.ts` منبع حقیقت است).

## هنوز انجام نشده
- **UI پنل فروشنده** (صفحه‌های انبار، خرید، هزینه، گزارش، و پیام ارتقا) — ریپوی پنل جدا است.
- چند انبار: موجودی فعلی یک عدد برای هر کالا/تنوع است (فروشگاه از همان می‌خواند)؛ چندانباره نیاز به طراحی جدا دارد.
- برگشت از خرید و لغو فاکتور دریافت‌شده؛ فعلاً با «اصلاح» دستی.
- ورود بها در فرم محصول (فعلاً از `/inventory`).
