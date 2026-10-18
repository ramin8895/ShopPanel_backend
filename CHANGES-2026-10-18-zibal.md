# تغییرات ۲۶ مهر ۱۴۰۵ — درگاه زیبال (تمدید اشتراک + فروشگاه‌ها)

درگاه **زیبال** کنار زرین‌پال اضافه شد: برای خرید/تمدید اشتراک (تنظیم از ادمین پنل) و برای پرداخت سفارش‌های فروشگاه‌ها (انتخاب درگاه در تنظیمات هر فروشگاه).

**مایگریشن ندارد.** ستون `gateway` در `PaymentSetting` و `PlatformPaymentSetting` از قبل رشته‌ی آزاد بود؛ مقدار جدید `ZIBAL` است.

## ۱. درگاه
- `payments/gateways/zibal.gateway.ts` (جدید): `request` → `trackId` و آدرس `https://gateway.zibal.ir/start/{trackId}` · `verify` · اگر زیبال «۲۰۱ قبلاً تأیید شده» بدهد با `inquiry` وضعیت را می‌خواند.
- مبلغ‌ها تومان‌اند و ×۱۰ به ریال می‌روند (مثل زرین‌پال).
- **تأیید سخت‌گیرانه:** `status` باید ۱ باشد، **مبلغ** و **orderId** پاسخ زیبال باید دقیقاً با سفارش ما یکی باشد. (trackId یک پرداخت دیگر روی این سفارش/اشتراک کار نمی‌کند.)
- `payments/gateways/gateway.factory.ts` (جدید): فهرست درگاه‌ها (`PAYMENT_GATEWAYS`)، ساخت درگاه، اعتبارسنجی مشترک ذخیره‌ی تنظیمات، تست اتصال، و `parseGatewayCallback` که پارامترهای بازگشت زرین‌پال (`Authority/Status`) و زیبال (`trackId/success`) را یکی می‌کند.
- `PaymentVerifyResult.alreadyVerified` اضافه شد (زرین‌پال کد ۱۰۱ هم همین را می‌گیرد).

## ۲. اشتراک (پنل ادمین)
- `GET /admin/payment-settings` → همان فیلدهای قبلی + `gateways: [{value,label}]` + `sandbox` (true وقتی مرچنت تستی `zibal` با حالت واقعی ثبت شده).
- `PATCH /admin/payment-settings { gateway: 'ZARINPAL'|'ZIBAL', merchantId, enabled, testMode }`: gateway نامعتبر رد می‌شود؛ `enabled` بدون `testMode` و بدون مرچنت‌کد رد می‌شود.
- **`POST /admin/payment-settings/test { gateway?, merchantId? }`** (جدید): یک درخواست ۱۰٬۰۰۰ تومانی ثبت و رها می‌کند (پولی گرفته نمی‌شود) و `{ ok, message, sandbox }` می‌دهد. تا وقتی زیبال حساب را تأیید نکرده، پیام می‌دهد «درگاه زیبال هنوز فعال نیست (قرارداد امضا یا حساب تأیید نشده است)».
- خرید اشتراک (`POST /subscriptions/purchase`) و بازگشت (`GET /subscriptions/payment/verify/:token`) با هر دو درگاه کار می‌کند. آدرس بازگشت زیبال: `…/api/subscriptions/payment/verify/<token>?trackId=…&success=1`.
- **جلوگیری از تمدید تکراری:** اگر لینک بازگشت دوباره باز شود (رفرش) و پرداخت قبلاً ثبت شده باشد، اشتراک دوباره تمدید نمی‌شود. (برای زرین‌پال هم اعمال می‌شود؛ قبلاً کد ۱۰۱ هر بار تمدید می‌داد.)

## ۳. فروشگاه‌ها
- `GET /settings/payment` و `PATCH /settings/payment`: همان فیلدها + `gateway` (ZARINPAL|ZIBAL) + `gateways` + `sandbox`. **`POST /settings/payment/test`** مثل بالا.
- ادمین هم برای هر فروشگاه همین را دارد (`PATCH /admin/stores/:id/payment`) و ساخت فروشگاه با `payment.gateway`.
- چک‌اوت: درگاه فعال فروشگاه هر کدام باشد، سفارش با همان ساخته می‌شود. بازگشت زیبال مستقیم به `GET /api/storefront/payment/verify?orderId=…` می‌آید و بعد از verify به `/payment/result` فروشگاه ریدایرکت می‌شود (زرین‌پال مثل قبل). verify با درگاهی انجام می‌شود که سفارش با آن ساخته شده، نه درگاه فعلی تنظیمات.
- `GET /storefront/checkout-options`: `payment.zarinpal` (نام قدیمی؛ یعنی «پرداخت آنلاین فعال است» و با زیبال هم true می‌شود) + فیلد جدید **`payment.gateway`** (`ZARINPAL` | `ZIBAL` | `null`).
- `POST /storefront/orders`: فیلد `gateway` حالا `ZIBAL` را هم می‌پذیرد.
- برچسب «زیبال» در فاکتور و پیامک فروشنده.

