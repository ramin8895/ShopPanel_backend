#!/usr/bin/env bash
#
# provision-domain.sh
# صدور SSL با Let's Encrypt و ساخت کانفیگ Nginx برای یک دامین.
#
# نصب در: /usr/local/bin/provision-domain.sh
# دسترسی: chmod 750 و مالکیت root
# فراخوانی توسط اپ:  sudo /usr/local/bin/provision-domain.sh <domain>
#
# در sudoers (با visudo) فقط همین دستور مجاز شود، نه دسترسی کامل root.
#
set -euo pipefail

DOMAIN="${1:-}"
ACME_EMAIL="you@nexcart.ir"          # ایمیل برای Let's Encrypt (عوض کن)
UPSTREAM="http://127.0.0.1:3001"     # استورفرانت (فروشگاه‌ها) — نه پنل!
NGINX_SITES="/etc/nginx/sites-enabled"
WEBROOT="/var/www/certbot"

# ---- اعتبارسنجی ورودی (دفاع لایه‌دوم در برابر injection) ----
if [[ ! "$DOMAIN" =~ ^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$ ]]; then
  echo "Invalid domain: $DOMAIN" >&2
  exit 1
fi

mkdir -p "$WEBROOT"

# ---- مرحله ۱: کانفیگ موقت HTTP برای ACME challenge ----
cat > "${NGINX_SITES}/${DOMAIN}.conf" <<EOF
server {
    listen 80;
    server_name ${DOMAIN} www.${DOMAIN};
    location /.well-known/acme-challenge/ { root ${WEBROOT}; }
    location / { return 301 https://\$host\$request_uri; }
}
EOF

nginx -t && systemctl reload nginx

# ---- مرحله ۲: صدور certificate ----
certbot certonly --webroot -w "$WEBROOT" \
  -d "$DOMAIN" -d "www.${DOMAIN}" \
  --non-interactive --agree-tos -m "$ACME_EMAIL" \
  --keep-until-expiring

# ---- مرحله ۳: کانفیگ کامل HTTPS ----
cat > "${NGINX_SITES}/${DOMAIN}.conf" <<EOF
server {
    listen 80;
    server_name ${DOMAIN} www.${DOMAIN};
    location /.well-known/acme-challenge/ { root ${WEBROOT}; }
    location / { return 301 https://\$host\$request_uri; }
}
server {
    listen 443 ssl http2;
    server_name ${DOMAIN} www.${DOMAIN};

    ssl_certificate     /etc/letsencrypt/live/${DOMAIN}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${DOMAIN}/privkey.pem;

    location / {
        proxy_pass ${UPSTREAM};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;              # مهم: دامنه‌ی اختصاصی منتقل شود تا فروشگاه resolve شود
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
    }
}
EOF

nginx -t && systemctl reload nginx
echo "Provisioned ${DOMAIN}"
