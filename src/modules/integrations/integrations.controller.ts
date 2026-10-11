import {
  Controller,
  Get,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { SearchConsoleService } from './search-console.service';
import { TorobService } from './torob.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { Public } from '../../common/decorators/auth.decorators';

import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly gsc: SearchConsoleService,
    private readonly torob: TorobService,
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly config: ConfigService,
  ) {}

  /** وضعیت همه‌ی اتصال‌ها برای نمایش در صفحه تنظیمات */
  @UseGuards(TenantOwnershipGuard)
  @Get()
  async list() {
    const tenantId = this.cls.get<string>('tenantId');
    const items = await this.prisma.integration.findMany({
      where: { tenantId },
      select: { type: true, status: true, connectedAt: true, config: true },
    });
    // آدرس‌های ترب همیشه تازه محاسبه شوند (دامنه‌ی اختصاصی ممکن است بعداً اضافه شده باشد)
    const torob = items.find((i) => i.type === 'TOROB');
    if (torob) torob.config = await this.torob.urls(tenantId);
    return items;
  }

  // ---------- Search Console ----------
  @UseGuards(TenantOwnershipGuard)
  @RequiresFeature('SEO_REPORTS')
  @Get('search-console/connect')
  connectGsc() {
    return this.gsc.buildAuthUrl();
  }

  /** callback گوگل — public چون گوگل کاربر را به اینجا redirect می‌کند */
  @Public()
  @Get('search-console/callback')
  async gscCallback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Res() res: Response,
  ) {
    await this.gsc.handleCallback(code, state);
    // برگشت کاربر به صفحه تنظیمات فرانت
    const frontendUrl =
      this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:3000';
    res.redirect(`${frontendUrl}/dashboard/settings?gsc=connected`);
  }

  @UseGuards(TenantOwnershipGuard)
  @RequiresFeature('SEO_REPORTS')
  @Get('search-console/sites')
  gscSites() {
    return this.gsc.listSites();
  }

  @UseGuards(TenantOwnershipGuard)
  @RequiresFeature('SEO_REPORTS')
  @Get('search-console/analytics')
  gscAnalytics(@Query('siteUrl') siteUrl: string) {
    return this.gsc.searchAnalytics(siteUrl);
  }

  @UseGuards(TenantOwnershipGuard)
  @Post('search-console/disconnect')
  gscDisconnect() {
    return this.gsc.disconnect();
  }

  // ---------- Torob ----------
  @UseGuards(TenantOwnershipGuard)
  @Get('torob')
  torobStatus() {
    return this.torob.getStatus();
  }

  @UseGuards(TenantOwnershipGuard)
  @RequiresFeature('TOROB')
  @Post('torob/enable')
  torobEnable() {
    return this.torob.enable();
  }

  @UseGuards(TenantOwnershipGuard)
  @Post('torob/disable')
  torobDisable() {
    return this.torob.disable();
  }
}
