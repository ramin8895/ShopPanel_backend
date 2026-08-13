#!/usr/bin/env bash
#
# migrate-server.sh — انتقال نکس‌کارت از سرور قدیم به سرور جدید
#
# ⚠️ این اسکریپت روی **سرور جدید** اجرا می‌شود و همه‌چیز را از سرور قدیم
#    pull می‌کند. روی سرور قدیم هیچ چیزی نمی‌نویسد و چیزی را پاک نمی‌کند —
#    اگر وسط کار هر مشکلی پیش بیاید، سرور قدیم دست‌نخورده و سالم است.
#
# پیش‌نیاز: کلید SSH سرور جدید روی سرور قدیم مجاز باشد.
#   (روی سرور جدید:  ssh-keygen -t ed25519
#    بعد محتوای ~/.ssh/id_ed25519.pub را در /root/.ssh/authorized_keys سرور قدیم بگذار)
#
# اجرا:
#   # مرحله‌ی اول — انتقال کامل، بدون قطعی (سرور قدیم همچنان سرویس می‌دهد)
#   OLD_SERVER=root@1.2.3.4 bash deploy/scripts/migrate-server.sh full
#
#   # مرحله‌ی دوم — درست قبل از سوییچ DNS، فقط تغییرات جدید (چند ثانیه)
#   OLD_SERVER=root@1.2.3.4 bash deploy/scripts/migrate-server.sh delta
#
# بعد از هر دو مرحله، MIGRATION.md را دنبال کن.

set -euo pipefail

MODE="${1:-full}"
OLD="${OLD_SERVER:-}"
BASE="${NEXCART_BASE:-/var/www/nexcart}"
OLD_BASE="${OLD_NEXCART_BASE:-/var/www/nexcart}"
BACKEND="$BASE/saas-store-backend"
WORK="${MIGRATE_WORK_DIR:-/var/backups/nexcart-migration}"

log()  { echo -e "\n[$(date +'%F %T')] ▸ $*"; }
ok()   { echo "    ✓ $*"; }
warn() { echo "    ⚠️  $*"; }
fail() { echo -e "\n❌ $*" >&2; exit 1; }

[[ -n "$OLD" ]] || fail "OLD_SERVER را بده. مثال:
  OLD_SERVER=root@1.2.3.4 bash $0 full"

case "$MODE" in
  full|delta) ;;
  *) fail "حالت نامعتبر: $MODE (فقط full یا delta)" ;;
esac

SSH="ssh -o BatchMode=yes -o ConnectTimeout=10 $OLD"

# بازیابی دامپ روی دیتابیس سرور جدید. (بالا تعریف شده چون مسیر delta
# زودتر از انتهای اسکریپت صدایش می‌زند.)
restore_db() {
  local url admin_url db_name
  url="$(grep -E '^DATABASE_URL=' "$BACKEND/.env" | head -n1 | cut -d= -f2-)"
  url="${url%\"}"; url="${url#\"}"
  [[ -n "$url" ]] || fail "DATABASE_URL در $BACKEND/.env پیدا نشد."

  db_name="$(echo "$url" | sed -E 's#.*/([^/?]+)(\?.*)?$#\1#')"
  admin_url="$(echo "$url" | sed -E "s#/[^/?]+(\?|\$)#/postgres\1#")"

  echo "    دیتابیس مقصد: $db_name"
  psql "$admin_url" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$db_name\";" >/dev/null
  psql "$admin_url" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$db_name\";" >/dev/null
  pg_restore --no-owner --no-acl --jobs=2 --dbname="$url" "$DUMP" 2>&1 \
    | grep -v "^pg_restore: warning" || true

  echo ""
  echo "    === تعداد ردیف‌ها روی سرور جدید ==="
  psql "$url" -t -c '
    SELECT '"'"'Tenant   '"'"', count(*) FROM "Tenant"
    UNION ALL SELECT '"'"'Product  '"'"', count(*) FROM "Product"
    UNION ALL SELECT '"'"'Order    '"'"', count(*) FROM "Order"
    UNION ALL SELECT '"'"'OrderItem'"'"', count(*) FROM "OrderItem"
    UNION ALL SELECT '"'"'Customer '"'"', count(*) FROM "Customer"
    UNION ALL SELECT '"'"'User     '"'"', count(*) FROM "User";'
}

# ==================================================================
# ۰) بررسی‌های اولیه — قبل از این‌که چیزی جابه‌جا شود
# ==================================================================
log "بررسی‌های اولیه"

$SSH "echo ok" >/dev/null 2>&1 || fail "اتصال SSH به $OLD برقرار نشد.
کلید SSH سرور جدید باید در authorized_keys سرور قدیم باشد."
ok "اتصال SSH برقرار است"

