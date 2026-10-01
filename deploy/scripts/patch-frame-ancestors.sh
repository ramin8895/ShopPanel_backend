#!/usr/bin/env bash
#
# patch-frame-ancestors.sh — یک‌بار بعد از دیپلوی ۹ مهر ۱۴۰۵ اجرا شود.
#
# پیش‌نمایش زنده‌ی قالب در پنل، استورفرانت را داخل iframe از dash.nexcart.ir باز می‌کند.
# هدر قدیمی X-Frame-Options "SAMEORIGIN" این را مسدود می‌کند. این اسکریپت در کانفیگ
# wildcard و همه‌ی دامنه‌های اختصاصی (فقط بلاک‌هایی که به استورفرانت 3001 می‌روند)
# آن هدر را با CSP frame-ancestors عوض می‌کند. کانفیگ پنل و لندینگ دست نمی‌خورند.
#
#   sudo bash deploy/scripts/patch-frame-ancestors.sh
#
# idempotent است؛ اگر nginx -t شکست بخورد همه‌ی فایل‌ها برگردانده می‌شوند.
set -Eeuo pipefail

[[ $EUID -eq 0 ]] || { echo "با sudo اجرا کن" >&2; exit 1; }

DIR="${NGINX_AVAILABLE:-/etc/nginx/sites-available}"
NEW="add_header Content-Security-Policy \"frame-ancestors 'self' https://dash.nexcart.ir\" always;"
BK="/tmp/nx-frame-backup-$$"
mkdir -p "$BK"
changed=()

for f in "$DIR"/*; do
  [[ -f "$f" ]] || continue
  grep -q '127.0.0.1:3001\|localhost:3001' "$f" || continue          # فقط استورفرانت
  grep -q 'X-Frame-Options' "$f" || continue
  cp -p "$f" "$BK/$(basename "$f")"
  sed -i -E "s#add_header[[:space:]]+X-Frame-Options[[:space:]]+\"?SAMEORIGIN\"?[[:space:]]*(always)?;#${NEW//&/\\&}#" "$f"
  changed+=("$f")
done

if [[ ${#changed[@]} -eq 0 ]]; then
  echo "چیزی برای تغییر نبود (قبلاً اعمال شده)."
  exit 0
fi

if nginx -t; then
  systemctl reload nginx
  echo "✅ ${#changed[@]} فایل به‌روز شد:"
  printf '   %s\n' "${changed[@]}"
else
  echo "❌ nginx -t شکست خورد؛ برگرداندن…" >&2
  for f in "${changed[@]}"; do cp -p "$BK/$(basename "$f")" "$f"; done
  nginx -t && systemctl reload nginx
  exit 1
fi
