# دیپلوی خودکار با GitHub Actions

هر بار روی `main` یکی از چهار ریپو چیزی merge/push شود، workflow همان ریپو اجرا می‌شود:
چک تایپ (`tsc` یا بیلد) → دیپلوی روی سرور. اجرای دستی هم از تب Actions (Run workflow) ممکن است.

| ریپو | کجا build می‌شود | روی سرور |
|---|---|---|
| ShopPanel_backend | سرور | `saas-store-backend`: `npm ci` → (بکاپ) → `prisma migrate deploy` → build → `pm2 restart nexcart-api` → چک `/api/health` |
| ShopPanel (پنل) | سرور | `saas-store-frontend`: `npm ci` → build → `pm2 restart nexcart-panel` |
| ShopPanel_storefront | سرور | `storefront-step1`: `npm ci` → build → `pm2 restart nexcart-storefront` |
| ShopPanel_landing | GitHub | `out/` با rsync به `/var/www/nexcart/saas-store-landing` (قبلش بکاپ) + پاک‌کردن کش Cloudflare (اختیاری) |

روی سرور یک قفل (`flock`) هست؛ اگر چند ریپو هم‌زمان merge شوند به‌نوبت اجرا می‌شوند.
اگر مایگریشن شکست بخورد، همان‌جا متوقف می‌شود و نسخه‌ی قبلی بالا می‌ماند.
SHA قبل از هر دیپلوی در `/var/www/nexcart/.last-good-<پوشه>` ثبت می‌شود.

## راه‌اندازی یک‌باره

### ۱) کلید SSH مخصوص دیپلوی (روی لپ‌تاپ خودت)
```bash
ssh-keygen -t ed25519 -f nexcart-deploy -C "github-actions-deploy" -N ""
# کلید عمومی را به کاربر nexcart روی سرور اضافه کن:
ssh-copy-id -i nexcart-deploy.pub nexcart@185.55.226.152     # یا دستی داخل ~nexcart/.ssh/authorized_keys
ssh-keyscan -p 22 185.55.226.152 > known_hosts.txt             # اثر انگشت سرور
```
> ورود با کاربر `nexcart` است، نه root. فایل `nexcart-deploy` (کلید خصوصی) را بعد از ثبت در secrets از لپ‌تاپ پاک کن.

### ۲) روی سرور
```bash
# لندینگ: کاربر nexcart باید بتواند داخل ریشه‌ی لندینگ بنویسد
sudo chown -R nexcart: /var/www/nexcart/saas-store-landing
# (اختیاری) بکاپ قبل از مایگریشن: فقط همین یک دستور را بدون رمز مجاز کن
echo 'nexcart ALL=(root) NOPASSWD: /bin/bash /var/www/nexcart/saas-store-backend/deploy/scripts/backup.sh pre-deploy' | sudo tee /etc/sudoers.d/nexcart-deploy-backup
sudo chmod 440 /etc/sudoers.d/nexcart-deploy-backup && sudo visudo -c
# تست: کاربر nexcart با ssh -l (login shell) باید pm2 و node را ببیند
sudo -u nexcart bash -lc 'pm2 -v && node -v && git -C /var/www/nexcart/saas-store-backend fetch --dry-run'
```
git پوشه‌های پروژه با کاربر nexcart باید بتواند fetch کند (توکن فقط‌خواندنی؛ برای چهار ریپو، `storefront-step1` و `saas-store-frontend` هم).
اگر پوشه‌ی لندینگِ git روی سرور (`landing-next`) دیگر لازم نیست می‌توانی حذفش کنی؛ build لندینگ روی GitHub انجام می‌شود.

### ۳) Secrets (برای **هر چهار ریپو**، Settings → Secrets and variables → Actions)
با `gh` (یک بار برای هر ریپو):
```bash
for r in ShopPanel_backend ShopPanel ShopPanel_storefront ShopPanel_landing; do
  gh secret set SSH_HOST        -R ramin8895/$r -b "185.55.226.152"
  gh secret set SSH_PORT        -R ramin8895/$r -b "22"
  gh secret set SSH_USER        -R ramin8895/$r -b "nexcart"
  gh secret set SSH_KEY         -R ramin8895/$r < nexcart-deploy
  gh secret set SSH_KNOWN_HOSTS -R ramin8895/$r < known_hosts.txt
done
# فقط لندینگ و فقط اگر پاک‌کردن خودکار کش Cloudflare را می‌خواهی (توکن با دسترسی Cache Purge):
gh secret set CF_ZONE_ID   -R ramin8895/ShopPanel_landing -b "<zone id>"
gh secret set CF_API_TOKEN -R ramin8895/ShopPanel_landing -b "<token>"
```
Workflow ها از `environment: production` استفاده می‌کنند. اگر نخواستی تأیید دستی داشته باشی، environment را بدون Required reviewers بساز (یا بگذار خودکار ساخته شود). برای تأیید دستی قبل از هر دیپلوی، در Settings → Environments → production گزینه‌ی Required reviewers را روشن کن.

## نکته‌ها
- ترتیب: اگر تغییر بک‌اند و ویترین/پنل با هم merge شوند، ممکن است ویترین یک دقیقه زودتر از بک‌اند بالا بیاید. تغییرات این پروژه افزایشی‌اند (فیلد اختیاری)، پس مشکلی پیش نمی‌آید؛ برای تغییر ناسازگار اول بک‌اند را merge کن.
- build روی خود سرور (۴ گیگ رم) انجام می‌شود و در زمان build ثانیه‌هایی سایت کند می‌شود؛ مثل `deploy.sh` قبلی. وقتی سرور قوی‌تر شد می‌شود build را به GitHub برد.
- برگشت: `cd /var/www/nexcart/<پوشه> && git reset --hard $(cut -d= -f2 ../.last-good-<پوشه>) && npm ci && npm run build && pm2 restart <نام>`
