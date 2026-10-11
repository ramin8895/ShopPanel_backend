# تغییرات نکس‌کارت — ۱۹ مهر ۱۴۰۵ (بخش دوم)

تیکت پشتیبانی فروشنده ↔ نکس‌کارت، اطلاعیه‌ها و اخبار برای فروشنده‌ها با پیامک دستی، و رابط پنل ادمین برای پلن‌ها، تیکت‌ها و اطلاعیه‌ها.

**مایگریشن دارد:** `20261011100000_tickets_announcements`. روی Postgres خالی همراه همه‌ی مایگریشن‌های قبلی تست شده است. قبلش بکاپ دیتابیس بگیر.

## ۱. تیکت پشتیبانی (رشته‌ای)
جدول قبلی `SupportTicket` (که دستیار هوشمند در آن تیکت می‌ساخت) گسترش یافت. ستون‌های جدید: `source` (ASSISTANT/SELLER)، `category`، `priority`، `createdById`، `lastMessageAt`، `unreadBySeller`، `unreadByAdmin` و `resolvedAt`. جدول جدید `SupportTicketMessage` برای پیام‌هاست. تیکت‌های قبلی دستیار سر جایشان می‌مانند.

**وضعیت‌ها:** `OPEN` = منتظر پاسخ پشتیبانی، `IN_PROGRESS` = پاسخ داده شد، `RESOLVED` = بسته شد. پیام فروشنده روی تیکت بسته، آن را دوباره باز می‌کند.

**پنل فروشنده** (`TenantOwnershipGuard`، مالک و کارمند):
| مسیر | کار |
|---|---|
| `GET /tickets` | تیکت‌های فروشگاه |
| `GET /tickets/unread-count` | تعداد تیکت‌هایی که پاسخ خوانده‌نشده دارند (برای نشان منو) |
| `GET /tickets/:id` | جزئیات و پیام‌ها؛ خوانده‌شده می‌شود. نام کارمند پشتیبانی «پشتیبانی نکس‌کارت» نشان داده می‌شود |
| `POST /tickets` | `{ subject, category: BUG\|BILLING\|QUESTION\|FEATURE\|OTHER, priority?: NORMAL\|URGENT, body, attachments?: string[] }` |
| `POST /tickets/:id/messages` | `{ body, attachments? }` |
| `POST /tickets/:id/resolve` | فروشنده خودش می‌بندد |

- پیوست‌ها آدرس‌هایی هستند که از `POST /uploads/image` برگشته‌اند (حداکثر ۵ تصویر).
- سقف ۱۰ تیکت جدید در ۲۴ ساعت برای هر فروشگاه.

**پنل ادمین:** `GET /admin/tickets?status=ACTIVE|OPEN|IN_PROGRESS|RESOLVED&source=SELLER|ASSISTANT&search=`، `GET /admin/tickets/unread-count`، `GET /admin/tickets/:id`، `POST /admin/tickets/:id/messages { body, attachments?, notifySms?, status? }` و `PATCH /admin/tickets/:id { status?, priority?, category? }`. همه در لاگ ممیزی ثبت می‌شوند. مسیرهای قدیمی `/assistant/tickets` هم هنوز کار می‌کنند.

**پیامک:**
- با تیک «اطلاع با پیامک» موقع پاسخ ادمین، به موبایل مالک فروشگاه این پیامک می‌رود: «نکس‌کارت: به تیکت «…» پاسخ داده شد» همراه لینک `/dashboard/tickets`.
- **اختیاری:** اگر `SUPPORT_ALERT_PHONE=09xxxxxxxxx` را در `.env` بگذاری، با هر تیکت جدید (یا باز شدن دوباره‌ی تیکت) یک پیامک کوتاه برایت می‌آید.
- هر دو از همان سقف روزانه‌ی پیامک کم می‌کنند.

## ۲. اطلاعیه‌ها و اخبار
جدول‌های `Announcement` و `AnnouncementRead` (وضعیت خوانده‌شده برای هر کاربر).
- **نوع:** INFO (اطلاع‌رسانی)، UPDATE (قابلیت جدید)، WARNING (نیاز به اقدام)، MAINTENANCE (اختلال یا به‌روزرسانی).
- **امکانات:** پیش‌نویس و انتشار، سنجاق، و لینک اختیاری «بیشتر بدانید».

**پنل فروشنده** (هر کاربر لاگین‌شده، بدون `x-tenant-id`): `GET /announcements`، `GET /announcements/unread-count` (همراه `latest` برای بنر بالای پنل)، `POST /announcements/:id/read` و `POST /announcements/read-all`.

**پنل ادمین:** `GET/POST /admin/announcements`، `PATCH/DELETE /admin/announcements/:id` و `POST /admin/announcements/:id/sms`.

