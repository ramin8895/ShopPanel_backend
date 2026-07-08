# راهنمای کامل راه‌اندازی calendro.ir از صفر

این فایل قدم‌به‌قدم و با جزئیات کامل است. فرض: یک سرور **Ubuntu 22.04/24.04 کاملاً خالی** داری و دامین **calendro.ir** را هم داری.

> در همه‌ی دستورها، هرجا `SERVER_IP` دیدی با IP واقعی سرورت، و هرجا `CHANGE_ME` دیدی با یک رمز قوی جایگزین کن.

---

## معماری نهایی

| آدرس | چه چیزی نشان می‌دهد | پورت داخلی |
|------|----------------------|------------|
| `calendro.ir` | پنل فروشنده | 3100 |
| `api.calendro.ir` | بک‌اند (API) | 4100 |
| `*.calendro.ir` | فروشگاه هر فروشنده (مثل `myshop.calendro.ir`) | 3101 |

هر فروشنده یک **ساب‌دامین** می‌گیرد و با wildcard، فروشگاهش بلافاصله مستقل بالا می‌آید.

> ⚠️ **این سرور یک پروژه‌ی دیگر (React) هم دارد.** برای همین پورت‌های داخلی
> به **4100/3100/3101** تغییر کرده‌اند (به‌جای 4000/3000/3001) تا با آن تداخل
> نداشته باشند. اگر Postgres/Nginx از قبل نصب‌اند، مراحل نصبشان را رد کن.
> **کانفیگ nginx پروژه‌ی دیگر را حذف نکن**؛ فقط سه فایل جدید ما را اضافه کن.

---

# بخش ۰ — کارهای روی کامپیوتر خودت (ویندوز)

کد بک‌اند و پنل از قبل روی گیت‌هاب push شده‌اند. فقط **استورفرانت** ریموت ندارد و باید یک‌بار آن را روی گیت‌هاب بگذاری.

### ۰.۱) ساخت ریپوی استورفرانت روی گیت‌هاب
1. به https://github.com/new برو.
2. Repository name را بگذار: `ShopPanel_storefront`
3. **هیچ تیکی نزن** (نه README، نه gitignore، نه license) — باید خالی باشد.
4. روی **Create repository** بزن.

### ۰.۲) push استورفرانت
در پوشه‌ی استورفرانت (همین الان شاخه‌اش `main` و ریموتش تنظیم شده) این را اجرا کن:

```bash
cd D:/app/shops/storefront-step1
git push -u origin main
```

اگر خطای «remote not found» داد یعنی اسم ریپو فرق دارد؛ با این اصلاح کن:
```bash
git remote set-url origin https://github.com/ramin8895/ShopPanel_storefront.git
git push -u origin main
```

### ۰.۳) عمومی‌کردن سه ریپو (ساده‌ترین راه برای کلون روی سرور)
اگر ریپوها **private** باشند، کلون روی سرور نیاز به توکن دارد. ساده‌ترین کار این است که هر سه را **public** کنی:

برای هرکدام: صفحه‌ی ریپو در گیت‌هاب → **Settings** → پایین صفحه **Danger Zone** → **Change visibility** → Public.

سه ریپو:
- `ramin8895/ShopPanel_backend`
- `ramin8895/ShopPanel`
- `ramin8895/ShopPanel_storefront`

> اگر نمی‌خواهی public شوند، بخش «پیوست A» انتهای فایل را برای کلون با توکن ببین.

---

# بخش ۱ — تنظیم DNS

در پنل مدیریت دامین calendro.ir این چهار رکورد را بساز (با IP سرورت):

| Type | Name | Value | TTL |
|------|------|-------|-----|
| A | `@`   | SERVER_IP | پیش‌فرض |
| A | `www` | SERVER_IP | پیش‌فرض |
| A | `api` | SERVER_IP | پیش‌فرض |
| A | `*`   | SERVER_IP | پیش‌فرض |

رکورد `*` یعنی هر ساب‌دامینی (مثل `myshop.calendro.ir`) به سرور می‌رسد.

> چون سرورت عوض شده، اگر این رکوردها از قبل هستند فقط **مقدار (Value) هر چهار
> رکورد A را به IP سرور جدید تغییر بده**. با `ping api.calendro.ir` مطمئن شو
> به IP جدید می‌رسد (ممکن است به‌خاطر کش DNS کمی طول بکشد).

