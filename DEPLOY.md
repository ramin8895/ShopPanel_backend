# استقرار calendro.ir روی سرور

راهنمای کامل راه‌اندازی پلتفرم فروشگاه‌ساز روی یک VPS لینوکسی (Ubuntu 22/24).

## معماری

| آدرس | سرویس | پورت داخلی |
|------|-------|------------|
| `calendro.ir` (+ www) | پنل فروشنده (Next.js) | 3000 |
| `api.calendro.ir` | بک‌اند (NestJS) | 4000 |
| `*.calendro.ir` | استورفرانت همه‌ی فروشگاه‌ها (Next.js) | 3001 |

هر فروشنده هنگام ساخت فروشگاه یک **ساب‌دامین** انتخاب می‌کند (مثل `myshop`). به‌لطف
**wildcard DNS + wildcard SSL**، آدرس `myshop.calendro.ir` بلافاصله کار می‌کند —
بدون نیاز به ساخت per-subdomain. استورفرانت از روی `Host` مرورگر، فروشگاه را
تشخیص می‌دهد و بک‌اند با `PLATFORM_DOMAIN=calendro.ir` ساب‌دامین را به tenant نگاشت می‌کند.

> ساب‌دامین‌های `www, api, admin, app, dashboard, mail` رزرو شده‌اند و فروشنده
> نمی‌تواند انتخابشان کند.

---

## گام ۱ — DNS (در پنل دامنه‌ی calendro.ir)

فرض: IP سرور = `SERVER_IP`.

| Type | Name | Value |
|------|------|-------|
| A | `@`   | SERVER_IP |
| A | `www` | SERVER_IP |
| A | `api` | SERVER_IP |
| A | `*`   | SERVER_IP |

رکورد `*` (wildcard) یعنی هر ساب‌دامینی به سرور می‌رسد. بعد از ثبت، با
`ping myshop.calendro.ir` یا `dig api.calendro.ir` صحت را بررسی کن (ممکن است تا
چند ساعت طول بکشد تا منتشر شود).

---

## گام ۲ — آماده‌سازی سرور

```bash
# روی سرور (با کاربر root یا sudo)
git clone <repo-backend-url> /tmp/be   # فقط برای دسترسی به اسکریپت‌ها (اختیاری)
sudo bash deploy/scripts/setup-server.sh
```

این اسکریپت نصب می‌کند: Node 20, PM2, Nginx, PostgreSQL, Certbot، فایروال، و
دیتابیس `saas_store` + کاربر `calendro`.

> **مهم:** رمز `CHANGE_ME` کاربر Postgres را در `setup-server.sh` (یا بعداً با
> `ALTER ROLE calendro PASSWORD '...';`) عوض کن و همان را در `DATABASE_URL` بگذار.

---

## گام ۳ — کلون پروژه‌ها و تنظیم env

```bash
cd /var/www/calendro
git clone <repo-backend-url>   saas-store-backend
git clone <repo-panel-url>     saas-store-frontend
git clone <repo-storefront-url> storefront-step1

# فایل‌های env (از روی نمونه‌ها در deploy/env/)
cp saas-store-backend/deploy/env/backend.env.example   saas-store-backend/.env
cp saas-store-backend/deploy/env/panel.env.example     saas-store-frontend/.env.local
cp saas-store-backend/deploy/env/storefront.env.example storefront-step1/.env.local

nano saas-store-backend/.env   # DATABASE_URL و JWT_SECRET و SERVER_IP را پر کن
```

`JWT_SECRET` قوی بساز: `openssl rand -hex 32`

---

## گام ۴ — Nginx

```bash
cd /var/www/calendro/saas-store-backend/deploy/nginx
sudo cp calendro.ir.conf api.calendro.ir.conf wildcard.calendro.ir.conf \
        /etc/nginx/sites-available/
sudo ln -sf /etc/nginx/sites-available/calendro.ir.conf          /etc/nginx/sites-enabled/
sudo ln -sf /etc/nginx/sites-available/api.calendro.ir.conf      /etc/nginx/sites-enabled/
sudo ln -sf /etc/nginx/sites-available/wildcard.calendro.ir.conf /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
```

> هنوز `nginx -t` نزن — فایل‌ها به گواهی SSL ارجاع می‌دهند که در گام بعد ساخته می‌شود.

---

## گام ۵ — گواهی SSL

### الف) دامین‌های ثابت (calendro.ir, www, api) — خودکار

```bash
sudo certbot --nginx -d calendro.ir -d www.calendro.ir -d api.calendro.ir
```

### ب) گواهی wildcard برای `*.calendro.ir` — با چالش DNS

wildcard فقط با **DNS-01** صادر می‌شود:

```bash
sudo certbot certonly --manual --preferred-challenges dns \
  --cert-name calendro.ir-wildcard \
  -d '*.calendro.ir'
```

Certbot یک مقدار TXT می‌دهد. در پنل DNS این رکورد را بساز:

| Type | Name | Value |
|------|------|-------|
| TXT | `_acme-challenge` | (مقداری که certbot می‌دهد) |

بعد از انتشار (با `dig TXT _acme-challenge.calendro.ir` چک کن)، Enter بزن تا صادر شود.
نام گواهی `calendro.ir-wildcard` با مسیر داخل `wildcard.calendro.ir.conf` هم‌خوان است.

> **تمدید wildcard:** چون دستی است، هر ~۹۰ روز باید TXT را به‌روز کنی. برای خودکارسازی،
> اگر DNS را به ارائه‌دهنده‌ای با پلاگین certbot (مثل Cloudflare) ببری می‌توانی
> `--dns-cloudflare` استفاده کنی و تمدید کاملاً خودکار شود.

سپس:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

---

## گام ۶ — Build و اجرا

```bash
cd /var/www/calendro/saas-store-backend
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
curl -s https://api.calendro.ir/api/storefront/info -H "x-store-host: x"  # باید پاسخ JSON بدهد
```

ورود سوپرادمین اولیه: `admin@platform.com` / `Admin@12345` → **حتماً رمز را عوض کن.**

---

## گام ۷ — اولین فروشنده و ساب‌دامین فروشگاه

1. فروشنده به `https://calendro.ir/register` می‌رود و ثبت‌نام می‌کند.
2. در داشبورد، فروشگاه می‌سازد و یک **ساب‌دامین** انتخاب می‌کند (مثلاً `myshop`).
3. چون ماژول پرداخت/اشتراک هنوز ساخته نشده، فروشگاه با وضعیت `PENDING` ساخته
   می‌شود و هنوز روی ساب‌دامین دیده نمی‌شود. آن را دستی فعال کن:

   ```bash
   cd /var/www/calendro/saas-store-backend
   npx ts-node prisma/activate-tenant.ts myshop
   ```

4. حالا `https://myshop.calendro.ir` فروشگاه مستقل آن فروشنده را نشان می‌دهد ✅
   (محصولات را از پنل اضافه می‌کند و بلافاصله روی فروشگاهش می‌آیند).

> وقتی ماژول پلن/پرداخت ساخته شد، این فعال‌سازی خودکار می‌شود (پس از پرداخت موفق
> → اشتراک ACTIVE → فروشگاه ACTIVE) و این اسکریپت دیگر لازم نیست.

---

## به‌روزرسانی بعدی (deploy مجدد)

```bash
cd /var/www/calendro/saas-store-backend && bash deploy/scripts/deploy.sh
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
  بیشتر می‌توان آن را به `*.calendro.ir` محدود کرد (کار بعدی).
