#!/usr/bin/env bash
#
# deploy.sh — به‌روزرسانی کامل nexcart.ir روی سرور
# هر سه اپ را به آخرین نسخه می‌برد: pull → install → (بک‌اند: backup + migrate) → build → restart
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

# با SKIP_BACKUP=1 می‌شود گیت بکاپ را رد کرد — فقط وقتی همین الان دستی بکاپ گرفته‌ای
SKIP_BACKUP="${SKIP_BACKUP:-0}"

# فایلی که SHA سالمِ قبل از دیپلوی در آن ثبت می‌شود (برای برگشت دستی)
LAST_GOOD_FILE="${LAST_GOOD_FILE:-$BASE/.last-good}"

# نصب وابستگی‌ها: ترجیح با npm ci (تکرارپذیر)، و اگر lockfile ناهماهنگ بود
# با هشدار به npm install برمی‌گردد تا دیپلوی سرور زنده متوقف نشود.
# ⚠️ کار درست این است که lockfile را یک بار درست کنی و بعد این fallback را برداری:
#      rm -rf node_modules package-lock.json && npm install && git commit -am "fix lockfile"
install_deps() {
  local dir="$1"
  if npm ci --no-audit --no-fund; then
    return 0
  fi
  echo "⚠️  npm ci در $dir شکست خورد (lockfile ناهماهنگ) — fallback به npm install"
  echo "⚠️  یعنی این دیپلوی تکرارپذیر نیست. lockfile را درست کن."
  npm install --no-audit --no-fund
}

# به‌روزرسانی امن یک ریپو به آخرین origin/$BRANCH
#  - uploadهای untracked (که قبلاً اشتباهی ignore شده بودند) پاک می‌شوند تا با
#    نسخه‌ی tracked تداخل نکنند.
#  - .env و node_modules و پوشه‌ی uploads/ runtime چون ignore هستند دست نمی‌خورند.
update_repo() {
  local dir="$1"
  echo ">>> git update: $dir"
  cd "$dir"
  # SHA فعلی را قبل از هر تغییری ثبت کن — تنها راه برگشت
  echo "$(basename "$dir")=$(git rev-parse HEAD)" >> "$LAST_GOOD_FILE.new"
  git fetch origin "$BRANCH"
  git clean -fd src/modules/uploads >/dev/null 2>&1 || true
  git reset --hard "origin/$BRANCH"
}

main() {
  : > "$LAST_GOOD_FILE.new"

  echo "================ BACKEND ================"
  update_repo "$BACKEND_DIR"
  cd "$BACKEND_DIR"
  install_deps "$BACKEND_DIR"

  # ---------------------------------------------------------------
  # بکاپ قبل از migration — چون Prisma down-migration ندارد و یک
  # migration بد روی دیتابیس زنده بدون بکاپ برگشت‌ناپذیر است.
  # set -e بالای فایل هست، پس بکاپِ ناموفق کل دیپلوی را متوقف می‌کند.
  # ---------------------------------------------------------------
  if [[ "$SKIP_BACKUP" == "1" ]]; then
    echo "⚠️  SKIP_BACKUP=1 — بکاپ قبل از migration گرفته نشد."
  else
    echo ">>> بکاپ قبل از دیپلوی"
    bash "$BACKEND_DIR/deploy/scripts/backup.sh" pre-deploy
  fi

  echo ">>> migration های در انتظار:"
  npx prisma migrate status || true   # فقط گزارش؛ خروجی غیرصفرش نباید دیپلوی را بکشد
  npx prisma migrate deploy
  npx prisma generate
  npm run build
  # داده‌ی اولیه فقط بار اول لازم است (idempotent):  npm run prisma:seed

  echo "================ PANEL ================"
  update_repo "$PANEL_DIR"
  cd "$PANEL_DIR"
  install_deps "$PANEL_DIR"
  npm run build

  echo "================ STOREFRONT ================"
  update_repo "$STOREFRONT_DIR"
  cd "$STOREFRONT_DIR"
  install_deps "$STOREFRONT_DIR"
  npm run build

  echo "================ RESTART (PM2) ================"
  # سرویس‌ها از قبل ثبت شده‌اند؛ فقط ری‌استارت تا build جدید بالا بیاید
  pm2 restart all --update-env
  pm2 save
  pm2 status

  # ---------------------------------------------------------------
  # چک سلامت: تا ۳۰ ثانیه صبر کن تا API بالا بیاید
  # ---------------------------------------------------------------
  echo ">>> چک سلامت API"
  HEALTH_OK=0
  for _ in $(seq 1 15); do
    if curl -fsS --max-time 3 http://127.0.0.1:4000/api/health >/dev/null 2>&1; then
      HEALTH_OK=1
      break
    fi
    sleep 2
  done

  if [[ "$HEALTH_OK" != "1" ]]; then
    echo ""
    echo "❌ API بعد از ۳۰ ثانیه به /api/health پاسخ نداد."
    echo "   لاگ: pm2 logs nexcart-api --lines 50"
    echo "   برگشت به نسخه‌ی قبل با SHA های ثبت‌شده در: $LAST_GOOD_FILE"
    cat "$LAST_GOOD_FILE.new" 2>/dev/null || true
    exit 1
  fi

  # همه‌چیز سالم است؛ حالا SHA ها را به‌عنوان «آخرین نسخه‌ی سالم» تثبیت کن
  mv "$LAST_GOOD_FILE.new" "$LAST_GOOD_FILE"

  echo ""
  echo "✅ deploy کامل شد."
  echo "   نسخه‌ی سالمِ قبلی برای برگشت در $LAST_GOOD_FILE ثبت شد."
}

main "$@"
