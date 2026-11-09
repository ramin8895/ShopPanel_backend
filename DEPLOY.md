# استقرار nexcart.ir روی سرور

راهنمای کامل راه‌اندازی پلتفرم فروشگاه‌ساز روی یک VPS لینوکسی (Ubuntu 22/24).

## معماری

| آدرس | سرویس | پورت داخلی |
|------|-------|------------|
| `nexcart.ir` (+ www) | لندینگ‌پیج (استاتیک) | — (nginx مستقیم) |
| `dash.nexcart.ir` | پنل فروشنده (Next.js) | 3000 |
| `api.nexcart.ir` | بک‌اند (NestJS) | 4000 |
| `*.nexcart.ir` | استورفرانت همه‌ی فروشگاه‌ها (Next.js) | 3001 |

هر فروشنده هنگام ساخت فروشگاه یک **ساب‌دامین** انتخاب می‌کند (مثل `myshop`). به‌لطف
**wildcard DNS + wildcard SSL**، آدرس `myshop.nexcart.ir` بلافاصله کار می‌کند —
بدون نیاز به ساخت per-subdomain. استورفرانت از روی `Host` مرورگر، فروشگاه را
تشخیص می‌دهد و بک‌اند با `PLATFORM_DOMAIN=nexcart.ir` ساب‌دامین را به tenant نگاشت می‌کند.
پنل هم چون ساب‌دامین `dash` است، هم DNS و هم گواهی SSL wildcard را با فروشگاه‌ها
مشترک است.

> ساب‌دامین‌های `www, api, admin, app, dash, dashboard, mail, static, cdn, assets,`
> `verify, status, help, support, blog` رزرو شده‌اند و فروشنده نمی‌تواند انتخابشان کند
> (لیست کامل در [tenants.service.ts](src/modules/tenants/tenants.service.ts)).

---

## گام ۱ — DNS (در پنل دامنه‌ی nexcart.ir)

فرض: IP سرور = `SERVER_IP`.

| Type | Name | Value |
|------|------|-------|
| A | `@`   | SERVER_IP |
| A | `www` | SERVER_IP |
| A | `api` | SERVER_IP |
| A | `*`   | SERVER_IP |

رکورد `*` (wildcard) یعنی هر ساب‌دامینی به سرور می‌رسد. بعد از ثبت، با
`ping myshop.nexcart.ir` یا `dig api.nexcart.ir` صحت را بررسی کن (ممکن است تا
چند ساعت طول بکشد تا منتشر شود).

---

## گام ۲ — آماده‌سازی سرور

```bash
# روی سرور (با کاربر root یا sudo)
git clone <repo-backend-url> /tmp/be   # فقط برای دسترسی به اسکریپت‌ها (اختیاری)
sudo bash deploy/scripts/setup-server.sh
```

این اسکریپت نصب می‌کند: Node 20, PM2, Nginx, PostgreSQL, Certbot، فایروال، و
دیتابیس `saas_store` + کاربر `nexcart`.

> **مهم:** رمز `CHANGE_ME` کاربر Postgres را در `setup-server.sh` (یا بعداً با
> `ALTER ROLE nexcart PASSWORD '...';`) عوض کن و همان را در `DATABASE_URL` بگذار.

---

## گام ۳ — کلون پروژه‌ها و تنظیم env

```bash
cd /var/www/nexcart
git clone <repo-backend-url>   saas-store-backend
git clone <repo-panel-url>     saas-store-frontend
git clone <repo-storefront-url> storefront-step1
mkdir -p saas-store-landing   # لندینگ فعلاً ریپوی گیت ندارد؛ index.html/styles.css/script.js را با scp از ویندوز بفرست

# فایل‌های env (از روی نمونه‌ها در deploy/env/)
cp saas-store-backend/deploy/env/backend.env.example   saas-store-backend/.env
cp saas-store-backend/deploy/env/panel.env.example     saas-store-frontend/.env.local
cp saas-store-backend/deploy/env/storefront.env.example storefront-step1/.env.local

nano saas-store-backend/.env   # DATABASE_URL و JWT_SECRET و SERVER_IP و FRONTEND_URL=https://dash.nexcart.ir را پر کن
```

`JWT_SECRET` قوی بساز: `openssl rand -hex 32`

---

## گام ۴ — Nginx

```bash
cd /var/www/nexcart/saas-store-backend/deploy/nginx
sudo cp nexcart.ir.conf api.nexcart.ir.conf wildcard.nexcart.ir.conf \
        /etc/nginx/sites-available/
sudo ln -sf /etc/nginx/sites-available/nexcart.ir.conf          /etc/nginx/sites-enabled/
sudo ln -sf /etc/nginx/sites-available/api.nexcart.ir.conf      /etc/nginx/sites-enabled/
sudo ln -sf /etc/nginx/sites-available/wildcard.nexcart.ir.conf /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
```

> هنوز `nginx -t` نزن — فایل‌ها به گواهی SSL ارجاع می‌دهند که در گام بعد ساخته می‌شود.
>
> `dash.nexcart.ir.conf` (پنل) را **الان** لینک نکن — به گواهی wildcard نیاز
> دارد که هنوز صادر نشده. آن را در گام ۵-ب بعد از گرفتن wildcard اضافه می‌کنیم.
> برای روش کاملاً امن (بدون خطای مرغ‌وتخم‌مرغ SSL/nginx)، `RAHNAMA-DEPLOY.md`
> را دنبال کن — این فایل خلاصه‌ی سریع‌تر است.