$SSH "test -d $OLD_BASE/saas-store-backend" \
  || fail "روی سرور قدیم پوشه‌ی $OLD_BASE/saas-store-backend پیدا نشد.
اگر مسیر فرق دارد: OLD_NEXCART_BASE=/path/to/nexcart"
ok "مسیر پروژه روی سرور قدیم پیدا شد"

for cmd in psql pg_dump pg_restore rsync; do
  command -v "$cmd" >/dev/null || fail "$cmd روی سرور جدید نصب نیست (apt install postgresql-client rsync)"
done
ok "ابزارهای لازم نصب‌اند"

# نسخه‌ی Postgres: اگر سرور جدید قدیمی‌تر باشد، restore ممکن است شکست بخورد
PG_OLD="$($SSH "psql --version" | grep -oE '[0-9]+' | head -n1)"
PG_NEW="$(psql --version | grep -oE '[0-9]+' | head -n1)"
if (( PG_NEW < PG_OLD )); then
  fail "نسخه‌ی Postgres سرور جدید ($PG_NEW) از سرور قدیم ($PG_OLD) پایین‌تر است.
restore احتمالاً شکست می‌خورد. اول Postgres سرور جدید را ارتقا بده."
fi
ok "نسخه‌ی Postgres سازگار است (قدیم $PG_OLD → جدید $PG_NEW)"

# فضای دیسک: حجم uploads روی سرور قدیم را ببین
UP_SIZE_KB="$($SSH "du -sk $OLD_BASE/saas-store-backend/uploads 2>/dev/null | cut -f1" || echo 0)"
FREE_KB="$(df --output=avail "$BASE" | tail -n1 | tr -dc '0-9')"
if (( FREE_KB < UP_SIZE_KB * 3 )); then
  fail "فضای دیسک کافی نیست. عکس‌ها $(( UP_SIZE_KB / 1024 )) مگ‌اند و فقط $(( FREE_KB / 1024 )) مگ آزاد داری."
fi
ok "فضای دیسک کافی است (عکس‌ها: $(( UP_SIZE_KB / 1024 )) مگابایت)"

mkdir -p "$WORK"
chmod 700 "$WORK"

# ==================================================================
# ۱) دامپ دیتابیس از سرور قدیم (بدون چاپ‌کردن رمز در هیچ لاگی)
# ==================================================================
log "دامپ دیتابیس از سرور قدیم"

STAMP="$(date +%F-%H%M%S)"
DUMP="$WORK/nexcart-$STAMP.dump"

