#!/usr/bin/env bash
# آماده‌سازی سرور اوبونتو ۲۲/۲۴ برای nexcart.ir
# یک‌بار اجرا شود (با sudo). idempotent تا حد امکان.
set -euo pipefail

echo "==> swap (برای سرورهای کم‌رم؛ اگر از قبل swap دارید رد می‌شود)"
if [ "$(swapon --show | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl vm.swappiness=20
  echo 'vm.swappiness=20' >> /etc/sysctl.conf
fi
free -h

echo "==> به‌روزرسانی و ابزار پایه"
apt-get update
apt-get install -y curl git nginx ufw

echo "==> Node.js 20 (NodeSource)"
if ! command -v node >/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

echo "==> PM2"
npm i -g pm2

echo "==> PostgreSQL"
apt-get install -y postgresql postgresql-contrib

echo "==> Certbot"
apt-get install -y certbot python3-certbot-nginx

echo "==> فایروال (SSH + HTTP + HTTPS)"
ufw allow OpenSSH || true
ufw allow 'Nginx Full' || true
yes | ufw enable || true

echo "==> ساخت دیتابیس و کاربر (رمز را عوض کن!)"
sudo -u postgres psql <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='nexcart') THEN
    CREATE ROLE nexcart LOGIN PASSWORD 'CHANGE_ME';
  END IF;
END $$;
SELECT 'CREATE DATABASE saas_store OWNER nexcart'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='saas_store')\gexec
SQL

echo "==> پوشه‌ی ACME webroot"
mkdir -p /var/www/certbot

echo "==> نصب snippetهای Nginx"
# بدون این‌ها، هر کانفیگی که include snippets/nexcart-security.conf دارد
# (از جمله کانفیگ دامین‌های اختصاصی) باعث رد شدن nginx -t می‌شود.
mkdir -p /etc/nginx/snippets
cp "$(dirname "$0")/../nginx/snippets/"*.conf /etc/nginx/snippets/

echo "==> نصب اسکریپت‌های دامین اختصاصی"
cp "$(dirname "$0")/../provision-domain.sh"   /usr/local/bin/
cp "$(dirname "$0")/../deprovision-domain.sh" /usr/local/bin/
chown root:root /usr/local/bin/provision-domain.sh /usr/local/bin/deprovision-domain.sh
chmod 750       /usr/local/bin/provision-domain.sh /usr/local/bin/deprovision-domain.sh

echo "==> پوشه‌ی پروژه"
mkdir -p /var/www/nexcart

echo "تمام شد. حالا سه ریپو را در /var/www/nexcart کلون کن و deploy.sh را اجرا کن."
echo "یادت نرود رمز Postgres را در DATABASE_URL هم‌خوان کنی (فقط حروف/عدد بگذار تا نیاز به URL-encode نباشد)."
