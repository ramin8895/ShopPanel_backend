import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

/**
 * داده‌ی دمو برای استورفرانت: یک فروشگاه فعال «myshop» با دسته‌بندی،
 * برند و چند محصول (بعضی تخفیف‌دار) تا صفحه‌ی اصلی واقعی پر شود.
 * idempotent است؛ می‌توان چندبار اجرا کرد.
 */
async function main() {
  // ---- مالک فروشگاه ----
  const owner = await prisma.user.upsert({
    where: { email: 'owner@myshop.com' },
    update: {},
    create: {
      email: 'owner@myshop.com',
      passwordHash: await bcrypt.hash('Owner@12345', 10),
      fullName: 'مالک نمونه',
      role: 'OWNER',
    },
  });

  // ---- فروشگاه (ACTIVE تا storefront آن را resolve کند) ----
  const tenant = await prisma.tenant.upsert({
    where: { subdomain: 'myshop' },
    update: { status: 'ACTIVE' },
    create: {
      name: 'فروشگاه نمونه',
      subdomain: 'myshop',
      status: 'ACTIVE',
      ownerId: owner.id,
    },
  });

  // ---- تنظیمات فروشگاه ----
  await prisma.storeSettings.upsert({
    where: { tenantId: tenant.id },
    update: {},
    create: {
      tenantId: tenant.id,
      description:
        'فروشگاه نمونه برای نمایش امکانات؛ بهترین کالاها با ارسال سریع و ضمانت بازگشت.',
      phone: '02112345678',
      address: 'تهران، خیابان نمونه، پلاک ۱۲',
      instagram: 'https://instagram.com/',
      telegram: 'https://t.me/',
      metaTitle: 'فروشگاه نمونه | خرید آنلاین',
      metaDescription: 'خرید آنلاین با بهترین قیمت',
    },
  });

  // ---- برند ----
  const brand = await prisma.brand.upsert({
    where: { tenantId_slug: { tenantId: tenant.id, slug: 'sample-brand' } },
    update: {},
    create: { tenantId: tenant.id, name: 'برند نمونه', slug: 'sample-brand' },
  });

  // ---- دسته‌بندی‌ها ----
  const categoryData = [
    { name: 'پوشاک مردانه', slug: 'men' },
    { name: 'پوشاک زنانه', slug: 'women' },
    { name: 'دیجیتال', slug: 'digital' },
    { name: 'خانه و آشپزخانه', slug: 'home' },
  ];
  const categories: Record<string, string> = {};
  for (let i = 0; i < categoryData.length; i++) {
    const c = categoryData[i];
    const cat = await prisma.category.upsert({
      where: { tenantId_slug: { tenantId: tenant.id, slug: c.slug } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: c.name,
        slug: c.slug,
        sortOrder: i,
        imageUrl: `https://picsum.photos/seed/cat-${c.slug}/400/400`,
      },
    });
    categories[c.slug] = cat.id;
  }

  // ---- محصولات ----
  const products = [
    { title: 'تیشرت نخی مردانه', slug: 'mens-tshirt', price: 480000, compareAtPrice: 650000, cat: 'men', stock: 25 },
    { title: 'پیراهن کلاسیک', slug: 'classic-shirt', price: 920000, cat: 'men', stock: 12 },
    { title: 'شلوار جین', slug: 'jeans', price: 1350000, compareAtPrice: 1800000, cat: 'men', stock: 8 },
    { title: 'مانتو تابستانی', slug: 'summer-coat', price: 1100000, cat: 'women', stock: 15 },
    { title: 'شال نخی', slug: 'cotton-scarf', price: 290000, compareAtPrice: 390000, cat: 'women', stock: 40 },
    { title: 'کیف دستی چرم', slug: 'leather-bag', price: 2400000, cat: 'women', stock: 6 },
    { title: 'هدفون بی‌سیم', slug: 'wireless-headphone', price: 1850000, compareAtPrice: 2300000, cat: 'digital', stock: 20 },
    { title: 'ماوس گیمینگ', slug: 'gaming-mouse', price: 760000, cat: 'digital', stock: 30 },
    { title: 'پاوربانک ۲۰۰۰۰', slug: 'powerbank', price: 540000, compareAtPrice: 720000, cat: 'digital', stock: 0 },
    { title: 'سرویس قابلمه', slug: 'cookware-set', price: 3200000, cat: 'home', stock: 5 },
    { title: 'فلاسک استیل', slug: 'steel-flask', price: 420000, compareAtPrice: 560000, cat: 'home', stock: 18 },
    { title: 'چراغ مطالعه', slug: 'desk-lamp', price: 680000, cat: 'home', stock: 22 },
  ];

  for (const p of products) {
    const product = await prisma.product.upsert({
      where: { tenantId_slug: { tenantId: tenant.id, slug: p.slug } },
      update: {
        price: p.price,
        compareAtPrice: p.compareAtPrice ?? null,
        stock: p.stock,
      },
      create: {
        tenantId: tenant.id,
        categoryId: categories[p.cat],
        brandId: brand.id,
        title: p.title,
        slug: p.slug,
        price: p.price,
        compareAtPrice: p.compareAtPrice ?? null,
        stock: p.stock,
        status: 'ACTIVE',
        description: `${p.title} — کیفیت عالی با ضمانت اصالت کالا.`,
      },
    });

    // عکس‌ها (اگر قبلاً نبود)
    const existingImages = await prisma.productImage.count({
      where: { productId: product.id },
    });
    if (existingImages === 0) {
      await prisma.productImage.createMany({
        data: [
          { productId: product.id, url: `https://picsum.photos/seed/${p.slug}-1/700/700`, sortOrder: 0 },
          { productId: product.id, url: `https://picsum.photos/seed/${p.slug}-2/700/700`, sortOrder: 1 },
        ],
      });
    }
  }

  console.log(
    `✅ Demo seed completed. Store "myshop" (${tenant.id}) with ${products.length} products.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
