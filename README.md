# SaaS Store Platform — Backend (NestJS)

بک‌اند مولتی‌تننت فروشگاه‌ساز با NestJS + Prisma + PostgreSQL.

## پیش‌نیازها
- Node.js 20+
- Docker (برای Postgres و Redis) یا یک Postgres/Redis محلی

## راه‌اندازی (Local)

```bash
# 1) کپی فایل env
cp .env.example .env
# مقادیر JWT_SECRET و SERVER_IP و ... را تنظیم کن

# 2) بالا آوردن دیتابیس و ردیس
docker compose up -d

# 3) نصب پکیج‌ها
npm install

# 4) ساخت جداول دیتابیس
npm run prisma:migrate -- --name init

# 5) تولید Prisma Client
npm run prisma:generate

# 6) داده‌های اولیه (پلن‌ها + سوپرادمین)
npm run prisma:seed

# 7) اجرا
npm run start:dev
```

سرور روی `http://localhost:4000/api` بالا می‌آید.

ادمین اولیه: قبل از seed مقدار `SEED_ADMIN_EMAIL` و `SEED_ADMIN_PASSWORD` را بگذار (رمز پیش‌فرض وجود ندارد)

## معماری Multi-tenancy

روش: **Shared schema + tenant_id**.

- `tenantId` در طول هر request داخل **CLS** (nestjs-cls) نگه داشته می‌شود.
  از روی هدر `x-tenant-id` که فرانت پنل فروشنده می‌فرستد ست می‌شود.
- `PrismaService.scoped` یک Prisma extension است که **خودکار** `tenantId`
  را به `where` و `data` کوئری‌های مدل‌های tenant-scoped (Product, Category,
  Order, Customer, Domain) اضافه می‌کند. هیچ کوئری‌ای بدون tenantId اجرا نمی‌شود.
- `TenantOwnershipGuard` تضمین می‌کند کاربر واقعاً مالک آن فروشگاه است.

> برای داده‌های سطح پلتفرم (User, Plan, Tenant, Subscription) از `this.prisma`
> معمولی استفاده کن، نه `.scoped`.

## جریان اصلی

1. `POST /api/auth/register` → ساخت کاربر OWNER + توکن
2. `POST /api/tenants` → ساخت فروشگاه با ساب‌دامین
3. (خرید پلن → Subscription فعال → Tenant ACTIVE) — ماژول‌های Plans/Subscriptions
4. `POST /api/products` با هدر `x-tenant-id` → مدیریت محصولات فروشگاه
5. `POST /api/domains` → افزودن دامین اختصاصی + راهنمای DNS
6. job دوره‌ای DNS را verify می‌کند → اسکریپت `provision-domain.sh` سرتیفیکیت
   Let's Encrypt می‌گیرد و کانفیگ Nginx می‌سازد.

## دامین اختصاصی (Production)

1. اسکریپت `deploy/provision-domain.sh` را در `/usr/local/bin/` قرار بده:
   ```bash
   sudo cp deploy/provision-domain.sh /usr/local/bin/
   sudo chown root:root /usr/local/bin/provision-domain.sh
   sudo chmod 750 /usr/local/bin/provision-domain.sh
   ```
2. در sudoers فقط همین اسکریپت را برای کاربر اپ مجاز کن (`sudo visudo`):
   ```
   appuser ALL=(root) NOPASSWD: /usr/local/bin/provision-domain.sh
   ```
3. wildcard DNS برای `*.platform.com` به IP سرور + wildcard SSL یک‌بار بگیر.

## ماژول‌های باقی‌مانده (TODO فاز ۱)
- `CategoriesModule`, `OrdersModule`, `CustomersModule` — کپی الگوی Products
- `PlansModule` (CRUD ادمین) + `SubscriptionsModule` (خرید + callback درگاه)
- `UsersModule` (پنل سوپرادمین)

ساختار همگی مشابه ماژول Products است: service از `prisma.scoped` استفاده
می‌کند و controller با `TenantOwnershipGuard` محافظت می‌شود.

---

## فاز ۲ — endpointهای جدید

تمام endpointهای زیر (مگر فید و callback) نیاز به توکن JWT دارند. مواردی که
داده‌ی فروشگاه را لمس می‌کنند، نیاز به هدر `x-tenant-id` هم دارند.

### کاتالوگ
- `GET/POST /api/brands`، `PATCH/DELETE /api/brands/:id`
- `GET/POST /api/categories`، `GET /api/categories/tree`، `PATCH/DELETE /api/categories/:id`
- `GET/POST /api/products` (حالا با images، attributes، brand، sku، weight)
- `GET /api/products/:id` (شامل عکس‌ها و ویژگی‌ها)

### آپلود عکس
- `POST /api/uploads/image` (multipart/form-data، فیلد `file`) → `{ url }`
- فایل‌ها از `/uploads/xxx.jpg` سرو می‌شوند.

### سفارش‌ها و گزارش
- `GET /api/orders`، `GET /api/orders/:id`، `PATCH /api/orders/:id/status`
- `GET /api/analytics/summary` — خلاصه داشبورد
- `GET /api/analytics/visits` — بازدید روزانه ۳۰ روز اخیر

### تنظیمات
- `GET/PATCH /api/settings/store` — تنظیمات فروشگاه (نیاز به tenant)
- `GET/PATCH /api/settings/profile` — پروفایل کاربر

### یکپارچه‌سازی‌ها
- `GET /api/integrations` — وضعیت همه اتصال‌ها
- **سرچ کنسول:**
  - `GET /api/integrations/search-console/connect` → `{ url }` (کاربر را به گوگل بفرست)
  - `GET /api/integrations/search-console/callback` — (گوگل خودکار صدا می‌زند)
  - `GET /api/integrations/search-console/sites`
  - `GET /api/integrations/search-console/analytics?siteUrl=...`
  - `POST /api/integrations/search-console/disconnect`
- **ترب:**
  - `GET /api/integrations/torob` — وضعیت
  - `POST /api/integrations/torob/enable` → `{ feedUrl }` (در پنل ترب ثبت کن)
  - `POST /api/integrations/torob/disable`
- **فید عمومی:** `GET /api/feed/torob/:tenantId.xml`

## راه‌اندازی سرچ کنسول (Google Cloud Console)

1. در https://console.cloud.google.com یک پروژه بساز.
2. «Search Console API» را در APIs & Services فعال کن.
3. در Credentials → Create Credentials → OAuth client ID (نوع: Web application).
4. در Authorized redirect URIs این را اضافه کن:
   `http://localhost:4000/api/integrations/search-console/callback`
5. Client ID و Secret را در `.env` بگذار (`GOOGLE_CLIENT_ID`، `GOOGLE_CLIENT_SECRET`).

## راه‌اندازی ترب
1. در پنل، روی «فعال‌سازی ترب» بزن → یک `feedUrl` می‌گیری.
2. در پنل فروشندگان ترب (بخش ادغام)، آن آدرس فید را ثبت کن.
3. ربات ترب فید را می‌خواند و محصولات فعالت را وارد می‌کند.

## مهاجرت دیتابیس فاز ۲
```bash
npx prisma format
npx prisma migrate dev --name phase2
npm install   # برای @types/multer
```
