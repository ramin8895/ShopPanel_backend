import { Controller, Get, Param, Res } from '@nestjs/common';
import { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { Public } from '../../common/decorators/auth.decorators';

@Controller('feed')
export class FeedController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * فید XML محصولات برای ترب.
   * عمومی است (ربات ترب بدون لاگین می‌خواند).
   * tenantId را مستقیم از پارامتر می‌گیریم (نه از CLS) چون این endpoint
   * با prisma معمولی کوئری می‌زند نه scoped.
   */
  @Public()
  @Get('torob/:tenantId.xml')
  async torobFeed(
    @Param('tenantId') tenantId: string,
    @Res() res: Response,
  ) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, name: true, subdomain: true, status: true },
    });

    const products =
      tenant && tenant.status === 'ACTIVE'
        ? await this.prisma.product.findMany({
            where: { tenantId, status: 'ACTIVE' },
            include: { images: { orderBy: { sortOrder: 'asc' }, take: 1 } },
          })
        : [];

    const platformDomain =
      this.config.get<string>('PLATFORM_DOMAIN') ?? 'platform.com';
    const storeBase = tenant
      ? `https://${tenant.subdomain}.${platformDomain}`
      : '';

    const xml = this.buildXml(products, storeBase);
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.send(xml);
  }

  private buildXml(products: any[], storeBase: string) {
    const esc = (s: string) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const items = products
      .map((p) => {
        const image = p.images?.[0]?.url
          ? `${storeBase}${p.images[0].url}`
          : '';
        const link = `${storeBase}/product/${p.slug}`;
        const availability = p.stock > 0 ? 'instock' : 'outofstock';
        return `    <product>
      <id>${esc(p.id)}</id>
      <name>${esc(p.title)}</name>
      <price>${esc(p.price)}</price>
      <availability>${availability}</availability>
      <product_link>${esc(link)}</product_link>
      <image_link>${esc(image)}</image_link>
    </product>`;
      })
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<products>
${items}
</products>`;
  }
}
