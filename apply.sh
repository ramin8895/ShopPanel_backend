#!/usr/bin/env bash
#
# apply.sh — اعمال اصلاحات دامین اختصاصی روی سرور.
#
# استفاده:
#   cd /var/www/nexcart/saas-store-backend
#   bash /path/to/apply.sh
#
# چه می‌کند:
#   ۱. snippetهای Nginx را در /etc/nginx/snippets/ نصب می‌کند
#   ۲. provision/deprovision اصلاح‌شده را در /usr/local/bin/ می‌گذارد
#   ۳. صحت همه چیز را تأیید می‌کند
#
# idempotent است — اجرای چندباره‌اش بی‌خطر است.
#
set -Eeuo pipefail

REPO="${REPO:-/var/www/nexcart/saas-store-backend}"

if [[ $EUID -ne 0 ]]; then
  echo "با sudo یا root اجرا کن" >&2
  exit 1
fi

if [[ ! -d "$REPO/deploy" ]]; then
  echo "پوشه‌ی $REPO/deploy پیدا نشد. REPO=... را ست کن." >&2
  exit 1
fi

echo "==> ۱/۴ نصب snippetهای Nginx"
mkdir -p /etc/nginx/snippets
cp "$REPO/deploy/nginx/snippets/"*.conf /etc/nginx/snippets/
ls -1 /etc/nginx/snippets/

echo "==> ۲/۴ نصب اسکریپت‌های دامین"
for s in provision-domain.sh deprovision-domain.sh; do
  # قبل از نصب، syntax را چک کن — بهتر از کشف خطا وسط کار روی یک دامین واقعی
  bash -n "$REPO/deploy/$s"
  cp "$REPO/deploy/$s" /usr/local/bin/
  chown root:root "/usr/local/bin/$s"
  chmod 750 "/usr/local/bin/$s"
  echo "    $s نصب شد"
done

echo "==> ۳/۴ تست کانفیگ Nginx"
nginx -t
systemctl reload nginx

echo "==> ۴/۴ بررسی نهایی"
# مطمئن شو اصلاحات واقعاً در فایل نصب‌شده هستند
fail=0
grep -q 'set -Eeuo pipefail'   /usr/local/bin/provision-domain.sh || { echo "    ✗ set -E اعمال نشده"; fail=1; }
grep -q 'reload_nginx()'       /usr/local/bin/provision-domain.sh || { echo "    ✗ تابع reload_nginx نیست"; fail=1; }
grep -q '^DOMAIN='             /usr/local/bin/provision-domain.sh || { echo "    ✗ خط DOMAIN نیست"; fail=1; }
grep -qE '^ACME_EMAIL="[^{]+@' /usr/local/bin/provision-domain.sh || { echo "    ✗ ACME_EMAIL درست نیست"; fail=1; }

if [[ $fail -eq 0 ]]; then
  echo "    ✓ همه چیز درست است"
else
  echo "خطا: فایل نصب‌شده ناقص است." >&2
  exit 1
fi

echo
echo "تمام شد."
echo "قدم بعد: DEPROVISION_SCRIPT را در .env چک کن، بعد:"
echo "  pm2 restart nexcart-api --update-env"
