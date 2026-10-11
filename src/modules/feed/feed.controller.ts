import { Controller, Get, Param, Res } from '@nestjs/common';
import { Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { Public } from '../../common/decorators/auth.decorators';
import { TorobCatalogService } from '../torob/torob-catalog.service';
import { PlanAccessService } from '../plans/plan-access.service';

@Controller('feed')
export class FeedController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: TorobCatalogService,
    private readonly access: PlanAccessService,
  ) {}

  /**
   * فید XML محصولات (نسخه‌ی قدیمی اتصال ترب؛ برای سازگاری نگه داشته شده).
   * مسیر اصلی اکنون Torob API v3 است (TorobApiController).
   * عمومی است؛ tenantId مستقیم از پارامتر می‌آید (نه CLS).
   *
   * اصلاح‌ها نسبت به نسخه‌ی قبل: دامنه‌ی اختصاصی، آدرس درست عکس (دامنه‌ی API)،
   * قیمت قبل از تخفیف، تنوع‌ها، و حذف محصولات soft-delete شده.
   */
  @Public()
  @Get('torob/:tenantId.xml')
  async torobFeed(
    @Param('tenantId') tenantId: string,
    @Res() res: Response,
  ) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { status: true },
    });

    const rows =
      tenant?.status === 'ACTIVE' && (await this.access.has(tenantId, 'TOROB'))
        ? TorobCatalogService.sort(
            await this.catalog.build(tenantId),
            'date_added_desc',
          )
        : [];

    const esc = (s: unknown) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const items = rows
      .map(
        (p) => `    <product>
      <id>${esc(p.page_unique)}</id>
      <group_id>${esc(p.product_group_id)}</group_id>
      <name>${esc(p.subtitle || p.title)}</name>
      <price>${p.current_price}</price>${
        p.old_price ? `\n      <old_price>${p.old_price}</old_price>` : ''
      }
      <availability>${p.availability ? 'instock' : 'outofstock'}</availability>
      <product_link>${esc(p.page_url)}</product_link>
      <image_link>${esc(p.image_links[0] ?? '')}</image_link>${
        p.guarantee ? `\n      <guarantee>${esc(p.guarantee)}</guarantee>` : ''
      }
    </product>`,
      )
      .join('\n');

    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.send(`<?xml version="1.0" encoding="UTF-8"?>
<products>
${items}
</products>`);
  }
}
