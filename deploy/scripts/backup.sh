#!/usr/bin/env bash
#
# backup.sh — پشتیبان‌گیری از دیتابیس و فایل‌های آپلودی نکس‌کارت
#
# اجرا:
#   bash deploy/scripts/backup.sh            # برچسب پیش‌فرض: cron
#   bash deploy/scripts/backup.sh pre-deploy # قبل از دیپلوی (از deploy.sh)
#   bash deploy/scripts/backup.sh db-only    # فقط دیتابیس، بدون آینه‌ی uploads
#   bash deploy/scripts/backup.sh manual     # دکمه‌ی «بکاپ جدید» پنل ادمین
#
# کران پیشنهادی (crontab -e به‌عنوان root):
#   0 3 * * *   bash /var/www/nexcart/saas-store-backend/deploy/scripts/backup.sh cron      >> /var/log/nexcart-backup.log 2>&1
#   0 */6 * * * bash /var/www/nexcart/saas-store-backend/deploy/scripts/backup.sh db-only   >> /var/log/nexcart-backup.log 2>&1
#
# پیش‌نیازها:
#   apt install postgresql-client rsync gnupg util-linux
#   rclone (اختیاری ولی توصیه‌شده): curl https://rclone.org/install.sh | sudo bash
#
# رمز فایل بکاپ:
#   دامپ شامل اطلاعات شخصی مشتریان و هش رمزهاست. عبارت عبور را یک بار بساز:
#     openssl rand -base64 48 > /root/.nexcart-backup-pass
#     chmod 600 /root/.nexcart-backup-pass
#   ⚠️ یک نسخه از این عبارت را جایی بیرون از سرور نگه دار، وگرنه بکاپ‌ها
#      غیرقابل بازیابی‌اند.
#
# وضعیت آخرین اجرا (موفق یا ناموفق) در $DEST/last-run.json نوشته می‌شود؛
# صفحه‌ی «سیستم و بکاپ» پنل ادمین از همین فایل هشدار می‌سازد.
# کد خروج ۷۵ یعنی «بکاپ دیگری در حال اجراست» (از قفل flock).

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
fail() { ERR_MSG="$*"; echo "[$(date +'%F %T')] ❌ $*" >&2; exit 1; }

# ------------------------------------------------------------------
# وضعیت اجرا — در EXIT همیشه به last-run.json نوشته می‌شود
# ------------------------------------------------------------------
STARTED_AT="$(date -u +%FT%TZ)"
RESULT="failed"
ERR_MSG=""
ERR_LINE=""
WARN_MSG=""        # هشدار غیرکشنده (مثلاً آینه‌ی uploads) — بکاپ دیتابیس سالم است
DUMP=""
DUMP_FINAL="no"    # بعد از ساخت (و رمزگذاری) دامپ، دیگر هرگز پاکش نمی‌کنیم
OUT_FILE=""
ENCRYPTED="false"
OFFSITE="not_configured"
LOCKED="no"

