import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  // ---- پلن‌های اشتراک ----
  // سه پلن شروع/رشد/حرفه‌ای هنگام بالا آمدن بک‌اند از روی
  // src/modules/plans/plans.config.ts ساخته/به‌روز می‌شوند (SubscriptionsService).
  // این‌جا چیزی ساخته نمی‌شود تا دو منبع متفاوت برای قیمت و امکانات نداشته باشیم.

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