# DATABASE_URL روی سرور قدیم خوانده می‌شود و همان‌جا مصرف می‌شود؛
# هرگز روی stdout یا در لیست پروسه‌های سرور جدید ظاهر نمی‌شود.
$SSH "set -euo pipefail
  url=\$(grep -E '^DATABASE_URL=' $OLD_BASE/saas-store-backend/.env | head -n1 | cut -d= -f2-)
  url=\${url%\\\"}; url=\${url#\\\"}
  pg_dump --format=custom --compress=6 --no-owner --no-acl --dbname=\"\$url\"" > "$DUMP"

SIZE="$(stat -c%s "$DUMP")"
(( SIZE > 10240 )) || fail "دامپ مشکوک است (فقط $SIZE بایت). سرور قدیم را چک کن."
ok "دامپ گرفته شد ($(numfmt --to=iec "$SIZE"))"

# ==================================================================
# ۲) عکس‌های آپلودی
#    نام فایل‌ها UUID است، پس rsync افزایشی امن و تکرارپذیر است.
#    عمداً --delete نداریم: چیزی که روی سرور جدید هست پاک نمی‌شود.
# ==================================================================
log "انتقال عکس‌های آپلودی"
mkdir -p "$BACKEND/uploads"
rsync -az --info=stats2 \
  "$OLD:$OLD_BASE/saas-store-backend/uploads/" "$BACKEND/uploads/"
ok "$(find "$BACKEND/uploads" -type f | wc -l) فایل، $(du -sh "$BACKEND/uploads" | cut -f1)"

# در حالت delta فقط همین دو مورد لازم است؛ بقیه قبلاً منتقل شده‌اند
if [[ "$MODE" == "delta" ]]; then
  log "بازیابی دیتابیس (delta)"
  restore_db
  echo ""
  echo "✅ delta تمام شد. حالا DNS را سوییچ کن."
  exit 0
fi

# ==================================================================
# ۳) فایل‌های env
#    ⚠️ JWT_SECRET باید عیناً منتقل شود، وگرنه همه‌ی فروشنده‌ها و مشتری‌های
#       لاگین‌کرده بیرون انداخته می‌شوند.
# ==================================================================
log "انتقال فایل‌های env"
for app in saas-store-backend saas-store-frontend storefront-step1; do
  for f in .env .env.local; do
    if $SSH "test -f $OLD_BASE/$app/$f" 2>/dev/null; then
      mkdir -p "$BASE/$app"
      rsync -a "$OLD:$OLD_BASE/$app/$f" "$BASE/$app/$f"
      chmod 600 "$BASE/$app/$f"
      ok "$app/$f"
    fi
  done
done
warn "بعداً SERVER_IP را در $BACKEND/.env به IP سرور جدید عوض کن (پایین یادآوری می‌شود)"

# ==================================================================
# ۴) گواهی‌های SSL
#    کپی‌کردن کل /etc/letsencrypt یعنی: نه صدور دوباره، نه برخورد با سهمیه‌ی
#    Let's Encrypt، و از همه مهم‌تر نه تکرار چالش دستی DNS-01 برای wildcard.
# ==================================================================
log "انتقال گواهی‌های SSL"
rsync -a "$OLD:/etc/letsencrypt/" /etc/letsencrypt/
ok "$(ls /etc/letsencrypt/live 2>/dev/null | wc -l) گواهی منتقل شد"

# ==================================================================
# ۵) کانفیگ nginx
# ==================================================================
log "انتقال کانفیگ nginx"
mkdir -p /etc/nginx/snippets /etc/nginx/conf.d
rsync -a "$OLD:/etc/nginx/sites-available/" /etc/nginx/sites-available/ 2>/dev/null || true
rsync -a "$OLD:/etc/nginx/snippets/"        /etc/nginx/snippets/        2>/dev/null || true
rsync -a "$OLD:/etc/nginx/conf.d/"          /etc/nginx/conf.d/          2>/dev/null || true

# symlink های sites-enabled را از نو می‌سازیم (rsync لینک‌های شکسته می‌سازد)
$SSH "ls /etc/nginx/sites-enabled" | while read -r site; do
  [[ -f "/etc/nginx/sites-available/$site" ]] && \
    ln -sf "/etc/nginx/sites-available/$site" "/etc/nginx/sites-enabled/$site"
done
rm -f /etc/nginx/sites-enabled/default
ok "کانفیگ‌ها و symlink ها ساخته شدند"

# ==================================================================
# ۶) اسکریپت دامنه‌ی اختصاصی + کران
# ==================================================================
log "انتقال اسکریپت provision-domain و کران‌ها"
if $SSH "test -f /usr/local/bin/provision-domain.sh"; then
  rsync -a "$OLD:/usr/local/bin/provision-domain.sh" /usr/local/bin/
  chmod 750 /usr/local/bin/provision-domain.sh
  ok "provision-domain.sh منتقل شد"
  warn "خط sudoers را دستی اضافه کن (visudo) — به‌عمد خودکار نشد"
fi

$SSH "crontab -l 2>/dev/null" > "$WORK/old-crontab.txt" || true
if [[ -s "$WORK/old-crontab.txt" ]]; then
  ok "crontab سرور قدیم در $WORK/old-crontab.txt ذخیره شد"
  warn "بعد از سوییچ با «crontab $WORK/old-crontab.txt» فعالش کن، نه الان —
       وگرنه دو سرور هم‌زمان بکاپ و job می‌زنند"
fi

# ==================================================================
# ۷) بازیابی دیتابیس روی سرور جدید
# ==================================================================
log "بازیابی دیتابیس روی سرور جدید"
restore_db

# ==================================================================
# ۸) قدم‌های بعدی
# ==================================================================
cat <<EOF

════════════════════════════════════════════════════════
✅ انتقال داده تمام شد. سرور قدیم دست‌نخورده و در حال سرویس است.

اعداد بالا را با سرور قدیم مقایسه کن:
  ssh $OLD "psql \\\"\\\$(grep ^DATABASE_URL= $OLD_BASE/saas-store-backend/.env | cut -d= -f2- | tr -d '\\\"')\\\" -t -c 'SELECT count(*) FROM \\\"Order\\\";'"

قدم‌های بعدی (جزئیات در deploy/MIGRATION.md):
  ۱. SERVER_IP را در $BACKEND/.env به IP سرور جدید عوض کن
  ۲. کد را کلون/بیلد کن و با PM2 بالا بیاور
  ۳. nginx -t && systemctl reload nginx
  ۴. **قبل از هر تغییر DNS** با فایل hosts روی لپ‌تاپ خودت تست کن
  ۵. TTL رکوردهای DNS را به ۳۰۰ کم کن و یک روز صبر کن
  ۶. دوباره با حالت delta اجرا کن، بعد DNS را سوییچ کن:
       OLD_SERVER=$OLD bash $0 delta
  ۷. بعد از سوییچ: crontab را فعال کن و روی سرور قدیم غیرفعالش کن
════════════════════════════════════════════════════════
EOF
