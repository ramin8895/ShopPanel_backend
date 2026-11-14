import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveTenantByHost } from '../../common/utils/resolve-tenant';
import { SeoService } from './seo.service';
import { BlogService } from '../blog/blog.service';

/**
 * endpointهای عمومی سئو و وبلاگ برای استورفرانت.
 * فروشگاه مثل بقیه‌ی storefront از هدر x-store-host تشخیص داده می‌شود.
 */
@Public()
@Controller('storefront')
export class SeoStorefrontController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly seo: SeoService,
    private readonly blog: BlogService,
  ) {}

  private tenant(host?: string) {
    if (!host) throw new BadRequestException('store host missing');
    return resolveTenantByHost(this.prisma, this.config, host);
  }

  /**
   * نقشه‌ی ریدایرکت‌ها برای middleware استورفرانت. middleware آن را ۶۰ ثانیه
   * کش می‌کند و همه‌ی درخواست‌ها از IP سرور استورفرانت می‌آیند، پس سقف نرخ
   * per-IP این‌جا معنا ندارد و فقط صفحه‌های همه‌ی فروشگاه‌ها را می‌شکست.
   */
  @SkipThrottle()
  @Get('seo/redirects')
  async redirects(@Headers('x-store-host') host: string) {
    return this.seo.redirectMap(await this.tenant(host));
  }

  @SkipThrottle()
  @Post('seo/redirect-hit')
  @HttpCode(204)
  async redirectHit(@Headers('x-store-host') host: string, @Body() body: { from?: string }) {
    if (body?.from) await this.seo.recordRedirectHit(await this.tenant(host), body.from);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('seo/404')
  @HttpCode(204)
  async notFound(
    @Headers('x-store-host') host: string,
    @Body() body: { path?: string; referrer?: string },
  ) {
    if (body?.path) await this.seo.record404(await this.tenant(host), body.path, body.referrer);
  }

  // هر بازدید نمونه‌برداری‌شده فقط ۱ درخواست می‌فرستد (متریک‌ها batch می‌شوند)؛ سقف برای IPهای
  // مشترک (CGNAT/اینترنت موبایل) که چندین کاربر پشت یک آدرس‌اند، بالاتر از endpointهای معمول است.
  @Throttle({ default: { limit: 90, ttl: 60_000 } })
  @Post('seo/vitals')
  @HttpCode(204)
  async vitals(
    @Headers('x-store-host') host: string,
    @Body() body: { samples?: { metric: string; value: number; pageType?: string; device?: string }[] },
  ) {
    await this.seo.recordVitals(await this.tenant(host), body?.samples ?? []);
  }

  // ───────────── وبلاگ ─────────────

  @Get('blog')
  async blogList(
    @Headers('x-store-host') host: string,
    @Query('category') category?: string,
    @Query('tag') tag?: string,
    @Query('page') page?: string,
    @Query('search') search?: string,
  ) {
    return this.blog.publicList(await this.tenant(host), {
      category,
      tag,
      search,
      page: Number(page) || 1,
    });
  }

  @Get('blog/sitemap')
  async blogSitemap(@Headers('x-store-host') host: string) {
    const [posts, categories] = await this.blog.sitemapRows(await this.tenant(host));
    return { posts, categories };
  }

  @Get('blog/:slug')
  async blogPost(@Headers('x-store-host') host: string, @Param('slug') slug: string) {
    return this.blog.publicPost(await this.tenant(host), slug);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('blog/:slug/view')
  @HttpCode(204)
  async blogView(@Headers('x-store-host') host: string, @Param('slug') slug: string) {
    await this.blog.addView(await this.tenant(host), slug);
  }
}
