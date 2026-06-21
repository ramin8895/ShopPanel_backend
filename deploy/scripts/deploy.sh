#!/usr/bin/env bash
# Build و راه‌اندازی/به‌روزرسانی هر سه سرویس.
# اجرا از هر جا:  bash deploy.sh
# پیش‌نیاز: setup-server.sh اجرا شده، سه ریپو کلون شده، فایل‌های env گذاشته شده‌اند.
set -euo pipefail

BASE=/var/www/calendro
API="$BASE/saas-store-backend"
PANEL="$BASE/saas-store-frontend"
STORE="$BASE/storefront-step1"

echo "==> بک‌اند: pull + install + migrate + build"
cd "$API"
git pull --ff-only || true
npm ci
npx prisma generate
npx prisma migrate deploy
# داده‌های اولیه (پلن‌ها + سوپرادمین) — فقط بار اول لازم است، idempotent
npm run prisma:seed || true
npm run build

echo "==> پنل: pull + install + build"
cd "$PANEL"
git pull --ff-only || true
npm ci
npm run build

echo "==> استورفرانت: pull + install + build"
cd "$STORE"
git pull --ff-only || true
npm ci
npm run build

echo "==> PM2"
cd "$API"
pm2 startOrReload deploy/ecosystem.config.js
pm2 save

echo "==> Nginx reload"
nginx -t && systemctl reload nginx

echo "✅ deploy کامل شد."
