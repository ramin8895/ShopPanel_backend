import { PrismaClient } from '@prisma/client';

/**
 * فعال‌سازی دستی یک فروشگاه (تا زمانی که ماژول پرداخت/اشتراک ساخته شود).
 * فروشگاه باید ACTIVE باشد تا استورفرانت آن را روی ساب‌دامین نشان دهد.
 *
 * اجرا:  npx ts-node prisma/activate-tenant.ts <subdomain>
 * مثال:  npx ts-node prisma/activate-tenant.ts myshop
 */
const prisma = new PrismaClient();

async function main() {
  const subdomain = process.argv[2]?.toLowerCase();
  if (!subdomain) {
    console.error('استفاده: npx ts-node prisma/activate-tenant.ts <subdomain>');
    process.exit(1);
  }

  const tenant = await prisma.tenant.findUnique({ where: { subdomain } });
  if (!tenant) {
    console.error(`فروشگاهی با ساب‌دامین «${subdomain}» پیدا نشد.`);
    process.exit(1);
  }

  const updated = await prisma.tenant.update({
    where: { subdomain },
    data: { status: 'ACTIVE' },
  });

  console.log(
    `✅ فروشگاه «${updated.name}» (${subdomain}.calendro.ir) فعال شد. status=${updated.status}`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
