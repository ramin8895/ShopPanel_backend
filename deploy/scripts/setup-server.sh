#!/usr/bin/env bash
# آماده‌سازی سرور اوبونتو ۲۲/۲۴ برای calendro.ir
# یک‌بار اجرا شود (با sudo). idempotent تا حد امکان.
set -euo pipefail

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
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='calendro') THEN
    CREATE ROLE calendro LOGIN PASSWORD 'CHANGE_ME';
  END IF;
END $$;
SELECT 'CREATE DATABASE saas_store OWNER calendro'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname='saas_store')\gexec
SQL

echo "==> پوشه‌ی ACME webroot"
mkdir -p /var/www/certbot

echo "==> پوشه‌ی پروژه"
mkdir -p /var/www/calendro

echo "تمام شد. حالا سه ریپو را در /var/www/calendro کلون کن و deploy.sh را اجرا کن."
echo "یادت نرود رمز Postgres را در DATABASE_URL هم‌خوان کنی."
