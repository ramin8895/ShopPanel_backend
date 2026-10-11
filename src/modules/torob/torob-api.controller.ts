import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { Response } from 'express';
import { Public } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveTenantByHost } from '../../common/utils/tenant-host';
import {
  TorobCatalogService,
  TorobProduct,
  TorobSort,
} from './torob-catalog.service';
import { TorobTokenError, verifyTorobToken } from './torob-jwt';

import { PlanAccessService } from '../plans/plan-access.service';
const PAGE_SIZE = 100;
const SORTS: TorobSort[] = ['date_added_desc', 'date_updated_desc', 'product_id_desc'];

/**
 * Torob API v3 — NexCart به‌عنوان «فروشگاه‌ساز همکار ترب».
 * مستندات: https://github.com/Torob/Torob-Sync/blob/master/product_api_v3.md
 *
 * ترب روی دامنه‌ی خود هر فروشگاه صدا می‌زند:
 *   POST https://<store-host>/torob_api/v3/products
 * استورفرانت (route handler) یا nginx درخواست را به این endpoint می‌فرستد و
 * hostname اصلی را در `x-store-host` می‌گذارد. aud توکن باید همان host باشد.
 */
@Public()
@SkipThrottle()
@Controller('torob/v3')
export class TorobApiController {
  private readonly logger = new Logger('TorobApi');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly catalog: TorobCatalogService,
    private readonly access: PlanAccessService,
  ) {}

  @Post('products')
  @HttpCode(200)
  async products(
    @Headers('x-store-host') storeHost: string | undefined,
    @Headers('host') host: string | undefined,
    @Headers('x-torob-token') token: string | undefined,
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
  ) {
    const reqHost = (storeHost || host || '').trim().toLowerCase();

    // ۱) احراز هویت ترب (قبل از هر کوئری)
    try {
      verifyTorobToken(token, reqHost);
    } catch (e) {
      if (e instanceof TorobTokenError) {
        this.logger.warn(`rejected torob token for ${reqHost}: ${e.message}`);
        return res.status(401).json({ error: e.message });
      }
      throw e;
    }

    // ۲) تشخیص فروشگاه
    const tenantId = await resolveTenantByHost(this.prisma, this.config, reqHost);
    if (!tenantId) return res.status(404).json({ error: 'shop not found' });

    // فروشنده می‌تواند اتصال ترب را از پنل خاموش کند
    const integration = await this.prisma.integration.findUnique({
      where: { tenantId_type: { tenantId, type: 'TOROB' } },
      select: { status: true },
    });
    if (integration?.status === 'DISCONNECTED') {
      return res.status(403).json({ error: 'torob integration is disabled by the shop' });
    }
    // اتصال ترب از پلن رشد به بالا
    if (!(await this.access.has(tenantId, 'TOROB'))) {
      return res.status(403).json({ error: 'torob integration is not included in the shop plan' });
    }

    // ۳) اعتبارسنجی بدنه — طبق مستندات هیچ مقدار پیش‌فرضی نمی‌گذاریم
    const parsed = this.parseBody(body);
    if ('error' in parsed) return res.status(400).json({ error: parsed.error });

    // ۴) پاسخ
    if (parsed.mode === 'urls' || parsed.mode === 'uniques') {
      const rows = await this.lookup(tenantId, parsed);
      return res.json(this.envelope(rows, 1, rows.length, 1));
    }

    const all = TorobCatalogService.sort(
      await this.catalog.build(tenantId),
      parsed.sort,
    );

    if (parsed.mode === 'cursor') {
      const start = parsed.cursor
        ? all.findIndex((r) => r.page_unique < parsed.cursor!)
        : 0;
      const slice = start < 0 ? [] : all.slice(start, start + PAGE_SIZE);
      const hasMore = start >= 0 && start + PAGE_SIZE < all.length;
      return res.json({
        ...this.envelope(slice, 1, null, null),
        next_cursor: hasMore ? slice[slice.length - 1].page_unique : null,
      });
    }

    const total = all.length;
    const maxPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const slice = all.slice((parsed.page - 1) * PAGE_SIZE, parsed.page * PAGE_SIZE);
    return res.json(this.envelope(slice, parsed.page, total, maxPages));
  }

  private envelope(
    products: TorobProduct[],
    currentPage: number,
    total: number | null,
    maxPages: number | null,
  ) {
    return {
      api_version: 'torob_api_v3',
      current_page: currentPage,
      total,
      max_pages: maxPages,
      next_cursor: null as string | null,
      products,
    };
  }

  private async lookup(
    tenantId: string,
    q: { mode: 'urls'; urls: string[] } | { mode: 'uniques'; uniques: string[] },
  ): Promise<TorobProduct[]> {
    if (q.mode === 'uniques') {
      const productIds = Array.from(new Set(q.uniques.map((u) => u.split('_')[0])));
      const rows = await this.catalog.build(tenantId, { productIds });
      const want = new Set(q.uniques);
      return rows.filter((r) => want.has(r.page_unique));
    }

    const parsed = q.urls
      .map((u) => TorobCatalogService.parsePageUrl(u))
      .filter((x): x is { slug: string; variantId?: string } => !!x);
    if (!parsed.length) return [];
    const rows = await this.catalog.build(tenantId, {
      slugs: Array.from(new Set(parsed.map((p) => p.slug))),
    });
    // URL بدون ?variant= برای محصول دارای تنوع → همه‌ی تنوع‌ها
    return rows.filter((r) =>
      parsed.some((p) => {
        const rp = TorobCatalogService.parsePageUrl(r.page_url);
        if (!rp || rp.slug !== p.slug) return false;
        return p.variantId ? rp.variantId === p.variantId : true;
      }),
    );
  }

  private parseBody(
    b: Record<string, unknown> | undefined,
  ):
    | { error: string }
    | { mode: 'urls'; urls: string[] }
    | { mode: 'uniques'; uniques: string[] }
    | { mode: 'page'; page: number; sort: TorobSort }
    | { mode: 'cursor'; cursor?: string; sort: TorobSort } {
    if (!b || typeof b !== 'object' || !Object.keys(b).length) {
      return { error: 'request body is empty' };
    }

    const strList = (v: unknown) =>
      Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x.length > 0);

    if ('page_urls' in b) {
      if (!strList(b.page_urls)) return { error: 'page_urls must be a non-empty list of strings' };
      return { mode: 'urls', urls: (b.page_urls as string[]).slice(0, 1000) };
    }
    if ('page_uniques' in b) {
      if (!strList(b.page_uniques)) return { error: 'page_uniques must be a non-empty list of strings' };
      return { mode: 'uniques', uniques: (b.page_uniques as string[]).slice(0, 1000) };
    }

    if (!('sort' in b)) return { error: 'sort parameter is not provided' };
    const sort = b.sort as TorobSort;
    if (!SORTS.includes(sort)) return { error: `invalid sort: ${String(b.sort)}` };

    // حالت cursor: sort=product_id_desc و بدون page/limit/size
    if (sort === 'product_id_desc' && !('page' in b)) {
      if ('limit' in b || 'size' in b) {
        return { error: 'limit/size are not allowed in cursor mode' };
      }
      if ('cursor' in b && (typeof b.cursor !== 'string' || !b.cursor)) {
        return { error: 'cursor must be a non-empty string' };
      }
      return { mode: 'cursor', cursor: b.cursor as string | undefined, sort };
    }

    if (!('page' in b)) return { error: 'page parameter is not provided' };
    if ('cursor' in b) return { error: 'cursor cannot be combined with page' };
    const page = b.page;
    if (typeof page !== 'number' || !Number.isInteger(page) || page < 1) {
      return { error: 'page must be a positive integer' };
    }
    return { mode: 'page', page, sort };
  }
}
