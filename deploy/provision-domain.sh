#!/usr/bin/env bash
#
# provision-domain.sh  (نسخه‌ی اصلاح‌شده)
# صدور SSL با Let's Encrypt و ساخت کانفیگ Nginx برای دامین اختصاصی فروشنده.
#
# نصب:   sudo cp provision-domain.sh /usr/local/bin/
#        sudo chown root:root /usr/local/bin/provision-domain.sh
#        sudo chmod 750 /usr/local/bin/provision-domain.sh
# صدا زدن: sudo /usr/local/bin/provision-domain.sh <domain>
#
# تفاوت‌ها با نسخه‌ی قبلی:
#  1) www فقط وقتی به گواهی اضافه می‌شود که واقعاً DNS داشته باشد.
#     (قبلاً اگر فروشنده رکورد www نمی‌گذاشت، کل صدور گواهی fail می‌شد.)
#  2) اگر دامین خودش ساب‌دامین باشد (shop.example.com) اصلاً www اضافه نمی‌شود.
#  3) کانفیگ در sites-available نوشته و symlink می‌شود؛ اگر nginx -t رد شد،
#     rollback می‌شود تا reloadهای بعدی (مثل certbot renew) خراب نشوند.
#  4) www → apex ریدایرکت می‌شود (یک canonical برای SEO).
#  5) snippet امنیتی پلتفرم include می‌شود.
#
set -euo pipefail

DOMAIN="${1:-}"
ACME_EMAIL="${ACME_EMAIL:r.hamapovr@gmail.com}"
UPSTREAM="http://127.0.0.1:3001"          # استورفرانت — نه پنل
NGINX_AVAILABLE="/etc/nginx/sites-available"
NGINX_ENABLED="/etc/nginx/sites-enabled"
WEBROOT="/var/www/certbot"

# ---- اعتبارسنجی ورودی ----
if [[ ! "$DOMAIN" =~ ^([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$ ]]; then
  echo "Invalid domain: $DOMAIN" >&2
  exit 1
fi
if [[ ${#DOMAIN} -gt 253 ]]; then
  echo "Domain too long" >&2
  exit 1
fi

AVAIL="${NGINX_AVAILABLE}/${DOMAIN}.conf"
LINK="${NGINX_ENABLED}/${DOMAIN}.conf"
BACKUP="/tmp/${DOMAIN}.conf.bak.$$"

mkdir -p "$WEBROOT" "$NGINX_AVAILABLE"

# ---- تصمیم درباره‌ی www ----
# فقط برای دامین apex (دو جزئی مثل example.com یا example.co.ir) www را در نظر بگیر.
DOT_COUNT=$(awk -F. '{print NF-1}' <<< "$DOMAIN")
WWW_NAMES=""
CERT_ARGS=(-d "$DOMAIN")

if [[ "$DOMAIN" != www.* && "$DOT_COUNT" -le 2 ]]; then
  # آیا www واقعاً DNS دارد؟ اگر نه، به گواهی اضافه‌اش نکن.
  if getent hosts "www.${DOMAIN}" >/dev/null 2>&1; then
    WWW_NAMES=" www.${DOMAIN}"
    CERT_ARGS+=(-d "www.${DOMAIN}")
    echo "www.${DOMAIN} resolves — به گواهی اضافه می‌شود"
  else
    echo "www.${DOMAIN} رکورد DNS ندارد — بدون www ادامه می‌دهیم"
  fi
fi

# ---- rollback در صورت هر خطا ----
restore() {
  if [[ -f "$BACKUP" ]]; then
    mv "$BACKUP" "$AVAIL"
  else
    rm -f "$AVAIL" "$LINK"
  fi
  nginx -t >/dev/null 2>&1 && systemctl reload nginx || true
}
[[ -f "$AVAIL" ]] && cp "$AVAIL" "$BACKUP"
trap 'echo "provision failed for ${DOMAIN}, rolling back" >&2; restore' ERR

# ---- مرحله ۱: کانفیگ موقت HTTP برای ACME challenge ----
cat > "$AVAIL" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN}${WWW_NAMES};
    location /.well-known/acme-challenge/ { root ${WEBROOT}; }
    location / { return 404; }
}
EOF
ln -sfn "$AVAIL" "$LINK"
nginx -t && systemctl reload nginx

# ---- مرحله ۲: صدور گواهی ----
certbot certonly --webroot -w "$WEBROOT" \
  "${CERT_ARGS[@]}" \
  --non-interactive --agree-tos -m "$ACME_EMAIL" \
  --keep-until-expiring

# ---- مرحله ۳: کانفیگ کامل HTTPS ----
WWW_REDIRECT=""
if [[ -n "$WWW_NAMES" ]]; then
  WWW_REDIRECT=$(cat <<EOF

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name www.${DOMAIN};
    ssl_certificate     /etc/letsencrypt/live/${DOMAIN}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${DOMAIN}/privkey.pem;
    return 301 https://${DOMAIN}\$request_uri;
}
EOF
)
fi

cat > "$AVAIL" <<EOF
# دامین اختصاصی فروشنده — ساخته‌شده توسط provision-domain.sh
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN}${WWW_NAMES};
    location /.well-known/acme-challenge/ { root ${WEBROOT}; }
    location / { return 301 https://${DOMAIN}\$request_uri; }
}
${WWW_REDIRECT}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name ${DOMAIN};

    ssl_certificate     /etc/letsencrypt/live/${DOMAIN}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${DOMAIN}/privkey.pem;

    include snippets/nexcart-security.conf;
    add_header X-Frame-Options "SAMEORIGIN" always;

    location /.well-known/acme-challenge/ { root ${WEBROOT}; }

    location / {
        proxy_pass ${UPSTREAM};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;                 # حیاتی: تشخیص فروشگاه از روی همین
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
    }
}
EOF

ln -sfn "$AVAIL" "$LINK"
nginx -t && systemctl reload nginx

trap - ERR
rm -f "$BACKUP"
echo "Provisioned ${DOMAIN}"