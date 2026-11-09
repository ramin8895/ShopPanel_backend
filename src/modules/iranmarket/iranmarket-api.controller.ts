import { Controller, Get, Headers, Query, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { Response } from 'express';
import { Public } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveTenantByHost } from '../../common/utils/tenant-host';
import { TorobCatalogService } from '../torob/torob-catalog.service';

const PAGE_SIZE = 100;

/** یک ردیف در خروجی ایران‌مارکت (همان نام فیلدهای مستندات آن‌ها) */
export interface IranMarketProduct {
  title: string;
  /** قیمت قبل از تخفیف، تومان */
  price: number;
  product_id: string;
  page_url: string;
  /** موجود: 1، ناموجود: 0 */
  availability: 0 | 1;
  /** درصد تخفیف، 0 تا 99 */
  off: number;
  /** لینک تصاویر، با کاما جدا */
  image: string;
  /** دسته‌بندی‌ها (از ریشه تا برگ)، با کاما جدا */
  category: string;
  guarantee: string;
}

/**
 * فید ایران‌مارکت — فروشنده «آدرس API» را در پنل ایران‌مارکت ثبت می‌کند:
 *   GET https://<store-host>/iranmarket_api/products?page=1
 * استورفرانت (route handler) درخواست را به این endpoint می‌فرستد و hostname
 * اصلی را در `x-store-host` می‌گذارد. داده‌ی عمومی است (همان چیزی که در سایت
 * و سایت‌مپ دیده می‌شود)، پس احراز هویت ندارد.
 */
@Public()
@SkipThrottle()
@Controller('iranmarket')
export class IranMarketApiController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly catalog: TorobCatalogService,
  ) {}

  @Get('products')
  async products(
    @Headers('x-store-host') storeHost: string | undefined,
    @Headers('host') host: string | undefined,
    @Query('page') pageRaw: string | undefined,
    @Res() res: Response,
  ) {
    const reqHost = (storeHost || host || '').trim().toLowerCase();
    const tenantId = await resolveTenantByHost(this.prisma, this.config, reqHost);
    if (!tenantId) return res.status(404).json({ error: 'shop not found' });

    const page = pageRaw === undefined || pageRaw === '' ? 1 : Number(pageRaw);
    if (!Number.isInteger(page) || page < 1) {
      return res.status(400).json({ error: 'page must be a positive integer' });
    }

    // ترتیب پایدار: قدیمی‌ترین اول — با اضافه‌شدن کالای جدید، صفحه‌های قبلی جابه‌جا نمی‌شوند
    const all = (await this.catalog.build(tenantId, { keepPriceWhenUnavailable: true })).sort(
      (a, b) =>
        a.date_added < b.date_added ? -1 : a.date_added > b.date_added ? 1 : a.page_unique < b.page_unique ? -1 : 1,
    );
    const total_pages_count = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
    const slice = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    // مسیر دسته‌بندی (ریشه ← برگ) فقط برای همین صفحه
    const productIds = Array.from(new Set(slice.map((r) => r.page_unique.split('_')[0])));
    const [cats, prods] = await Promise.all([
      this.prisma.category.findMany({
        where: { tenantId },
        select: { id: true, name: true, parentId: true },
      }),
      this.prisma.product.findMany({
        where: { tenantId, id: { in: productIds } },
        select: { id: true, categoryId: true },
      }),
    ]);
    const catById = new Map(cats.map((c) => [c.id, c]));
    const catOfProduct = new Map(prods.map((p) => [p.id, p.categoryId]));
    const pathFor = (productId: string): string[] => {
      const out: string[] = [];
      let cur = catById.get(catOfProduct.get(productId) ?? '');
      for (let i = 0; cur && i < 10; i++) {
        out.unshift(cur.name.replace(/,/g, '،'));
        cur = cur.parentId ? catById.get(cur.parentId) : undefined;
      }
      return out;
    };

    const products: IranMarketProduct[] = slice.map((r) => {
      const list = r.old_price && r.old_price > r.current_price ? r.old_price : r.current_price;
      const off = list > 0 ? Math.min(99, Math.max(0, Math.round(((list - r.current_price) / list) * 100))) : 0;
      return {
        title: (r.subtitle || r.title).slice(0, 500),
        price: Math.round(list),
        product_id: r.page_unique,
        page_url: r.page_url,
        availability: r.availability ? 1 : 0,
        off,
        image: r.image_links.map((u) => u.replace(/,/g, '%2C')).join(','),
        category: pathFor(r.page_unique.split('_')[0]).join(','),
        guarantee: r.guarantee ?? '',
      };
    });

    return res.json({ total_pages_count, products });
  }
}
