import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  // ---- پلن‌های اشتراک ----
  const plans = [
    {
      name: 'پایه',
      slug: 'basic',
      priceMonthly: 99000,
      priceYearly: 990000,
      productLimit: 50,
      customDomainAllowed: false,
      features: ['۵۰ محصول', 'ساب‌دامین رایگان', 'پشتیبانی ایمیلی'],
    },
    {
      name: 'حرفه‌ای',
      slug: 'pro',
      priceMonthly: 249000,
      priceYearly: 2490000,
      productLimit: 500,
      customDomainAllowed: true,
      features: ['۵۰۰ محصول', 'دامین اختصاصی', 'پشتیبانی اولویت‌دار'],
    },
    {
      name: 'ویژه',
      slug: 'enterprise',
      priceMonthly: 599000,
      priceYearly: 5990000,
      productLimit: null,
      customDomainAllowed: true,
      features: ['محصول نامحدود', 'دامین اختصاصی', 'پشتیبانی اختصاصی'],
    },
  ];

  for (const p of plans) {
    await prisma.plan.upsert({
      where: { slug: p.slug },
      update: {},
      create: p as any,
    });
  }

  // ---- سوپرادمین ----
  const adminEmail = 'admin@platform.com';
  const passwordHash = await bcrypt.hash('Admin@12345', 10);
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      passwordHash,
      fullName: 'Platform Admin',
      role: 'SUPER_ADMIN',
    },
  });

  console.log('✅ Seed completed. Admin login: admin@platform.com / Admin@12345');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