## ۴. فایل‌ها
- **جدید:** `payments/gateways/{zibal.gateway,gateway.factory}.ts`
- **ویرایش:** `payments/gateways/{payment-gateway.interface,zarinpal.gateway}.ts`، `payments/payments.service.ts`، `subscriptions/subscriptions.{service,controller}.ts`، `admin/{admin.service,admin.controller,admin-stores.service}.ts`، `settings/settings.{service,controller}.ts`، `storefront/storefront.{controller,service}.ts`، `storefront/dto/create-order.dto.ts`، `notifications/notifications.service.ts`، `invoices/invoices.service.ts`

## ۵. راه‌اندازی در پنل زیبال (قبل از روشن کردن)
1. **دامنه‌ی درگاه:** زیبال هنگام شروع پرداخت هدر `Referer` را با دامنه‌ی ثبت‌شده‌ی درگاه چک می‌کند. برای اشتراک، دامنه‌ی ثبت‌شده باید **دامنه‌ی پنل فروشنده** باشد (جایی که دکمه‌ی خرید است). کاربر باید از همان صفحه با `window.location = paymentUrl` برود؛ `Referrer-Policy: no-referrer` یا ریدایرکت سمت سرور Referer را می‌اندازد.
2. اگر در زیبال محدودیت IP گذاشتی، IP سرور بک‌اند را ثبت کن (وگرنه خطای ۱۱۵).
3. مرچنت‌کد را در ادمین پنل → تنظیمات درگاه ثبت کن، «تست اتصال» را بزن.

## ۶. تست قبل از تأیید حساب
- `gateway=ZIBAL`، `merchantId=zibal`، `testMode=false` → جریان واقعی با صفحه‌ی پرداخت شبیه‌سازی‌شده‌ی خود زیبال (بدون پول).
- **با مرچنت `zibal` پرداخت واقعی نیست، هر کسی اشتراک رایگان می‌گیرد.** بعد از تست `enabled=false` کن یا مرچنت واقعی بگذار. API در این حالت `sandbox: true` برمی‌گرداند تا UI هشدار بدهد.
- بعد از تأیید حساب: مرچنت واقعی، `testMode=false`، `enabled=true`.

## ۷. هنوز انجام نشده (UI)
- **ادمین پنل:** انتخاب درگاه (از `gateways`)، فیلد مرچنت‌کد، دکمه‌ی «تست اتصال»، هشدار وقتی `sandbox` true است. سورس `saas-store-admin` لازم است.
- **پنل فروشنده:** همان انتخاب درگاه در تنظیمات پرداخت.
- **فروشگاه:** برچسب دکمه‌ی پرداخت آنلاین از `payment.gateway` (الان ممکن است «زرین‌پال» نوشته باشد).
- نشان اعتماد زیبال (اسکریپت `zibal-trust-v4.js`) در فوتر لندینگ/فروشگاه؛ اختیاری.

## ۸. دیپلوی
```bash
cd /var/www/nexcart/saas-store-backend
# فایل‌های این بسته را روی src/ کپی کن
npm run build && pm2 restart <api>
```

## ۹. اصلاح: خرید پلن پایین‌تر وسط اشتراک (گزارش «۱ ماه خریدم، شد ۱۱۲ روز»)
- **علت:** وقتی فروشنده اشتراک پولی فعال داشت و پلن دیگری می‌خرید، روزهای باقی‌مانده به نسبت قیمت پلن‌ها تبدیل می‌شد. ۲۴ روز **پرو** (۳٬۰۰۰٬۰۰۰) ← **شروع** (۸۹۰٬۰۰۰) می‌شود ۸۱ روز، به‌علاوه‌ی ۱ ماه = ۱۱۲ روز. مربوط به زیبال یا تمدید تکراری نبود.
- **تصمیم:** تا پایان اشتراک پولیِ فعال، خرید پلن پایین‌تر **ممنوع** است (`POST /subscriptions/purchase` خطای ۴۰۰ با تاریخ پایان می‌دهد). تمدید همان پلن و ارتقا مجاز است و ارتقا هنوز تبدیل نسبتی دارد. پلن قدیمی `panel`، تریال و اشتراک منقضی مشمول نیستند. اعطای دستی ادمین (`POST /admin/stores/:id/subscription`) تغییری نکرد.
- فایل: `subscriptions/subscriptions.service.ts` (`assertNotDowngrade`).
