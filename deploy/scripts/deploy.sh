#!/usr/bin/env bash
#
# deploy.sh — به‌روزرسانی کامل nexcart.ir روی سرور
# هر سه اپ را به آخرین نسخه می‌برد: pull → install → (بک‌اند: migrate) → build → restart
#
# اجرا روی سرور:  bash deploy/scripts/deploy.sh
#
# نکته: کل بدنه داخل تابع main() است تا اگر همین فایل هنگام اجرا با git
# به‌روز شد (چون قبلاً کامل در حافظه parse شده) بدون خطا ادامه دهد.

set -euo pipefail

# مسیر و نام واقعی پوشه‌ها (باید با RAHNAMA-DEPLOY.md بخش ۶ یکی باشد؛ در صورت نیاز با env override کن)
BASE="${NEXCART_BASE:-/var/www/nexcart}"
BACKEND_DIR="${BACKEND_DIR:-$BASE/saas-store-backend}"
PANEL_DIR="${PANEL_DIR:-$BASE/saas-store-frontend}"
STOREFRONT_DIR="${STOREFRONT_DIR:-$BASE/storefront-step1}"
BRANCH="${BRANCH:-main}"

# به‌روزرسانی امن یک ریپو به آخرین origin/$BRANCH
#  - uploadهای untracked (که قبلاً اشتباهی ignore شده بودند) پاک می‌شوند تا با
#    نسخه‌ی tracked تداخل نکنند.
#  - .env و node_modules و پوشه‌ی uploads/ runtime چون ignore هستند دست نمی‌خورند.
update_repo() {
  local dir="$1"
  echo ">>> git update: $dir"
  cd "$dir"
  git fetch origin "$BRANCH"
  git clean -fd src/modules/uploads >/dev/null 2>&1 || true
  git reset --hard "origin/$BRANCH"
}

main() {
  echo "================ BACKEND ================"
  update_repo "$BACKEND_DIR"
  cd "$BACKEND_DIR"
  npm install                 # npm ci به‌خاطر ناهماهنگی lock کار نمی‌کند
  npx prisma migrate deploy   # مهاجرت‌های جدید (مثل درگاه پرداخت)
  npx prisma generate
  npm run build
  # داده‌ی اولیه فقط بار اول لازم است (idempotent):  npm run prisma:seed

  echo "================ PANEL ================"
  update_repo "$PANEL_DIR"
  cd "$PANEL_DIR"
  npm install
  npm run build

  echo "================ STOREFRONT ================"
  update_repo "$STOREFRONT_DIR"
  cd "$STOREFRONT_DIR"
  npm install
  npm run build

  echo "================ RESTART (PM2) ================"
  # سرویس‌ها از قبل ثبت شده‌اند؛ فقط ری‌استارت تا build جدید بالا بیاید
  pm2 restart all --update-env
  pm2 save
  pm2 status

  echo ""
  echo "✅ deploy کامل شد."
}

main "$@"