> انتشار DNS ممکن است از چند دقیقه تا چند ساعت طول بکشد. بعداً با
> `ping api.calendro.ir` (از کامپیوترت) چک می‌کنی که به IP درست می‌رسد.

---

# بخش ۲ — اتصال به سرور

از کامپیوترت (PowerShell یا ترمینال) با رمز root که از فروشنده‌ی سرور گرفتی:

```bash
ssh root@SERVER_IP
```

اولین بار «yes» را تایپ کن و رمز را وارد کن. حالا داخل سرور هستی. **همه‌ی دستورهای بخش‌های بعد، روی سرور اجرا می‌شوند** (مگر اینکه خلافش گفته شود).

---

# بخش ۳ — نصب نرم‌افزارهای پایه (روی سرور)

این بلاک را تکه‌تکه یا یکجا اجرا کن.
> چون سرور از قبل استفاده می‌شود، بعضی از این‌ها نصب‌اند. هرکدام نصب بود
> ردش کن. برای بررسی: `node -v`، `psql --version`، `nginx -v`، `pm2 -v`.

```bash
# به‌روزرسانی سیستم
apt update && apt -y upgrade

# ابزار پایه (اگر nginx از پروژه‌ی دیگر نصب است، تکرارش بی‌ضرر است)
apt -y install curl git nginx ufw

# Node.js نسخه ۲۰ (اگر نسخه‌ی دیگری نصب است و پروژه‌ی دیگر به آن وابسته است، احتیاط کن)
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt -y install nodejs
node -v   # باید v20.x نشان دهد

# PM2 (مدیر پروسه)
npm i -g pm2

# PostgreSQL — تو از قبل نصب کرده‌ای؛ این خط را رد کن مگر نصب نباشد
# apt -y install postgresql postgresql-contrib

# Certbot (گواهی SSL رایگان)
apt -y install certbot python3-certbot-nginx

# فایروال: فقط SSH و وب باز باشند
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable
```

---

# بخش ۴ — ساخت دیتابیس

```bash
sudo -u postgres psql
```

داخل خط فرمان postgres (که با `postgres=#` شروع می‌شود) این سه خط را بزن
(رمز `CHANGE_ME` را عوض کن و **یادداشتش کن**):

```sql
CREATE ROLE calendro LOGIN PASSWORD 'CHANGE_ME';
CREATE DATABASE saas_store OWNER calendro;
\q
```

---

# بخش ۵ — گرفتن کد و تنظیم env

```bash
# پوشه‌ی پروژه
mkdir -p /var/www/calendro && cd /var/www/calendro

# کلون هر سه ریپو
git clone https://github.com/ramin8895/ShopPanel_backend.git    saas-store-backend
git clone https://github.com/ramin8895/ShopPanel.git            saas-store-frontend
git clone https://github.com/ramin8895/ShopPanel_storefront.git storefront-step1
```

### ۵.۱) فایل env بک‌اند

```bash
nano /var/www/calendro/saas-store-backend/.env
```

این محتوا را بگذار (رمز دیتابیس و JWT را عوض کن):

```env
DATABASE_URL="postgresql://calendro:CHANGE_ME@127.0.0.1:5432/saas_store?schema=public"
PORT=4100
NODE_ENV=production
PLATFORM_DOMAIN=calendro.ir
JWT_SECRET=CHANGE_ME_LONG_RANDOM
JWT_EXPIRES_IN=7d
PUBLIC_BASE_URL=https://api.calendro.ir
FRONTEND_URL=https://calendro.ir
SERVER_IP=SERVER_IP
ACME_EMAIL=you@calendro.ir
```

برای ساختن یک JWT_SECRET قوی، در یک ترمینال دیگر بزن: `openssl rand -hex 32` و نتیجه را جای `CHANGE_ME_LONG_RANDOM` بگذار.

> ⚠️ **رمز دیتابیس با کاراکتر خاص:** اگر رمز Postgres شامل `@ : / ? # %` باشد،
> باید در `DATABASE_URL` به‌صورت URL-encode نوشته شود — مثلاً `@` → `%40`.
> در غیر این صورت خطای `P1000 Authentication failed` می‌گیری حتی با رمز درست.
> ساده‌ترین کار: رمزی بگذار که فقط حروف و عدد باشد.

ذخیره در nano: `Ctrl+O` بعد `Enter`، خروج: `Ctrl+X`.

