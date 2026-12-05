import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  // ---- پلن‌های اشتراک ----
  // پلن‌ها توسط Plans/Subscriptions مدیریت می‌شوند و در seed ساخته نمی‌شوند.

  // ---- سوپرادمین ----
  // رمز پیش‌فرض وجود ندارد. در حالت OTP فعال، شماره مدیر نیز الزامی است.
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  const adminPhone = process.env.SEED_ADMIN_PHONE?.trim();
  const otpEnabled = process.env.OTP_ENABLED !== 'false';

  if (!adminEmail || !adminPassword) {
    throw new Error('SEED_ADMIN_EMAIL و SEED_ADMIN_PASSWORD را تنظیم کن.');
  }
  if (otpEnabled && !adminPhone) {
    throw new Error('برای ورود دومرحله‌ای، SEED_ADMIN_PHONE الزامی است.');
  }
  if (adminPhone && !/^09\d{9}$/.test(adminPhone)) {
    throw new Error('SEED_ADMIN_PHONE باید با قالب 09123456789 باشد.');
  }

  const weak = ['admin@12345', 'password', '12345678', 'admin1234'];
  if (adminPassword.length < 12 || weak.includes(adminPassword.toLowerCase())) {
    throw new Error('رمز سوپرادمین ضعیف است: حداقل ۱۲ کاراکتر و غیرقابل‌حدس.');
  }

  const passwordHash = await bcrypt.hash(adminPassword, 12);
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: adminPhone ? { phone: adminPhone } : {},
    create: {
      email: adminEmail,
      passwordHash,
      phone: adminPhone || null,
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
