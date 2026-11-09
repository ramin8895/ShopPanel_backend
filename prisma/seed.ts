import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  // ---- پلن‌های اشتراک ----
  // سه پلن شروع/رشد/حرفه‌ای هنگام بالا آمدن بک‌اند از روی
  // src/modules/plans/plans.config.ts ساخته/به‌روز می‌شوند (SubscriptionsService).
  // این‌جا چیزی ساخته نمی‌شود تا دو منبع متفاوت برای قیمت و امکانات نداشته باشیم.

  // ---- سوپرادمین ----
  // رمز پیش‌فرض عمداً حذف شده: هر کسی کد/seed را ببیند رمز سوپرادمین را می‌دانست.
  // قبل از اجرا بگذار:  SEED_ADMIN_EMAIL=you@example.com SEED_ADMIN_PASSWORD='<حداقل ۱۲ کاراکتر>'
  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword) {
    throw new Error('SEED_ADMIN_EMAIL و SEED_ADMIN_PASSWORD را ست کن (رمز پیش‌فرض وجود ندارد).');
  }
  const weak = ['admin@12345', 'password', '12345678', 'admin1234'];
  if (adminPassword.length < 12 || weak.includes(adminPassword.toLowerCase())) {
    throw new Error('رمز سوپرادمین ضعیف است: حداقل ۱۲ کاراکتر و غیرقابل‌حدس.');
  }
  const passwordHash = await bcrypt.hash(adminPassword, 12);
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {}, // اگر قبلاً ساخته شده رمزش را عوض نمی‌کند
    create: {
      email: adminEmail,
      passwordHash,
      fullName: 'Platform Admin',
      role: 'SUPER_ADMIN',
    },
  });

  console.log(`✅ Seed completed. Super admin: ${adminEmail}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
