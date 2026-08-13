#!/usr/bin/env bash
#
# backup.sh — پشتیبان‌گیری از دیتابیس و فایل‌های آپلودی نکس‌کارت
#
# اجرا:
#   bash deploy/scripts/backup.sh            # برچسب پیش‌فرض: cron
#   bash deploy/scripts/backup.sh pre-deploy # قبل از دیپلوی (از deploy.sh)
#   bash deploy/scripts/backup.sh db-only    # فقط دیتابیس، بدون آینه‌ی uploads
#
# کران پیشنهادی (crontab -e به‌عنوان root):
#   0 3 * * *   bash /var/www/nexcart/saas-store-backend/deploy/scripts/backup.sh cron      >> /var/log/nexcart-backup.log 2>&1
#   0 */6 * * * bash /var/www/nexcart/saas-store-backend/deploy/scripts/backup.sh db-only   >> /var/log/nexcart-backup.log 2>&1
#
# پیش‌نیازها:
#   apt install postgresql-client rsync gnupg
#   rclone (اختیاری ولی توصیه‌شده): curl https://rclone.org/install.sh | sudo bash
#
# رمز فایل بکاپ:
#   دامپ شامل اطلاعات شخصی مشتریان و هش رمزهاست. عبارت عبور را یک بار بساز:
#     openssl rand -base64 48 > /root/.nexcart-backup-pass
#     chmod 600 /root/.nexcart-backup-pass
#   ⚠️ یک نسخه از این عبارت را جایی بیرون از سرور نگه دار، وگرنه بکاپ‌ها
#      غیرقابل بازیابی‌اند.

set -euo pipefail

TAG="${1:-cron}"
STAMP="$(date +%F-%H%M%S)"

# ---- مسیرها (با env قابل override) ----
BASE="${NEXCART_BASE:-/var/www/nexcart}"
BACKEND_DIR="${BACKEND_DIR:-$BASE/saas-store-backend}"
UPLOADS_DIR="${UPLOADS_DIR:-$BACKEND_DIR/uploads}"
DEST="${BACKUP_DEST:-/var/backups/nexcart}"
PASS_FILE="${BACKUP_PASS_FILE:-/root/.nexcart-backup-pass}"

# ---- نگه‌داری ----
KEEP_DAILY_DAYS="${KEEP_DAILY_DAYS:-7}"
KEEP_WEEKLY_DAYS="${KEEP_WEEKLY_DAYS:-28}"

# ---- مقصد خارج از سرور (اختیاری) ----
# مثال: RCLONE_REMOTE=b2:nexcart-backup
RCLONE_REMOTE="${RCLONE_REMOTE:-}"

# ---- هشدار دیسک ----
DISK_WARN_PERCENT="${DISK_WARN_PERCENT:-80}"

log() { echo "[$(date +'%F %T')] $*"; }
fail() { echo "[$(date +'%F %T')] ❌ $*" >&2; exit 1; }

# ------------------------------------------------------------------
# ۱) خواندن DATABASE_URL از .env بک‌اند
# ------------------------------------------------------------------
if [[ -z "${DATABASE_URL:-}" ]]; then
  ENV_FILE="$BACKEND_DIR/.env"
  [[ -f "$ENV_FILE" ]] || fail "نه DATABASE_URL در محیط هست و نه فایل $ENV_FILE پیدا شد."
  # فقط همین یک کلید را برمی‌داریم تا کل .env در محیط این اسکریپت نریزد
  DATABASE_URL="$(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -n1 | cut -d= -f2-)"
  DATABASE_URL="${DATABASE_URL%\"}"; DATABASE_URL="${DATABASE_URL#\"}"
  DATABASE_URL="${DATABASE_URL%\'}"; DATABASE_URL="${DATABASE_URL#\'}"
fi
[[ -n "$DATABASE_URL" ]] || fail "DATABASE_URL خالی است."

command -v pg_dump >/dev/null || fail "pg_dump نصب نیست (apt install postgresql-client)."

mkdir -p "$DEST/db" "$DEST/uploads"
chmod 700 "$DEST"

# ------------------------------------------------------------------
# ۲) هشدار فضای دیسک — قبل از شروع، چون بکاپِ نیمه بدتر از بکاپ نگرفتن است
# ------------------------------------------------------------------
USED="$(df --output=pcent "$DEST" | tail -n1 | tr -dc '0-9')"
if (( USED >= DISK_WARN_PERCENT )); then
  log "⚠️  هشدار: مصرف دیسک ${USED}% است (آستانه ${DISK_WARN_PERCENT}%)."
fi
if (( USED >= 95 )); then
  fail "دیسک بیش از ۹۵٪ پر است؛ بکاپ اجرا نشد تا سرویس زنده نخوابد."
fi
# ------------------------------------------------------------------
# ۳) دامپ دیتابیس — فرمت custom تا بازیابیِ انتخابی (فقط یک جدول) ممکن باشد
# ------------------------------------------------------------------
DUMP="$DEST/db/nexcart-$STAMP-$TAG.dump"
log "دامپ دیتابیس → $DUMP"