---

## گام ۵ — گواهی SSL

### الف) دامین‌های ثابت (nexcart.ir, www, api) — خودکار

```bash
sudo certbot --nginx -d nexcart.ir -d www.nexcart.ir -d api.nexcart.ir
```

### ب) گواهی wildcard برای `*.nexcart.ir` — با چالش DNS

wildcard فقط با **DNS-01** صادر می‌شود:

```bash
sudo certbot certonly --manual --preferred-challenges dns \
  --cert-name nexcart.ir-wildcard \
  -d '*.nexcart.ir'
```

Certbot یک مقدار TXT می‌دهد. در پنل DNS این رکورد را بساز:

| Type | Name | Value |
|------|------|-------|
| TXT | `_acme-challenge` | (مقداری که certbot می‌دهد) |

بعد از انتشار (با `dig TXT _acme-challenge.nexcart.ir` چک کن)، Enter بزن تا صادر شود.
نام گواهی `nexcart.ir-wildcard` با مسیر داخل `wildcard.nexcart.ir.conf` هم‌خوان است.

> **تمدید wildcard:** چون دستی است، هر ~۹۰ روز باید TXT را به‌روز کنی. برای خودکارسازی،
> اگر DNS را به ارائه‌دهنده‌ای با پلاگین certbot (مثل Cloudflare) ببری می‌توانی
> `--dns-cloudflare` استفاده کنی و تمدید کاملاً خودکار شود.

حالا که گواهی wildcard صادر شد، `dash.nexcart.ir.conf` (پنل) را هم فعال کن:

```bash
sudo cp /var/www/nexcart/saas-store-backend/deploy/nginx/dash.nexcart.ir.conf /etc/nginx/sites-available/
sudo ln -sf /etc/nginx/sites-available/dash.nexcart.ir.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

---

## گام ۶ — Build و اجرا

```bash
cd /var/www/nexcart/saas-store-backend
bash deploy/scripts/deploy.sh
```

این: نصب وابستگی‌ها، `prisma migrate deploy`، seed اولیه (پلن‌ها + سوپرادمین)،
build هر سه اپ، و اجرا با PM2 را انجام می‌دهد. برای اجرای خودکار بعد از ریبوت:

```bash
pm2 startup    # دستوری که چاپ می‌کند را اجرا کن
pm2 save
```

بررسی:
```bash
pm2 status
curl -s https://api.nexcart.ir/api/storefront/info -H "x-store-host: x"  # باید پاسخ JSON بدهد
```

سوپرادمین اولیه با `SEED_ADMIN_EMAIL` و `SEED_ADMIN_PASSWORD` (حداقل ۱۲ کاراکتر) ساخته می‌شود؛ رمز پیش‌فرض وجود ندارد.

---

## گام ۷ — اولین فروشنده و ساب‌دامین فروشگاه

1. فروشنده به `https://dash.nexcart.ir/register` می‌رود و ثبت‌نام می‌کند
   (ریشه‌ی `https://nexcart.ir` لندینگ‌پیج است، نه پنل).
2. در داشبورد، فروشگاه می‌سازد و یک **ساب‌دامین** انتخاب می‌کند (مثلاً `myshop`).
3. چون ماژول پرداخت/اشتراک هنوز ساخته نشده، فروشگاه با وضعیت `PENDING` ساخته
   می‌شود و هنوز روی ساب‌دامین دیده نمی‌شود. آن را دستی فعال کن:

   ```bash
   cd /var/www/nexcart/saas-store-backend
   npx ts-node prisma/activate-tenant.ts myshop
   ```

4. حالا `https://myshop.nexcart.ir` فروشگاه مستقل آن فروشنده را نشان می‌دهد ✅
   (محصولات را از پنل اضافه می‌کند و بلافاصله روی فروشگاهش می‌آیند).

> وقتی ماژول پلن/پرداخت ساخته شد، این فعال‌سازی خودکار می‌شود (پس از پرداخت موفق
> → اشتراک ACTIVE → فروشگاه ACTIVE) و این اسکریپت دیگر لازم نیست.

---

## به‌روزرسانی بعدی (deploy مجدد)

```bash
cd /var/www/nexcart/saas-store-backend && bash deploy/scripts/deploy.sh
```

## دامین اختصاصی فروشنده (اختیاری)

اگر فروشنده‌ای دامین خودش (`myshop.com`) را می‌خواهد، اسکریپت
`deploy/provision-domain.sh` گواهی Let's Encrypt و کانفیگ Nginx می‌سازد. مطابق
بخش «دامین اختصاصی» در `README.md` در sudoers محدودش کن.

## نکات امنیتی

- رمز سوپرادمین و رمز Postgres را عوض کن.
- `JWT_SECRET` تصادفی و طولانی.
- پورت‌های 3000/3001/4000 فقط روی `127.0.0.1` در دسترس‌اند (پشت Nginx) — فایروال
  بقیه را می‌بندد.
- در `main.ts` مقدار `origin: true` در CORS هر مبدأ را بازتاب می‌دهد؛ برای سخت‌گیری
  بیشتر می‌توان آن را به `*.nexcart.ir` محدود کرد (کار بعدی).
