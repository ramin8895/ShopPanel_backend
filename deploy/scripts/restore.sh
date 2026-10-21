#!/usr/bin/env bash
#
# restore.sh — بازیابی بکاپ در یک دیتابیس آزمایشی (تمرین بازیابی)
#
# اجرا:
#   bash deploy/scripts/restore.sh /var/backups/nexcart/db/nexcart-....dump.gpg
#   bash deploy/scripts/restore.sh <فایل> nexcart_restore_test
#
# ⚠️ به‌صورت پیش‌فرض روی دیتابیسِ *آزمایشی* بازیابی می‌کند، نه پروداکشن.
#    برای بازیابی واقعی روی دیتابیس اصلی باید صریحاً بنویسی:
#      ALLOW_PRODUCTION_RESTORE=yes bash deploy/scripts/restore.sh <فایل> nexcart
#
# چرا این فایل وجود دارد: بکاپی که یک بار بازیابی نشده باشد، بکاپ نیست.
# ماهی یک بار این را اجرا کن و تعداد ردیف‌ها را با پروداکشن مقایسه کن.

set -euo pipefail

DUMP_FILE="${1:-}"
TARGET_DB="${2:-nexcart_restore_test}"
PASS_FILE="${BACKUP_PASS_FILE:-/root/.nexcart-backup-pass}"
BASE="${NEXCART_BASE:-/var/www/nexcart}"
BACKEND_DIR="${BACKEND_DIR:-$BASE/saas-store-backend}"

log()  { echo "[$(date +'%F %T')] $*"; }
fail() { echo "[$(date +'%F %T')] ❌ $*" >&2; exit 1; }

[[ -n "$DUMP_FILE" ]] || fail "مسیر فایل بکاپ را بده. مثال:
  bash deploy/scripts/restore.sh /var/backups/nexcart/db/nexcart-2026-08-06-030000-cron.dump.gpg"
[[ -f "$DUMP_FILE" ]] || fail "فایل پیدا نشد: $DUMP_FILE"

# محافظ: بازیابی روی دیتابیس زنده باید عمدی باشد
if [[ "$TARGET_DB" != *test* && "${ALLOW_PRODUCTION_RESTORE:-no}" != "yes" ]]; then
  fail "«$TARGET_DB» شبیه دیتابیس آزمایشی نیست.
برای بازیابی روی دیتابیس واقعی (که داده‌ی فعلی را overwrite می‌کند):
  ALLOW_PRODUCTION_RESTORE=yes bash $0 \"$DUMP_FILE\" \"$TARGET_DB\""
fi

command -v pg_restore >/dev/null || fail "pg_restore نصب نیست (apt install postgresql-client)."

# ---- رمزگشایی در صورت نیاز ----
WORK_DUMP="$DUMP_FILE"
TMP_DUMP=""
if [[ "$DUMP_FILE" == *.gpg ]]; then
  [[ -f "$PASS_FILE" ]] || fail "فایل رمز پیدا نشد: $PASS_FILE"
  TMP_DUMP="$(mktemp /tmp/nexcart-restore-XXXXXX.dump)"
  chmod 600 "$TMP_DUMP"
  log "رمزگشایی"
  gpg --batch --yes --quiet --decrypt --passphrase-file "$PASS_FILE" \
      --output "$TMP_DUMP" "$DUMP_FILE"
  WORK_DUMP="$TMP_DUMP"
fi
cleanup() { [[ -n "$TMP_DUMP" ]] && rm -f "$TMP_DUMP"; }
trap cleanup EXIT

# ---- اطلاعات اتصال از .env (فقط برای گرفتن کاربر/هاست) ----
if [[ -z "${DATABASE_URL:-}" && -f "$BACKEND_DIR/.env" ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' "$BACKEND_DIR/.env" | head -n1 | cut -d= -f2-)"
  DATABASE_URL="${DATABASE_URL%\"}"; DATABASE_URL="${DATABASE_URL#\"}"
  DATABASE_URL="${DATABASE_URL%\'}"; DATABASE_URL="${DATABASE_URL#\'}"
fi
[[ -n "${DATABASE_URL:-}" ]] || fail "DATABASE_URL پیدا نشد."

# libpq (psql/pg_restore) پارامتر ?schema=public مخصوص Prisma را نمی‌شناسد و
# با «invalid URI query parameter: "schema"» خطا می‌دهد؛ مثل backup.sh حذفش می‌کنیم.
DATABASE_URL="${DATABASE_URL%%\?*}"

# جایگزینی نام دیتابیس در انتهای URL با دیتابیس مقصد
TARGET_URL="$(echo "$DATABASE_URL" | sed -E "s#/[^/]+\$#/$TARGET_DB#")"
ADMIN_URL="$(echo "$DATABASE_URL"  | sed -E "s#/[^/]+\$#/postgres#")"

log "ساخت دیتابیس تازه: $TARGET_DB"
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$TARGET_DB\";"
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$TARGET_DB\";"

log "بازیابی (خطاهای مربوط به owner طبیعی‌اند چون با --no-owner دامپ شده)"
pg_restore --no-owner --no-acl --jobs=2 --dbname="$TARGET_URL" "$WORK_DUMP" || true

# ---- معیار قبولی: تعداد ردیف‌های جدول‌های حیاتی ----
log ""
log "=== تعداد ردیف‌ها در نسخه‌ی بازیابی‌شده ==="
psql "$TARGET_URL" -v ON_ERROR_STOP=1 -c '
  SELECT '"'"'Tenant'"'"' AS table, count(*) FROM "Tenant"
  UNION ALL SELECT '"'"'Product'"'"',  count(*) FROM "Product"
  UNION ALL SELECT '"'"'Order'"'"',    count(*) FROM "Order"
  UNION ALL SELECT '"'"'OrderItem'"'"',count(*) FROM "OrderItem"
  UNION ALL SELECT '"'"'Customer'"'"', count(*) FROM "Customer"
  UNION ALL SELECT '"'"'User'"'"',     count(*) FROM "User";'

log ""
log "✅ بازیابی تمام شد."
log "حالا همین کوئری را روی دیتابیس اصلی بزن و اعداد را مقایسه کن."
log "بعد از تأیید: psql \"$ADMIN_URL\" -c 'DROP DATABASE \"$TARGET_DB\";'"
