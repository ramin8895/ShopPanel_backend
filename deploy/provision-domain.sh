#!/usr/bin/env bash
#
# provision-domain.sh
# صدور SSL با Let's Encrypt و ساخت کانفیگ Nginx برای دامین اختصاصی فروشنده.
#
# نصب:   sudo cp deploy/provision-domain.sh /usr/local/bin/
#        sudo chown root:root /usr/local/bin/provision-domain.sh
#        sudo chmod 750 /usr/local/bin/provision-domain.sh
# صدا زدن: sudo /usr/local/bin/provision-domain.sh <domain>
#
# پیش‌نیاز: snippets پلتفرم باید در /etc/nginx/snippets/ نصب شده باشند.
#
set -Eeuo pipefail
# چرا -E؟ بدون آن، trap ERR داخل توابع اجرا نمی‌شود و rollback بی‌صدا رد می‌شود.

DOMAIN="${1:-}"
# ایمیل ثابت نوشته شده، نه از محیط: sudo متغیرهای محیطی را پاک می‌کند.
ACME_EMAIL="r.hamapovr@gmail.com"
UPSTREAM="http://127.0.0.1:3001"          # استورفرانت — نه پنل
NGINX_AVAILABLE="/etc/nginx/sites-available"
NGINX_ENABLED="/etc/nginx/sites-enabled"
WEBROOT="/var/www/certbot"

# ---- اعتبارسنجی ورودی (دفاع لایه‌دوم در برابر injection) ----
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

# ---- بررسی پیش‌نیاز: snippet امنیتی ----
# اگر نباشد، nginx -t بعد از نوشتن کانفیگ رد می‌شود. بهتر است همین اول با
# پیام واضح بمیریم تا وسط کار با خطای مبهم nginx روبه‌رو نشویم.
if [[ ! -f /etc/nginx/snippets/nexcart-security.conf ]]; then
  echo "خطا: /etc/nginx/snippets/nexcart-security.conf وجود ندارد." >&2
  echo "نصب: sudo cp deploy/nginx/snippets/*.conf /etc/nginx/snippets/" >&2
  exit 1
fi

# ---- reload امن ----
# چرا تابع و نه «nginx -t && systemctl reload nginx»؟
# در bash، اگر دستوری عضو یک لیست && باشد و آخرین دستور آن نباشد، شکستش
# نه set -e را فعال می‌کند نه trap ERR را. یعنی کانفیگ خرابِ ردشده در
# sites-enabled می‌ماند، rollback اجرا نمی‌شود، و اسکریپت با «موفقیت»
# تمام می‌شود. با تابع، این یک دستور ساده است و شکستش واقعاً trap را می‌زند.
reload_nginx() {
  nginx -t
  systemctl reload nginx
}

# ---- تصمیم درباره‌ی www ----
# فقط برای دامین apex (مثل example.com) www را در نظر بگیر، و فقط اگر
# واقعاً DNS داشته باشد — وگرنه certbot کل گواهی را fail می‌کند.
DOT_COUNT=$(awk -F. '{print NF-1}' <<< "$DOMAIN")
WWW_NAMES=""
CERT_ARGS=(-d "$DOMAIN")

if [[ "$DOMAIN" != www.* && "$DOT_COUNT" -le 2 ]]; then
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
  echo "provision failed for ${DOMAIN}, rolling back" >&2
  if [[ -f "$BACKUP" ]]; then
    mv "$BACKUP" "$AVAIL"
  else
    rm -f "$AVAIL" "$LINK"
  fi
  # اینجا عمداً && است: اگر reload هم خراب باشد کاری از دست ما برنمی‌آید
  # و نباید خودِ rollback را بترکانیم.
  nginx -t >/dev/null 2>&1 && systemctl reload nginx || true
}
[[ -f "$AVAIL" ]] && cp "$AVAIL" "$BACKUP"
trap restore ERR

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
reload_nginx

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
    # پیش‌نمایش زنده‌ی قالب در پنل (iframe از dash.nexcart.ir) — به‌جای X-Frame-Options.
    # فقط frame-ancestors؛ بقیه‌ی CSP عمداً خالی است (نماد اعتماد فروشنده‌ها).
    add_header Content-Security-Policy "frame-ancestors 'self' https://dash.nexcart.ir" always;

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
reload_nginx

trap - ERR
rm -f "$BACKUP"
echo "Provisioned ${DOMAIN}"
