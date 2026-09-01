#!/usr/bin/env bash
#
# deprovision-domain.sh
# حذف کانفیگ Nginx و (اختیاری) گواهی یک دامین اختصاصی.
# صدا زدن: sudo /usr/local/bin/deprovision-domain.sh <domain>
#
# چرا لازم است: DomainsService.remove فقط رکورد دیتابیس را پاک می‌کند.
# بدون این اسکریپت، Nginx همچنان آن دامین را به استورفرانت پروکسی می‌کند و
# resolveTenant با 404 جواب می‌دهد — یعنی یک سایتِ خراب باقی می‌ماند.
#
set -euo pipefail

DOMAIN="${1:-}"
NGINX_AVAILABLE="/etc/nginx/sites-available"
NGINX_ENABLED="/etc/nginx/sites-enabled"

if [[ ! "$DOMAIN" =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$ ]]; then
  echo "Invalid domain: $DOMAIN" >&2
  exit 1
fi

rm -f "${NGINX_ENABLED}/${DOMAIN}.conf" "${NGINX_AVAILABLE}/${DOMAIN}.conf"
nginx -t && systemctl reload nginx

# گواهی را حذف می‌کنیم تا certbot renew بی‌خود برای دامینی که دیگر به ما
# اشاره نمی‌کند تلاش (و fail) نکند.
if certbot certificates 2>/dev/null | grep -q "Certificate Name: ${DOMAIN}$"; then
  certbot delete --cert-name "$DOMAIN" --non-interactive
fi

echo "Deprovisioned ${DOMAIN}"