### ۵.۲) فایل env پنل

```bash
nano /var/www/calendro/saas-store-frontend/.env.local
```
```env
NEXT_PUBLIC_API_URL=https://api.calendro.ir/api
```

### ۵.۳) فایل env استورفرانت

```bash
nano /var/www/calendro/storefront-step1/.env.local
```
```env
NEXT_PUBLIC_API_URL=https://api.calendro.ir/api
```

---

# بخش ۶ — Build و اجرا

### ۶.۱) بک‌اند

```bash
cd /var/www/calendro/saas-store-backend
npm ci
npx prisma generate
npx prisma migrate deploy      # ساخت جدول‌ها
npm run prisma:seed            # پلن‌ها + ادمین اولیه
npm run build                  # خروجی در dist/main.js
```

### ۶.۲) پنل

```bash
cd /var/www/calendro/saas-store-frontend
npm ci
npm run build
```

### ۶.۳) استورفرانت

```bash
cd /var/www/calendro/storefront-step1
npm ci
npm run build
```

### ۶.۴) اجرای هر سه با PM2

```bash
cd /var/www/calendro/saas-store-backend
pm2 start deploy/ecosystem.config.js
pm2 save
pm2 startup        # دستوری که چاپ می‌کند را کپی و اجرا کن (برای اجرای خودکار بعد از ریبوت)
pm2 status         # باید هر سه سرویس "online" باشند
```

تست داخلی (روی سرور):
```bash
curl -s http://127.0.0.1:4100/api/storefront/info -H "x-store-host: x"   # باید JSON بدهد
curl -s http://127.0.0.1:3100 | head -c 100   # پنل
curl -s http://127.0.0.1:3101 | head -c 100   # استورفرانت
```

---

# بخش ۷ — Nginx

```bash
cd /var/www/calendro/saas-store-backend/deploy/nginx
cp calendro.ir.conf api.calendro.ir.conf wildcard.calendro.ir.conf /etc/nginx/sites-available/
ln -sf /etc/nginx/sites-available/calendro.ir.conf          /etc/nginx/sites-enabled/
ln -sf /etc/nginx/sites-available/api.calendro.ir.conf      /etc/nginx/sites-enabled/
ln -sf /etc/nginx/sites-available/wildcard.calendro.ir.conf /etc/nginx/sites-enabled/

mkdir -p /var/www/certbot
```

> ⚠️ **کانفیگ پروژه‌ی دیگر را دست نزن.** فقط سه فایل بالا را اضافه می‌کنی؛
> چون nginx بر اساس `server_name` مسیریابی می‌کند، دامنه‌ی calendro.ir در کنار
> دامنه‌ی پروژه‌ی دیگر بدون تداخل کار می‌کند. **`default` را فقط اگر پروژه‌ی
> دیگر به آن وابسته نیست** حذف کن؛ در غیر این صورت این خط را نزن:
> `rm -f /etc/nginx/sites-enabled/default`
>
> فهرست کانفیگ‌های فعلی: `ls -l /etc/nginx/sites-enabled/`

> هنوز `nginx -t` نزن — کانفیگ‌ها به گواهی SSL ارجاع می‌دهند که در بخش بعد ساخته می‌شود.

---

# بخش ۸ — گواهی SSL

### ۸.۱) دامین‌های ثابت (calendro.ir, www, api) — خودکار

```bash
certbot --nginx -d calendro.ir -d www.calendro.ir -d api.calendro.ir
```
وقتی ایمیل پرسید بده، شرایط را قبول کن. این گواهی‌ها خودکار تمدید می‌شوند.

### ۸.۲) گواهی wildcard برای `*.calendro.ir` — با رکورد TXT

```bash
certbot certonly --manual --preferred-challenges dns \
  --cert-name calendro.ir-wildcard \
  -d '*.calendro.ir'
```

Certbot یک مقدار به تو می‌دهد و می‌گوید این رکورد را بساز:

| Type | Name | Value |
|------|------|-------|
| TXT | `_acme-challenge` | (مقداری که certbot نشان می‌دهد) |

این TXT را در پنل DNS دامین بساز. چند دقیقه صبر کن، از کامپیوترت با این چک کن که منتشر شده:
```bash
nslookup -type=TXT _acme-challenge.calendro.ir
```
وقتی مقدار را دیدی، در سرور **Enter** بزن تا گواهی صادر شود.

