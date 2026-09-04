#!/usr/bin/env bash
#
# deprovision-domain.sh
# حذف کانفیگ Nginx و گواهی یک دامین اختصاصی.
# صدا زدن: sudo /usr/local/bin/deprovision-domain.sh <domain>
#
set -Eeuo pipefail

DOMAIN="${1:-}"
NGINX_AVAILABLE="/etc/nginx/sites-available"
NGINX_ENABLED="/etc/nginx/sites-enabled"

if [[ ! "$DOMAIN" =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$ ]]; then
  echo "Invalid domain: $DOMAIN" >&2
  exit 1
fi

rm -f "${NGINX_ENABLED}/${DOMAIN}.conf" "${NGINX_AVAILABLE}/${DOMAIN}.conf"

# همان دلیل provision: با && شکستِ nginx -t نه set -e را فعال می‌کند نه
# ERR را، پس بی‌صدا رد می‌شد.
nginx -t
systemctl reload nginx

# گواهی را حذف می‌کنیم تا certbot renew بی‌خود برای دامینی که دیگر به ما
# اشاره نمی‌کند تلاش (و fail) نکند.
if certbot certificates 2>/dev/null | grep -q "Certificate Name: ${DOMAIN}$"; then
  certbot delete --cert-name "$DOMAIN" --non-interactive
fi

echo "Deprovisioned ${DOMAIN}"