# این خط را اضافه کنید تا بخش ?schema=public و سایر کوئری‌ها از آدرس حذف شود
CLEAN_DB_URL=$(echo "$DATABASE_URL" | cut -d '?' -f 1)

# متغیر CLEAN_DB_URL را به جای DATABASE_URL در دستور زیر قرار دهید
pg_dump --format=custom --compress=6 --no-owner --no-acl \
        --dbname="$CLEAN_DB_URL" --file="$DUMP"

# اندازه‌ی صفر یا خیلی کوچک یعنی دامپ خراب است
SIZE="$(stat -c%s "$DUMP")"
(( SIZE > 10240 )) || fail "دامپ مشکوک است (فقط $SIZE بایت)."
log "دامپ ساخته شد ($(numfmt --to=iec "$SIZE"))"
# ------------------------------------------------------------------
# ۴) رمزگذاری (شامل PII مشتری و هش رمزهاست)
# ------------------------------------------------------------------
if [[ -f "$PASS_FILE" ]]; then
  log "رمزگذاری دامپ"
  gpg --batch --yes --symmetric --cipher-algo AES256 \
      --passphrase-file "$PASS_FILE" "$DUMP"
  rm -f "$DUMP"
  DUMP="$DUMP.gpg"
else
  log "⚠️  $PASS_FILE پیدا نشد — دامپ رمزگذاری نشد. برای بکاپ خارج از سرور حتماً بسازش."
fi

# ------------------------------------------------------------------
# ۵) آینه‌ی فایل‌های آپلودی
#    نام فایل‌ها UUID است و هرگز بازنویسی نمی‌شود، پس آینه‌ی افزایشی کافی است.
#    عمداً --delete نداریم: فایلی که روی سرور پاک شود نباید از بکاپ هم برود.
# ------------------------------------------------------------------
if [[ "$TAG" != "db-only" ]]; then
  if [[ -d "$UPLOADS_DIR" ]]; then
    log "آینه‌ی uploads → $DEST/uploads"
    rsync -a "$UPLOADS_DIR/" "$DEST/uploads/"
    log "uploads: $(find "$DEST/uploads" -type f | wc -l) فایل، $(du -sh "$DEST/uploads" | cut -f1)"
  else
    log "⚠️  پوشه‌ی uploads پیدا نشد: $UPLOADS_DIR"
  fi
fi

# ------------------------------------------------------------------
# ۶) کپی به خارج از سرور
#    ⚠️ امن‌تر این است که ماشین مقصد خودش pull کند؛ سرورِ کامپرومایزشده
#       نباید بتواند بکاپ خودش را پاک کند. این push مکمل است، نه جایگزین.
# ------------------------------------------------------------------
if [[ -n "$RCLONE_REMOTE" ]] && command -v rclone >/dev/null; then
  log "ارسال به $RCLONE_REMOTE"
  rclone copy "$DEST/db" "$RCLONE_REMOTE/db" --include "*$STAMP*" --quiet
  if [[ "$TAG" != "db-only" ]]; then
    rclone copy "$DEST/uploads" "$RCLONE_REMOTE/uploads" --quiet
  fi
  log "ارسال خارج از سرور انجام شد"
elif [[ -n "$RCLONE_REMOTE" ]]; then
  log "⚠️  RCLONE_REMOTE ست شده ولی rclone نصب نیست."
else
  log "⚠️  RCLONE_REMOTE ست نشده — بکاپ فقط روی همین سرور است و در برابر از‌دست‌رفتن سرور محافظت نمی‌کند."
fi

# ------------------------------------------------------------------
# ۷) نگه‌داری: روزانه‌ها بعد از N روز، ولی بکاپ‌های هفتگی (یکشنبه‌ها) بیشتر می‌مانند
# ------------------------------------------------------------------
log "پاک‌سازی بکاپ‌های قدیمی"
NOW_EPOCH="$(date +%s)"
while IFS= read -r f; do
  # nexcart-YYYY-MM-DD-HHMMSS-tag.dump[.gpg]
  fdate="$(basename "$f" | sed -nE 's/^nexcart-([0-9]{4}-[0-9]{2}-[0-9]{2})-.*/\1/p')"
  [[ -n "$fdate" ]] || continue
  age_days=$(( (NOW_EPOCH - $(date -d "$fdate" +%s)) / 86400 ))
  dow="$(date -d "$fdate" +%u)"   # ۷ = یکشنبه
  if [[ "$dow" == "7" ]]; then
    if (( age_days > KEEP_WEEKLY_DAYS )); then rm -f "$f"; fi
  else
    if (( age_days > KEEP_DAILY_DAYS )); then rm -f "$f"; fi
  fi
done < <(find "$DEST/db" -name 'nexcart-*' -type f)

REMAINING="$(find "$DEST/db" -name 'nexcart-*' -type f | wc -l)"
log "✅ بکاپ کامل شد — $REMAINING نسخه‌ی دیتابیس موجود است."
log "یادآوری: بکاپِ تست‌نشده بکاپ نیست. ماهی یک بار restore.sh را اجرا کن."
