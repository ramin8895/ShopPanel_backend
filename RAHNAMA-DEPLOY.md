# راهنمای کامل راه‌اندازی nexcart.ir از صفر

این فایل قدم‌به‌قدم و با جزئیات کامل است. فرض: یک سرور **Ubuntu 22.04/24.04 کاملاً خالی و اختصاصی** داری (فقط برای همین پروژه) و دامین **nexcart.ir** را هم داری.

> در همه‌ی دستورها، هرجا `SERVER_IP` دیدی با IP واقعی سرورت، و هرجا `CHANGE_ME` دیدی با یک رمز قوی جایگزین کن.

> ⚠️ **نکته‌ی مهم درباره‌ی پیست کردن دستورها:** دستورهای چندخطی (با `\` در آخر خط) گاهی هنگام پیست در ترمینال خراب می‌شوند و هر خط جدا اجرا می‌شود. اگر دستوری خطای عجیب داد (`command not found`)، آن را **تک‌خطی** دوباره بزن یا در یک فایل اسکریپت بنویس و اجرا کن (نمونه‌ها را در ادامه می‌بینی).

---

## معماری نهایی

| آدرس | چه چیزی نشان می‌دهد | پورت داخلی |
|------|----------------------|------------|
| `nexcart.ir` (+ `www`) | لندینگ‌پیج (استاتیک، بدون Node) | — (nginx مستقیم) |
| `dash.nexcart.ir` | پنل فروشنده (داشبورد) | 3000 |
| `api.nexcart.ir` | بک‌اند (API) | 4000 |
| `*.nexcart.ir` | فروشگاه هر فروشنده (مثل `myshop.nexcart.ir`) | 3001 |

هر فروشنده یک **ساب‌دامین** می‌گیرد و با wildcard، فروشگاهش بلافاصله مستقل بالا می‌آید.
`dash.nexcart.ir` هم چون یک ساب‌دامین معمولی است، هم DNS و هم گواهی SSلِ wildcard را
با فروشگاه‌ها مشترک است — رکورد یا گواهی جداگانه لازم ندارد.

---

# بخش ۰ — کارهای روی کامپیوتر خودت (ویندوز)

قبل از هر چیز، مطمئن شو کد فعلی (شامل آخرین تغییرات) روی گیت‌هاب push شده — وگرنه `git clone` روی سرور نسخه‌ی قدیمی را می‌آورد.

```bash
cd D:/app/shops/saas-store-backend  && git add -A && git commit -m "update" && git push
cd D:/app/shops/saas-store-frontend && git add -A && git commit -m "update" && git push
cd D:/app/shops/storefront-step1    && git add -A && git commit -m "update" && git push
```

اگر ریپوها **private** هستند، کلون روی سرور نیاز به توکن دارد. ساده‌ترین راه: هر سه را **public** کن (صفحه‌ی ریپو → Settings → Danger Zone → Change visibility → Public). اگر نمی‌خواهی public شوند، «پیوست A» انتهای فایل را ببین.

> **لندینگ‌پیج** (`saas-store-landing`) فعلاً ریپوی گیت ندارد — فقط ۳ فایل استاتیک
> است (`index.html`, `styles.css`, `script.js`). ساده‌ترین کار: همین سه فایل را
> مستقیم با `scp` به سرور بفرستی (بخش ۶ توضیح می‌دهد). اگر می‌خواهی بعداً هم با
> `git pull` آپدیتش کنی، یک ریپوی خالی جدید در گیت‌هاب بساز، این پوشه را push کن،
> و در بخش ۶ به‌جای `scp` از آن `git clone` کن.

---

# بخش ۱ — تنظیم DNS

در پنل مدیریت دامین nexcart.ir این چهار رکورد را بساز (با IP سرور جدید):

| Type | Name | Value | TTL |
|------|------|-------|-----|
| A | `@`   | SERVER_IP | پیش‌فرض |
| A | `www` | SERVER_IP | پیش‌فرض |
| A | `api` | SERVER_IP | پیش‌فرض |
| A | `*`   | SERVER_IP | پیش‌فرض |

رکورد `*` یعنی هر ساب‌دامینی (مثل `myshop.nexcart.ir`) به سرور می‌رسد.

> اگر این رکوردها از سرور قبلی مانده‌اند، فقط **مقدار (Value) هر چهار رکورد را به IP سرور جدید تغییر بده**.

> ⚠️ **اگر از Cloudflare استفاده می‌کنی**: هنگام گرفتن گواهی SSL (بخش ۸)، پراکسی (ابر نارنجی 🟠) باید موقتاً خاموش باشد (خاکستری ⚪ / «DNS only»)، وگرنه certbot با خطای ۵۲۲ مواجه می‌شود چون نمی‌تواند مستقیم به سرور برسد.

انتشار DNS ممکن است چند دقیقه تا چند ساعت طول بکشد. از کامپیوترت با `ping api.nexcart.ir` مطمئن شو به IP درست می‌رسد.

---

# بخش ۲ — اتصال به سرور

```bash
ssh root@SERVER_IP
```
اولین بار «yes» تایپ کن و رمز را وارد کن. از اینجا به بعد، همه‌ی دستورها **روی سرور** اجرا می‌شوند.

> 💡 **میانبر:** بخش‌های ۳ تا ۵ (نصب Node/PM2/Nginx/Postgres/Certbot + ساخت دیتابیس) را می‌توانی با یک اسکریپت آماده هم انجام دهی — اما چون کد هنوز روی سرور نیست، اول باید `deploy/scripts/setup-server.sh` را دستی روی سرور بسازی (کپی محتوایش) یا صبر کنی تا در بخش ۶ کد کلون شود و بعد اجرا کنی: `bash deploy/scripts/setup-server.sh`. برای همین در ادامه دستی هم توضیح داده شده.

---

# بخش ۳ — بررسی RAM و ساخت Swap (مهم، قبل از هر نصبی)

اگر سرور کم‌حافظه است (کمتر از ۲ گیگ RAM)، `npm install`/`npm run build` با خطای `Killed` (OOM) شکست می‌خورند. اول چک کن:

```bash
free -h
```

اگر ستون `total` زیر ۲ گیگ بود، همین الان یک swap ۴ گیگی بساز (بی‌ضرر است حتی اگر لازم نشود):

```bash
fallocate -l 4G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
sysctl vm.swappiness=20
echo 'vm.swappiness=20' >> /etc/sysctl.conf
free -h
```
حالا باید ردیف `Swap` مقدار ۴ گیگ نشان دهد.

---

# بخش ۴ — نصب نرم‌افزارهای پایه

```bash
apt update && apt -y upgrade
apt -y install curl git nginx ufw

# Node.js نسخه ۲۰
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt -y install nodejs
node -v   # باید v20.x نشان دهد

# PM2 (مدیر پروسه)
npm i -g pm2

# PostgreSQL
apt -y install postgresql postgresql-contrib

# Certbot (گواهی SSL رایگان)
apt -y install certbot python3-certbot-nginx

# فایروال: فقط SSH و وب باز باشند
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable
```

---

# بخش ۵ — ساخت دیتابیس

```bash
sudo -u postgres psql
```

داخل خط فرمان postgres (که با `postgres=#` شروع می‌شود) این دو خط را بزن — رمز را با یک رمز **فقط شامل حروف و عدد** جایگزین کن و یادداشتش کن:

```sql
CREATE ROLE nexcart LOGIN PASSWORD 'CHANGE_ME';
CREATE DATABASE saas_store OWNER nexcart;
\q
```

> ⚠️ اگر رمز شامل کاراکترهای خاص (`@ : / ? # %`) باشد، باید در `DATABASE_URL` به‌صورت URL-encode نوشته شود (مثلاً `@` → `%40`)، وگرنه خطای `P1000 Authentication failed` می‌گیری حتی با رمز درست. ساده‌ترین راه: رمز را فقط حروف/عدد بگذار.

---

# بخش ۶ — گرفتن کد و تنظیم env

```bash
mkdir -p /var/www/nexcart && cd /var/www/nexcart

git clone https://github.com/ramin8895/ShopPanel_backend.git    saas-store-backend
git clone https://github.com/ramin8895/ShopPanel.git            saas-store-frontend
git clone https://github.com/ramin8895/ShopPanel_storefront.git storefront-step1
mkdir -p saas-store-landing
```

> اگر خطای اتصال به گیت‌هاب گرفتی (timeout)، سرور به گیت‌هاب دسترسی ندارد — با `curl -sI https://github.com` چک کن. اگر این سرور را «چون به گیت دسترسی دارد» خریدی، این نباید رخ دهد؛ اگر رخ داد، DNS سرور را چک کن: `echo -e "nameserver 8.8.8.8\nnameserver 1.1.1.1" > /etc/resolv.conf`

### ۶.۰) لندینگ‌پیج (از ویندوز، نه روی سرور)

چون لندینگ ریپوی گیت ندارد، سه فایلش را مستقیم از کامپیوترت با `scp` بفرست
(این دستور را در PowerShell/Git Bash خودِ ویندوز بزن، نه داخل SSH سرور):

```bash
scp D:/app/shops/saas-store-landing/index.html \
    D:/app/shops/saas-store-landing/styles.css \
    D:/app/shops/saas-store-landing/script.js \
    root@SERVER_IP:/var/www/nexcart/saas-store-landing/
```
(اگر دستور چندخطی خطا داد، هر سه فایل را با `-r` یک‌جا بفرست: `scp -r D:/app/shops/saas-store-landing/* root@SERVER_IP:/var/www/nexcart/saas-store-landing/`)

### ۶.۱) فایل env بک‌اند

```bash
nano /var/www/nexcart/saas-store-backend/.env
```

این محتوا را بگذار (رمز دیتابیس و JWT را با مقادیر واقعی جایگزین کن):

```env
DATABASE_URL="postgresql://nexcart:CHANGE_ME@127.0.0.1:5432/saas_store?schema=public"
PORT=4000
NODE_ENV=production
PLATFORM_DOMAIN=nexcart.ir
JWT_SECRET=CHANGE_ME_LONG_RANDOM
JWT_EXPIRES_IN=30d
PUBLIC_BASE_URL=https://api.nexcart.ir
FRONTEND_URL=https://dash.nexcart.ir
SERVER_IP=SERVER_IP
ACME_EMAIL=you@nexcart.ir
```
(`FRONTEND_URL` باید `dash.nexcart.ir` باشد — همانجایی که پنل واقعاً سرو می‌شود؛
ریشه‌ی `nexcart.ir` لندینگ‌پیج است، نه پنل.)

برای ساختن JWT_SECRET قوی: در یک ترمینال دیگر `openssl rand -hex 32` بزن و نتیجه را جای `CHANGE_ME_LONG_RANDOM` بگذار.

ذخیره در nano: `Ctrl+O` بعد `Enter`، خروج: `Ctrl+X`.

### ۶.۲) فایل env پنل

```bash
nano /var/www/nexcart/saas-store-frontend/.env.local
```
```env
NEXT_PUBLIC_API_URL=https://api.nexcart.ir/api
```

### ۶.۳) فایل env استورفرانت

```bash
nano /var/www/nexcart/storefront-step1/.env.local
```
```env
NEXT_PUBLIC_API_URL=https://api.nexcart.ir/api
```

---

# بخش ۷ — نصب، Migrate و Build

اگر در بخش ۳ swap ساختی، این مرحله مشکلی نباید داشته باشد. اگر باز هم `Killed` دیدی، عبارت `NODE_OPTIONS="--max-old-space-size=768"` را قبل از دستور `npm install`/`npm run build` بگذار.

### ۷.۱) بک‌اند

```bash
cd /var/www/nexcart/saas-store-backend
npm install
npx prisma generate
npx prisma migrate deploy      # ساخت جدول‌ها
npm run prisma:seed            # پلن‌ها + ادمین اولیه
npm run build                  # خروجی در dist/main.js
```

### ۷.۲) پنل

```bash
cd /var/www/nexcart/saas-store-frontend
npm install
npm run build
```

### ۷.۳) استورفرانت

```bash
cd /var/www/nexcart/storefront-step1
npm install
npm run build
```

> لندینگ‌پیج نیازی به `npm install`/`build`/PM2 ندارد — استاتیک است و nginx
> مستقیم از `/var/www/nexcart/saas-store-landing` سرو می‌کند (بخش ۸).

### ۷.۴) اجرای هر سه با PM2

```bash
cd /var/www/nexcart/saas-store-backend
pm2 start deploy/ecosystem.config.js
pm2 save
pm2 startup        # دستوری که چاپ می‌کند را کپی و اجرا کن (برای اجرای خودکار بعد از ریبوت)
pm2 status         # باید هر سه سرویس "online" باشند
```

تست داخلی (روی سرور):
```bash
curl -s http://127.0.0.1:4000/api/storefront/info -H "x-store-host: x"   # باید JSON بدهد
curl -s http://127.0.0.1:3000 | head -c 100   # پنل
curl -s http://127.0.0.1:3001 | head -c 100   # استورفرانت
```

---

# بخش ۸ — Nginx

```bash
cd /var/www/nexcart/saas-store-backend/deploy/nginx

# اول اسنیپت‌های مشترک و zone های محدودسازی نرخ (بدون این‌ها کانفیگ‌ها خطا می‌دهند)
mkdir -p /etc/nginx/snippets
cp snippets/nexcart-proxy.conf snippets/nexcart-security.conf /etc/nginx/snippets/
cp conf.d/nexcart-limits.conf conf.d/nexcart-gzip.conf /etc/nginx/conf.d/

cp nexcart.ir.conf dash.nexcart.ir.conf api.nexcart.ir.conf wildcard.nexcart.ir.conf /etc/nginx/sites-available/
ln -sf /etc/nginx/sites-available/nexcart.ir.conf          /etc/nginx/sites-enabled/
ln -sf /etc/nginx/sites-available/dash.nexcart.ir.conf     /etc/nginx/sites-enabled/
ln -sf /etc/nginx/sites-available/api.nexcart.ir.conf      /etc/nginx/sites-enabled/
ln -sf /etc/nginx/sites-available/wildcard.nexcart.ir.conf /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default

mkdir -p /var/www/certbot
```

> `dash.nexcart.ir.conf` را هم اضافه کردیم (پنل روی dash است) — هنوز فعالش
> نمی‌کنیم چون به گواهی wildcard نیاز دارد که در بخش ۹.۳ صادر می‌شود؛ فعلاً
> فقط لینکش می‌کنیم و nginx تا قبل از صدور گواهی reload/test نمی‌شود.

> هنوز `nginx -t` نزن — کانفیگ‌ها به گواهی SSL ارجاع می‌دهند که در بخش بعد ساخته می‌شود. اگر همین الان `nginx -t` بزنی، خطای «cannot load certificate» می‌گیری؛ طبیعی است.

---

# بخش ۹ — گواهی SSL

از یک الگوی امن استفاده می‌کنیم: اول یک کانفیگ موقتِ فقط-HTTP، بعد گواهی‌ها را می‌گیریم، بعد کانفیگ اصلی را فعال می‌کنیم. این از خطای «مرغ‌وتخم‌مرغ» (nginx به گواهی نیاز دارد ولی گواهی به nginx سالم نیاز دارد) جلوگیری می‌کند.

### ۹.۱) کانفیگ موقت

```bash
rm -f /etc/nginx/sites-enabled/nexcart.ir.conf /etc/nginx/sites-enabled/dash.nexcart.ir.conf /etc/nginx/sites-enabled/api.nexcart.ir.conf /etc/nginx/sites-enabled/wildcard.nexcart.ir.conf
cat > /etc/nginx/sites-available/nexcart-acme.conf <<'EOF'
server {
    listen 80;
    server_name nexcart.ir www.nexcart.ir api.nexcart.ir;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 200 'ok'; }
}
EOF
ln -sf /etc/nginx/sites-available/nexcart-acme.conf /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

### ۹.۲) گواهی دامنه‌های ثابت (به‌صورت اسکریپت، برای جلوگیری از خطای پیست)

```bash
cat > /root/get-certs.sh <<'EOF'
set -e
certbot certonly --webroot -w /var/www/certbot -d nexcart.ir -d www.nexcart.ir --email you@nexcart.ir --agree-tos --no-eff-email
certbot certonly --webroot -w /var/www/certbot -d api.nexcart.ir --email you@nexcart.ir --agree-tos --no-eff-email
EOF
bash /root/get-certs.sh
```
(ایمیل داخل فایل را با ایمیل واقعی خودت جایگزین کن.)

### ۹.۳) گواهی wildcard برای `*.nexcart.ir` (DNS-01، تعاملی)

```bash
cat > /root/get-wildcard.sh <<'EOF'
certbot certonly --manual --preferred-challenges dns --cert-name nexcart.ir-wildcard -d '*.nexcart.ir' --email you@nexcart.ir --agree-tos --no-eff-email
EOF
bash /root/get-wildcard.sh
```
یک مقدار TXT می‌دهد؛ در پنل DNS دامنه یک رکورد **TXT** با نام `_acme-challenge` و همان مقدار بساز. چند دقیقه صبر کن، با این تأیید کن:
```bash
nslookup -type=TXT _acme-challenge.nexcart.ir
```
وقتی مقدار دیده شد، در ترمینال Enter بزن تا گواهی صادر شود.

### ۹.۴) فعال‌سازی کانفیگ اصلی

```bash
rm -f /etc/nginx/sites-enabled/nexcart-acme.conf
ln -sf /etc/nginx/sites-available/nexcart.ir.conf          /etc/nginx/sites-enabled/
ln -sf /etc/nginx/sites-available/dash.nexcart.ir.conf     /etc/nginx/sites-enabled/
ln -sf /etc/nginx/sites-available/api.nexcart.ir.conf      /etc/nginx/sites-enabled/
ln -sf /etc/nginx/sites-available/wildcard.nexcart.ir.conf /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

تأیید نهایی: `ls /etc/letsencrypt/live/` باید سه پوشه نشان دهد: `nexcart.ir`، `api.nexcart.ir`، `nexcart.ir-wildcard`.
(`dash.nexcart.ir` پوشه‌ی جدا ندارد — از همان گواهی `nexcart.ir-wildcard` استفاده می‌کند.)

---

# بخش ۱۰ — اولین فروشنده و فروشگاهش

1. در مرورگر برو به **https://nexcart.ir** → باید لندینگ‌پیج بالا بیاید.
2. برو به **https://dash.nexcart.ir** → پنل فروشنده باید بالا بیاید. روی **ثبت‌نام** بزن و حساب فروشنده بساز.
3. وارد داشبورد شو و **فروشگاه بساز**؛ یک **ساب‌دامین** انتخاب کن (مثلاً `myshop`).
4. فروشگاه با وضعیت «در انتظار» ساخته می‌شود. روی سرور فعالش کن:

```bash
cd /var/www/nexcart/saas-store-backend
npx ts-node prisma/activate-tenant.ts myshop
```

5. حالا برو به **https://myshop.nexcart.ir** → فروشگاه مستقل آن فروشنده بالا می‌آید ✅
6. از پنل، محصول/دسته اضافه کن؛ بلافاصله روی فروشگاه دیده می‌شوند.

> ادمین کل پلتفرم: با `SEED_ADMIN_EMAIL` و `SEED_ADMIN_PASSWORD` ساخته می‌شود (رمز پیش‌فرض وجود ندارد).

---

# بخش ۱۱ — به‌روزرسانی بعدی کد

هر وقت کد جدیدی push کردی، روی سرور:

```bash
cd /var/www/nexcart/saas-store-backend && bash deploy/scripts/deploy.sh
```
(این اسکریپت برای هر سه اپ: pull، نصب، migrate، build و ری‌استارت PM2 را انجام می‌دهد.
قبل از migration خودش بکاپ می‌گیرد و بعد از ری‌استارت `/api/health` را چک می‌کند.)

---

# بخش ۱۲ — بکاپ (اجباری، قبل از این‌که فروشگاه واقعی روی سرور بیاید)

بدون این بخش، یک `DROP` اشتباه یا از دست رفتن سرور یعنی از دست رفتن کل داده‌ی
فروشنده‌ها. این تنها چیزی در کل راهنماست که برگشت‌ناپذیر است.

### ۱۲.۱) پیش‌نیازها و رمز بکاپ

```bash
apt install -y postgresql-client rsync gnupg
openssl rand -base64 48 > /root/.nexcart-backup-pass
chmod 600 /root/.nexcart-backup-pass
```

> ⚠️ یک نسخه از محتوای `/root/.nexcart-backup-pass` را **بیرون از سرور** نگه دار
> (مثلاً در پسوردمنیجر خودت). اگر این عبارت گم شود، هیچ‌کدام از بکاپ‌های
> رمزگذاری‌شده قابل بازیابی نیستند.

### ۱۲.۲) مقصد خارج از سرور

بکاپی که فقط روی همان سرور باشد، در برابر از دست رفتن سرور محافظت نمی‌کند.
با `rclone` یک remote بساز (Backblaze B2 تا ۱۰ گیگ رایگان است، یا فضای ابری
آروان/پارس‌پک):

```bash
curl https://rclone.org/install.sh | bash
rclone config          # یک remote به اسم b2 (یا هر اسمی) بساز
```

بعد در `/var/www/nexcart/saas-store-backend/.env` اضافه کن:

```
RCLONE_REMOTE=b2:nexcart-backup
```

### ۱۲.۳) کران روزانه

```bash
crontab -e
```
```cron
0 3 * * *   bash /var/www/nexcart/saas-store-backend/deploy/scripts/backup.sh cron    >> /var/log/nexcart-backup.log 2>&1
0 */6 * * * bash /var/www/nexcart/saas-store-backend/deploy/scripts/backup.sh db-only >> /var/log/nexcart-backup.log 2>&1
```

### ۱۲.۴) تمرین بازیابی — این مرحله را رد نکن

**بکاپِ تست‌نشده بکاپ نیست.** یک بار همین حالا و بعد ماهی یک بار:

```bash
bash deploy/scripts/restore.sh /var/backups/nexcart/db/<آخرین-فایل>.dump.gpg
```

اسکریپت روی یک دیتابیس آزمایشی بازیابی می‌کند و تعداد ردیف جدول‌های اصلی را
چاپ می‌کند. همان کوئری را روی دیتابیس اصلی بزن و اعداد را مقایسه کن. اگر
خواندند، بکاپ واقعاً کار می‌کند.

---

# بخش ۱۳ — چرخش لاگ و مانیتورینگ

### ۱۳.۱) چرخش لاگ PM2

روی سرور بدون logrotate، لاگ‌ها تا پر شدن دیسک رشد می‌کنند و آن‌وقت Postgres
نوشتن را متوقف می‌کند و **همه‌ی سفارش‌ها fail می‌شوند**.

```bash
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 10M
pm2 set pm2-logrotate:retain 7
pm2 set pm2-logrotate:compress true
```

### ۱۳.۲) پاک‌سازی جدول ErrorLog

فیلتر سراسری خطا هر استثنا را در جدول `ErrorLog` می‌نویسد و این جدول سقف ندارد:

```bash
crontab -e
```
```cron
30 3 * * * psql "$DATABASE_URL" -c "DELETE FROM \"ErrorLog\" WHERE \"createdAt\" < now() - interval '30 days';" >> /var/log/nexcart-cleanup.log 2>&1
```

### ۱۳.۳) مانیتورینگ بیرونی

مانیتورینگ باید **بیرون از سرور** باشد؛ ابزاری که روی همان VPS نصب شود وقتی
سرور بخوابد چیزی به تو نمی‌گوید. در [UptimeRobot](https://uptimerobot.com)
(رایگان، ۵۰ مانیتور) این چهار آدرس را اضافه کن:

| آدرس | انتظار |
|---|---|
| `https://api.nexcart.ir/api/health` | ۲۰۰ با `{"ok":true}` |
| `https://dash.nexcart.ir` | ۲۰۰ |
| `https://<یک-فروشگاه>.nexcart.ir` | ۲۰۰ |
| `https://nexcart.ir` | ۲۰۰ |

هشدار را به یک ربات تلگرام وصل کن (رایگان و سریع‌تر از ایمیل).

---

# عیب‌یابی سریع

- **سایت بالا نمی‌آید / 502:** `pm2 status` و `pm2 logs` را ببین؛ مطمئن شو هر سه online‌اند.
- **`npm install`/`npm run build` با `Killed` شکست می‌خورد:** یعنی RAM کم است؛ برو بخش ۳ و swap بساز.
- **خطای دیتابیس:** `DATABASE_URL` و رمز Postgres را چک کن (`psql -U nexcart -d saas_store -h 127.0.0.1`). اگر رمز کاراکتر خاص دارد، URL-encode کن.
- **ساب‌دامین «فروشگاه پیدا نشد»:** فروشگاه را با `activate-tenant.ts` فعال کرده‌ای؟ و رکورد `*` DNS ست است؟
- **خطای SSL در ساب‌دامین:** گواهی wildcard (بخش ۹.۳) صادر و در `wildcard.nexcart.ir.conf` مسیرش درست است؟
- **certbot خطای ۵۲۲ یا timeout می‌دهد:** اگر از Cloudflare استفاده می‌کنی، پراکسی (ابر نارنجی) را موقتاً خاموش کن.
- **nginx reload نمی‌شود:** `nginx -t` پیام خطا را دقیق می‌گوید (معمولاً مسیر گواهی).
- **لاگ‌ها:** بک‌اند/پنل/استورفرانت → `pm2 logs`؛ Nginx → `tail -f /var/log/nginx/error.log`.
- **دستورهای چندخطی که کپی می‌کنی خطای `command not found` می‌دهند:** پیست چندخطی خراب شده؛ دستور را تک‌خطی بزن یا مثل بخش ۹ در یک فایل اسکریپت با heredoc (`<<'EOF' ... EOF`) بنویس و اجرا کن.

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

- [ ] بخش ۰: کد را push کردم و هر سه ریپو در دسترس‌اند
- [ ] بخش ۱: چهار رکورد A (شامل `*`) را با IP سرور جدید ساختم/به‌روز کردم
- [ ] بخش ۲: با SSH به سرور وصل شدم
- [ ] بخش ۳: `free -h` را چک کردم و در صورت نیاز swap ساختم
- [ ] بخش ۴: Node/PM2/Nginx/Postgres/Certbot نصب شد
- [ ] بخش ۵: دیتابیس و کاربر ساخته شد
- [ ] بخش ۶: کد کلون و فایل‌های env پر شدند
- [ ] بخش ۷: هر سه نصب/migrate/build و با PM2 اجرا شدند
- [ ] بخش ۸: اسنیپت‌ها + zone های rate limit + کانفیگ Nginx گذاشته شد
- [ ] بخش ۹: SSL ثابت + wildcard صادر شد و nginx reload شد
- [ ] بخش ۱۰: اولین فروشگاه ساخته و فعال شد و روی ساب‌دامین بالا آمد
- [ ] بخش ۱۲: بکاپ خودکار فعال شد **و یک بار بازیابی تست شد**
- [ ] بخش ۱۲: عبارت عبور بکاپ را جایی بیرون از سرور ذخیره کردم
- [ ] بخش ۱۳: pm2-logrotate نصب شد و مانیتورینگ بیرونی روی `/api/health` ست شد
