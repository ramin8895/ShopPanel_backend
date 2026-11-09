#!/usr/bin/env bash
# همگام‌سازی «IPهای بلاک‌شده‌ی ادمین» با nginx — هر دقیقه از cron.
#
# نصب (یک بار):
#   install -m 755 deploy/scripts/security-sync.sh /usr/local/bin/nexcart-security-sync
#   install -d -m 750 /etc/nexcart
#   cat > /etc/nexcart/security.env <<'ENV'
#   SECURITY_INTERNAL_KEY=<همان مقدار .env بک‌اند>
#   SECURITY_INTERNAL_URL=http://127.0.0.1:4000/api
#   ENV
#   chmod 600 /etc/nexcart/security.env
#   echo '* * * * * root /usr/local/bin/nexcart-security-sync >> /var/log/nexcart-security-sync.log 2>&1' > /etc/cron.d/nexcart-security
#
# ایمن‌سازی: اگر بک‌اند جواب ندهد یا خروجی نامعتبر باشد، فایل قبلی دست‌نخورده می‌ماند؛
# nginx فقط وقتی reload می‌شود که محتوا واقعاً عوض شده و `nginx -t` موفق باشد.
set -euo pipefail

ENV_FILE="${NEXCART_SECURITY_ENV:-/etc/nexcart/security.env}"
GEO="${NEXCART_GEO_FILE:-/etc/nginx/nexcart-blocklist.geo}"

# shellcheck disable=SC1090
source "$ENV_FILE"
: "${SECURITY_INTERNAL_KEY:?missing in $ENV_FILE}"
URL="${SECURITY_INTERNAL_URL:-http://127.0.0.1:4000/api}/internal/security/blocklist?format=geo"

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

if ! curl -fsS --max-time 10 -H "x-security-key: $SECURITY_INTERNAL_KEY" "$URL" -o "$TMP"; then
  echo "$(date -Is) fetch failed, keeping current list"
  exit 0
fi

# فقط خط‌هایی با شکل «<ip> 1;» (IPv4/IPv6)؛ هر چیز دیگر یعنی پاسخ خراب
if grep -qvE '^[0-9a-fA-F:.]+ 1;$|^$' "$TMP"; then
  echo "$(date -Is) invalid response, keeping current list"
  exit 0
fi

touch "$GEO"
if cmp -s "$TMP" "$GEO"; then exit 0; fi

cp "$GEO" "$GEO.bak"
cp "$TMP" "$GEO"
if nginx -t >/dev/null 2>&1; then
  systemctl reload nginx
  echo "$(date -Is) updated: $(grep -c ' 1;' "$GEO" || true) blocked IPs"
else
  cp "$GEO.bak" "$GEO"
  echo "$(date -Is) nginx -t failed, reverted"
fi