**پیامک فقط با دکمه:** انتشار هیچ پیامکی نمی‌فرستد.
- `POST …/sms { audience: ACTIVE|SUBSCRIBED|ALL, text?, dryRun?, force? }` از همان سیستم «پیامک به فروشنده‌ها» استفاده می‌کند، پس سقف روزانه، تاریخچه، پیشرفت و دکمه‌ی لغو همان‌جاست.
- `dryRun` فقط تعداد گیرنده و بخش‌ها را برمی‌گرداند.
- ارسال دوباره بدون `force` رد می‌شود.
- اطلاعیه‌ی پیش‌نویس پیامک نمی‌شود.

## ۳. پنل ادمین (`saas-store-admin`)
- **پلن‌ها:**
  - در تب «اشتراک» فروشگاه: پلن فعلی، نوار مصرف محصول و کاربر نسبت به سقف، کارت‌های سه پلن برای «تغییر پلن بدون تغییر تاریخ»، و تمدید با انتخاب پلن (همراه پیش‌بینی تاریخ انقضا و اعتبار تبدیل‌شده و دکمه‌ی «درج قیمت تعرفه»).
  - در لیست فروشگاه‌ها: نشان پلن، فیلتر پلن، تغییر سریع پلن و ستون پلن در خروجی CSV.
  - در فرم ساخت فروشگاه: انتخاب پلن؛ برای تریال پیش‌فرض رشد است.
  - در «نمای کلی»: نشان پلن. در صفحه‌ی «پلن‌ها»: توضیح اینکه سه پلن اصلی از کد خوانده می‌شوند.
- **تیکت‌ها** (`/support`، بازنویسی کامل):
  - صندوق دوستونه: فهرست با فیلتر وضعیت، منبع و جستجو، و نقطه‌ی «خوانده‌نشده» و نشان «فوری».
  - گفتگو با اطلاعات فروشگاه، پلن و تلفن.
  - پاسخ با تصویر، تیک پیامک و «پاسخ و بستن»، به‌همراه تغییر وضعیت و اولویت.
  - لینک مستقیم با `?id=` و تازه‌سازی خودکار هر ۳۰ ثانیه.
  - نشان قرمز تعداد خوانده‌نشده کنار منو.
- **اطلاعیه‌ها** (`/announcements`، جدید):
  - فهرست با وضعیت، نوع، سنجاق، تعداد خوانده‌شده و وضعیت پیامک.
  - ویرایشگر با پیش‌نمایش ظاهر در پنل فروشنده.
  - پنجره‌ی پیامک با انتخاب گیرنده‌ها، متن قابل ویرایش (متغیرهای `{store}` و `{name}`)، تعداد گیرنده و بخش‌ها، نمونه‌ی متن و تأیید دومرحله‌ای.

## ۴. دیپلوی
```bash
# ── بک‌اند ──
cd /var/www/nexcart/saas-store-backend
bash deploy/scripts/backup.sh db-only        # بکاپ دیتابیس قبل از migration
unzip -o /tmp/saas-store-backend-changed.zip -d .
rm -f src/modules/subscriptions/subscription-packages.ts
npm ci
npx prisma migrate deploy
npx prisma generate
npm run build && pm2 restart nexcart-api
# (اختیاری) echo 'SUPPORT_ALERT_PHONE=09145275658' >> .env && pm2 restart nexcart-api --update-env

# ── پنل ادمین ──
cd /var/www/nexcart/saas-store-admin
unzip -o /tmp/saas-store-admin-changed.zip -d .
npm run build && pm2 restart <admin>
```
اسم پروسه‌ها را از `pm2 list` بردار.

## ۵. محدودیت‌های تست
- بک‌اند با `tsc` و `nest build` کامپایل شد.
- مایگریشن روی Postgres واقعی اجرا شد.
- منطق پلن‌ها با تست جدا چک شد.
- پنل ادمین با `next build` ساخته شد و صفحه‌ها با یک API ساختگی در دسکتاپ و موبایل باز و بررسی شدند.
- اجرای کامل بک‌اند با دیتابیس ممکن نبود، چون موتور Prisma از محیط من دانلود نمی‌شود. بعد از دیپلوی این‌ها را یک بار از پنل امتحان کن: ساخت اطلاعیه، dryRun پیامک و پاسخ به یک تیکت.

## ۶. قدم بعد: پنل فروشنده
صفحه‌ی «تیکت‌ها» (`/dashboard/tickets`)، صفحه‌ی «اطلاعیه‌ها» (`/dashboard/announcements`) با بنر بالای پنل و نشان خوانده‌نشده، صفحه‌ی خرید سه‌پلنی، و پیام «ارتقا بده» روی خطاهای `PLAN_UPGRADE_REQUIRED` و `PLAN_LIMIT_REACHED`. همه‌ی APIهایش آماده است.
