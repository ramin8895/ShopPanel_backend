# تغییرات ۱ آذر ۱۴۰۵ — اصلاح فید لومیر (آماده‌سازی برای لومیر جدید)

لومیر جدید (`lumiere-api`) همان فید HMAC موجود را می‌خواند؛ قرارداد دقیق در `docs/FEED_CONTRACT.md` مخزن `lumiere_v2_backend` است. این PR فقط فید را اصلاح و گسترش می‌دهد؛ endpoint جدیدِ عمومی ندارد.

## فید `GET /api/lumiere/sync/merchants`
- **پیش‌فرض روشن:** فقط `config.enabled === false` صریح خاموش است. همه‌ی فروشگاه‌ها برمی‌گردند (نه فقط دارندگان رکورد `Integration`). `syncEnabled = enabled !== false && tenant ACTIVE`.
- `subscriptionActive` (جدید): اشتراک `ACTIVE` و `expiresAt` در آینده.
- `storeUrl` با همان قاعده‌ی `resolveStoreBaseUrl` (دامنه‌ی `VERIFIED` + SSL صادرشده، وگرنه زیردامنه). نسخه‌ی دسته‌ای `resolveStoreBaseUrls` اضافه شد (دو کوئری، نه دو کوئری برای هر فروشگاه). **در محیط غیر production همه به `STOREFRONT_DEV_URL` اشاره می‌کنند** (مثل ترب).
- `showPhone` (جدید، پیش‌فرض true): اگر فروشنده خاموش کند `phone` برنمی‌گردد.
- امتیاز با یک `groupBy` (قبلاً یک کوئری برای هر فروشگاه).
- `@SkipThrottle()` روی کنترلر فید (امضای HMAC محافظ است؛ sync کامل در دقیقه چند صد درخواست می‌زند).

## فید `GET /api/lumiere/sync/products`
- `price` / `compareAtPrice` از `PricingService` (همان قیمتی که صفحه‌ی فروشگاه و فید ترب نشان می‌دهند، شامل رویداد فروش). قیمت تنوع هم همین‌طور؛ `null` یعنی «قیمت محصول».
- `barcode` و `gtin` از ستون جدید `Product.barcode`.
- `categoryId` و `categoryChainIds` (دسته‌ی خود محصول اول، بعد والدها). مخفی‌کردن دسته‌ی والد، زیردسته‌ها را هم مخفی می‌کند. `categoryPath` حالا کل زنجیره است (قبلاً فقط دو سطح). درخت دسته‌ها یک‌بار در هر صفحه خوانده می‌شود.
- `priceOnRequest` / `customOrder` (با تنظیم «نحوه‌ی کار فروشگاه» ترکیب شده، مثل استورفرانت) / `isDigital`.
- تنوع‌ها: `id`، `sku`، `imageUrl` (برای لینک `?variant=<id>`).
- آدرس عکس‌ها و `productUrl` با `absoluteAssetUrl` و `encodeURIComponent(slug)`.
- بررسی `Integration.status === 'CONNECTED'` برداشته شد؛ فقط `enabled`.

## بارکد محصول
- مایگریشن `20261122120000_product_barcode`: `ALTER TABLE "Product" ADD COLUMN "barcode" TEXT` (افزایشی، nullable).
- DTO ساخت/ویرایش محصول: `barcode` (ارقام فارسی/عربی به لاتین، فاصله و خط‌تیره حذف، رشته‌ی خالی = پاک‌کردن)؛ باید ۸ تا ۱۴ رقم باشد.
- **پنل فروشنده هنوز فیلدی برای آن ندارد** (بخش ShopPanel).

## کرون رویداد فروش
`LumiereCampaignScheduler` هر ۵ دقیقه `updatedAt` محصولات کمپین‌هایی را که همین الان شروع یا تمام شده‌اند به‌روز می‌کند تا sync افزایشی قیمت جدید را ببیند (وگرنه تا sync کامل ساعتی دیده نمی‌شد). فروشگاه‌های خاموش‌کرده رد می‌شوند. عوارض: `updatedAt` در `date_updated` ترب و lastmod نقشه‌ی سایت هم می‌آید؛ چون قیمت واقعاً عوض شده، قابل قبول است.

## پروکسی ادمین
`/api/admin/lumiere/*` (فقط `SUPER_ADMIN`) → `lumiere-api /api/admin/*` با امضای HMAC. مسیر با الگوی سخت‌گیرانه اعتبارسنجی می‌شود و میزبان فقط از env است. نوشتن‌ها (غیر GET) در `AuditLog` ثبت می‌شوند (متد، مسیر، وضعیت؛ بدنه ثبت نمی‌شود).

## سایر
- `lumiere` در `RESERVED_SUBDOMAINS`. **قبل از دیپلوی:** `SELECT id FROM "Tenant" WHERE subdomain = 'lumiere';` باید خالی باشد.
- پیش‌فرض `LUMIERE_API_URL` از دامنه‌ی ثابت به `http://127.0.0.1:4100` تغییر کرد (`.env.example` هم).
- `Product.barcode` برای تنوع‌ها جدا نیست (سطح محصول).

## راستی‌آزمایی (صادقانه)
- `tsc --noEmit` تمیز است (Prisma types با `--no-engine` ساخته شد).
- یک اسموک‌تست با Prisma ساختگی روی `listMerchantsForSync`، `listProductsForSync`، کرون و `normalizeBarcode` گذشت (پیش‌فرض روشن، opt-out، دامنه‌ی اختصاصی، قیمت رویداد، زنجیره‌ی دسته، تنوع‌ها، فروشگاه خاموش‌کرده).
- **اجرا نشده:** مایگریشن روی Postgres واقعی، `nest build`/اجرای کل برنامه، پروکسی ادمین روی یک `lumiere-api` در حال اجرا، و کوئری‌های واقعی Prisma (جدول `Review.groupBy`، فیلتر JSON `config.path` در کرون). محیط من موتور Prisma نداشت. قبل از merge: `npx prisma migrate deploy` روی دیتابیس تست و یک بار `curl` امضاشده روی `/api/lumiere/sync/merchants`.

## دیپلوی
`nx git pull` → `npx prisma migrate deploy` → `npx prisma generate` → build → `nx pm2 reload`. بعد از آن در `.env`: `LUMIERE_API_URL` و `LUMIERE_SYNC_SECRET` (همان مقدار `.env` لومیر).