### ۸.۳) فعال‌سازی Nginx

```bash
nginx -t                  # باید "syntax is ok" و "test is successful" بدهد
systemctl reload nginx
```

---

# بخش ۹ — اولین فروشنده و فروشگاهش

1. در مرورگر برو به **https://calendro.ir** → باید پنل بالا بیاید.
2. روی **ثبت‌نام** بزن و حساب فروشنده بساز.
3. وارد داشبورد شو و **فروشگاه بساز**؛ یک **ساب‌دامین** انتخاب کن (مثلاً `myshop`).
4. فروشگاه با وضعیت «در انتظار» ساخته می‌شود (چون ماژول پرداخت هنوز نیست). روی سرور فعالش کن:

```bash
cd /var/www/calendro/saas-store-backend
npx ts-node prisma/activate-tenant.ts myshop
```

5. حالا برو به **https://myshop.calendro.ir** → فروشگاه مستقل آن فروشنده بالا می‌آید ✅
6. از پنل، محصول/دسته اضافه کن؛ بلافاصله روی فروشگاه دیده می‌شوند.

> ورود ادمین کل پلتفرم: `admin@platform.com` / `Admin@12345` — **حتماً رمزش را عوض کن.**

---

# بخش ۱۰ — به‌روزرسانی بعدی کد

هر وقت کد جدیدی push کردی، روی سرور:

```bash
cd /var/www/calendro/saas-store-backend && bash deploy/scripts/deploy.sh
```
(این اسکریپت برای هر سه اپ: pull، نصب، migrate، build و ری‌استارت PM2 را انجام می‌دهد.)

---

# عیب‌یابی سریع

- **سایت بالا نمی‌آید / 502:** `pm2 status` و `pm2 logs` را ببین؛ مطمئن شو هر سه online‌اند.
- **خطای دیتابیس:** `DATABASE_URL` و رمز Postgres را چک کن (`psql -U calendro -d saas_store -h 127.0.0.1`).
- **ساب‌دامین «فروشگاه پیدا نشد»:** فروشگاه را با `activate-tenant.ts` فعال کرده‌ای؟ و رکورد `*` DNS ست است؟
- **خطای SSL در ساب‌دامین:** گواهی wildcard (بخش ۸.۲) صادر و در `wildcard.calendro.ir.conf` مسیرش درست است؟
- **nginx reload نمی‌شود:** `nginx -t` پیام خطا را دقیق می‌گوید (معمولاً مسیر گواهی).
- **لاگ‌ها:** بک‌اند/پنل/استورفرانت → `pm2 logs`؛ Nginx → `tail -f /var/log/nginx/error.log`.

---

# پیوست A — اگر ریپوها را private نگه داشتی

به‌جای کلون ساده، یک **Personal Access Token** بساز:
1. گیت‌هاب → Settings → Developer settings → Personal access tokens → Fine-grained tokens → فقط دسترسی read به این سه ریپو.
2. روی سرور هنگام کلون از این الگو استفاده کن (به‌جای `TOKEN` توکن را بگذار):

```bash
git clone https://TOKEN@github.com/ramin8895/ShopPanel_backend.git    saas-store-backend
git clone https://TOKEN@github.com/ramin8895/ShopPanel.git            saas-store-frontend
git clone https://TOKEN@github.com/ramin8895/ShopPanel_storefront.git storefront-step1
```

---

# خلاصه‌ی کارها (چک‌لیست)

- [ ] بخش ۰: استورفرانت را روی گیت‌هاب گذاشتم و هر سه ریپو در دسترس‌اند
- [ ] بخش ۱: چهار رکورد A (شامل `*`) را ساختم
- [ ] بخش ۲: با SSH به سرور وصل شدم
- [ ] بخش ۳: Node/PM2/Nginx/Postgres/Certbot نصب شد
- [ ] بخش ۴: دیتابیس و کاربر ساخته شد
- [ ] بخش ۵: کد کلون و فایل‌های env پر شدند
- [ ] بخش ۶: هر سه build و با PM2 اجرا شدند
- [ ] بخش ۷: کانفیگ Nginx گذاشته شد
- [ ] بخش ۸: SSL ثابت + wildcard صادر شد و nginx reload شد
- [ ] بخش ۹: اولین فروشگاه ساخته و فعال شد و روی ساب‌دامین بالا آمد
