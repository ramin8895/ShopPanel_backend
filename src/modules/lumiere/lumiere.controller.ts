import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { LumiereService } from './lumiere.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

/**
 * endpointهای پنل فروشنده برای بخش «لومیر» در تنظیمات.
 *
 * همه با `TenantOwnershipGuard` محافظت می‌شوند؛ یعنی فروشنده فقط می‌تواند
 * فروشگاهِ خودش را تنظیم کند (tenantId از هدر x-tenant-id و بررسی مالکیت).
 */
@Controller('lumiere')
@UseGuards(TenantOwnershipGuard)
export class LumiereController {
  constructor(private readonly lumiere: LumiereService) {}

  /** وضعیت + تنظیمات فعلی (بدون تماس با لومیر — سریع، برای بارگذاری اولیه‌ی تب) */
  @Get('settings')
  getSettings() {
    return this.lumiere.getSettings();
  }

  /** وضعیت کامل شامل آمار ایندکس از سمت لومیر */
  @Get('status')
  getStatus() {
    return this.lumiere.getSyncStatus();
  }

  @Post('enable')
  enable() {
    return this.lumiere.enable();
  }

  @Post('disable')
  disable() {
    return this.lumiere.disable();
  }

  @Patch('settings')
  updateSettings(
    @Body()
    body: {
      autoSync?: boolean;
      shippingHours?: number | null;
      freeShippingAbove?: number | null;
      city?: string | null;
      excludedProductIds?: string[];
      excludedCategoryIds?: string[];
    },
  ) {
    return this.lumiere.updateSettings(body);
  }

  /** «همگام‌سازی حالا» */
  @Post('sync')
  sync() {
    return this.lumiere.triggerManualSync();
  }

  /** پنهان/نمایش یک محصول در نتایج لومیر */
  @Post('products/:id/visibility')
  toggleProduct(@Param('id') id: string, @Body() body: { hidden?: boolean }) {
    return this.lumiere.toggleProduct(id, body?.hidden === true);
  }

  /** پنهان/نمایش یک دسته‌بندی در نتایج لومیر */
  @Post('categories/:id/visibility')
  toggleCategory(@Param('id') id: string, @Body() body: { hidden?: boolean }) {
    return this.lumiere.toggleCategory(id, body?.hidden === true);
  }

  /**
   * آمار عملکرد: نمایش در جست‌وجو، بازدید محصول، کلیک، CTR و تعداد پیشنهاد
   * توسط هوش مصنوعی.
   */
  @Get('analytics')
  getAnalytics(@Query('days') days?: string) {
    return this.lumiere.getAnalytics(Number.parseInt(days ?? '30', 10) || 30);
  }
}