json_escape() { printf '%s' "$1" | tr '\n\r\t' '   ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

on_err() { ERR_LINE="$1"; }
trap 'on_err $LINENO' ERR

on_exit() {
  local code=$?
  # اجرای ردشده به‌خاطر قفل، وضعیت اجرای دیگر را خراب نکند
  [[ "$LOCKED" == "yes" ]] || return 0

  if [[ "$RESULT" != "ok" ]]; then
    # دامپ نیمه‌کاره یا رمزنشده‌ی جامانده (حاوی PII) نباید روی دیسک بماند
    if [[ -n "$DUMP" && "$DUMP_FINAL" != "yes" ]]; then rm -f "$DUMP" "$DUMP.gpg"; fi
    [[ -n "$ERR_MSG" ]] || ERR_MSG="خطا در اجرای اسکریپت (خط ${ERR_LINE:-؟}، کد $code)"
  fi

  local size="null" file="null" err="null"
  if [[ -n "$OUT_FILE" && -f "$OUT_FILE" ]]; then
    size="$(stat -c%s "$OUT_FILE")"
    file="\"$(json_escape "$(basename "$OUT_FILE")")\""
  fi
  if [[ "$RESULT" == "ok" ]]; then
    [[ -z "$WARN_MSG" ]] || err="\"$(json_escape "$WARN_MSG")\""
  else
    [[ -z "$ERR_MSG" ]] || err="\"$(json_escape "$ERR_MSG")\""
  fi

  local tmp="$DEST/.last-run.json.tmp"
  cat > "$tmp" <<JSON
{
  "result": "$RESULT",
  "tag": "$(json_escape "$TAG")",
  "startedAt": "$STARTED_AT",
  "finishedAt": "$(date -u +%FT%TZ)",
  "file": $file,
  "sizeBytes": $size,
  "encrypted": $ENCRYPTED,
  "offsite": "$OFFSITE",
  "error": $err
}
JSON
  mv -f "$tmp" "$DEST/last-run.json"
}

# ------------------------------------------------------------------
# ۰) پوشه‌ی مقصد + قفل (جلوگیری از اجرای هم‌زمان cron / دکمه‌ی ادمین / deploy)
# ------------------------------------------------------------------
mkdir -p "$DEST/db" "$DEST/uploads"
chmod 700 "$DEST"

command -v flock >/dev/null || { echo "flock نصب نیست (apt install util-linux)." >&2; exit 1; }
exec 9>"$DEST/.backup.lock"
if ! flock -n 9; then
  echo "[$(date +'%F %T')] ⏳ بکاپ دیگری در حال اجراست؛ این اجرا رد شد." >&2
  exit 75
fi
LOCKED="yes"
trap on_exit EXIT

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

# libpq پارامتر ?schema=public (مخصوص Prisma) را نمی‌شناسد و خطا می‌دهد
CLEAN_DB_URL="${DATABASE_URL%%\?*}"

pg_dump --format=custom --compress=6 --no-owner --no-acl \
        --dbname="$CLEAN_DB_URL" --file="$DUMP" \
  || fail "pg_dump ناموفق بود (نسخه‌ی pg_dump باید با سرور Postgres یکی یا جدیدتر باشد؛ جزئیات در لاگ)."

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
      --passphrase-file "$PASS_FILE" "$DUMP" \
    || fail "رمزگذاری gpg ناموفق بود؛ دامپ رمزنشده پاک شد."
  rm -f "$DUMP"
  DUMP="$DUMP.gpg"
  ENCRYPTED="true"
else
  log "⚠️  $PASS_FILE پیدا نشد — دامپ رمزگذاری نشد. برای بکاپ خارج از سرور حتماً بسازش."
fi
OUT_FILE="$DUMP"
DUMP_FINAL="yes"

# ------------------------------------------------------------------
# ۵) آینه‌ی فایل‌های آپلودی
#    نام فایل‌ها UUID است و هرگز بازنویسی نمی‌شود، پس آینه‌ی افزایشی کافی است.
#    عمداً --delete نداریم: فایلی که روی سرور پاک شود نباید از بکاپ هم برود.
# ------------------------------------------------------------------
if [[ "$TAG" != "db-only" ]]; then
  if [[ -d "$UPLOADS_DIR" ]]; then
    log "آینه‌ی uploads → $DEST/uploads"
    if rsync -a "$UPLOADS_DIR/" "$DEST/uploads/"; then
      log "uploads: $(find "$DEST/uploads" -type f | wc -l) فایل، $(du -sh "$DEST/uploads" | cut -f1)"
    else
      WARN_MSG="آینه‌ی فایل‌های آپلودی (rsync) ناموفق بود؛ دامپ دیتابیس سالم است."
      log "⚠️  $WARN_MSG"
    fi
  else
    WARN_MSG="پوشه‌ی uploads پیدا نشد: $UPLOADS_DIR"
    log "⚠️  $WARN_MSG"
  fi
fi

# ------------------------------------------------------------------
# ۶) کپی به خارج از سرور
#    ⚠️ امن‌تر این است که ماشین مقصد خودش pull کند؛ سرورِ کامپرومایزشده
#       نباید بتواند بکاپ خودش را پاک کند. این push مکمل است، نه جایگزین.
#    شکست push بکاپ محلی را بی‌اعتبار نمی‌کند: اسکریپت با کد ۰ تمام می‌شود
#    ولی در last-run.json «offsite: failed» ثبت می‌شود و پنل هشدار قرمز می‌دهد.
# ------------------------------------------------------------------
if [[ -n "$RCLONE_REMOTE" ]] && command -v rclone >/dev/null; then
  log "ارسال به $RCLONE_REMOTE"
  OFFSITE="failed"
  if rclone copy "$DEST/db" "$RCLONE_REMOTE/db" --include "*$STAMP*" --quiet \
     && { [[ "$TAG" == "db-only" ]] || rclone copy "$DEST/uploads" "$RCLONE_REMOTE/uploads" --quiet; }; then
    OFFSITE="pushed"
    log "ارسال خارج از سرور انجام شد"
  else
    log "⚠️  ارسال به $RCLONE_REMOTE ناموفق بود (بکاپ محلی سالم است)."
  fi
elif [[ -n "$RCLONE_REMOTE" ]]; then
  OFFSITE="failed"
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
RESULT="ok"
log "✅ بکاپ کامل شد — $REMAINING نسخه‌ی دیتابیس موجود است."
log "یادآوری: بکاپِ تست‌نشده بکاپ نیست. ماهی یک بار restore.sh را اجرا کن."
