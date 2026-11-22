import {
  Controller,
  Get,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { LumiereService } from './lumiere.service';
import { Public } from '../../common/decorators/auth.decorators';

/**
 * فید همگام‌سازی که «لومیر» از آن می‌خواند (سمتِ سرور به سرور).
 *
 * `@Public()` است چون لومیر کاربر نیست و JWT ندارد؛ به‌جای آن هر درخواست با
 * امضای HMAC (راز مشترک `LUMIERE_SYNC_SECRET`) بررسی می‌شود. بدون امضای معتبر
 * هیچ داده‌ای برنمی‌گردد.
 *
 * توجه امنیتی: رشته‌ی امضاشده شامل «مسیر همراه با query string» است، وگرنه
 * می‌شد با یک امضای معتبر، `tenantId` را عوض کرد و کاتالوگ فروشگاه دیگری را
 * خواند.
 */
@SkipThrottle() // the HMAC signature is the protection; a full sync makes many calls/min
@Controller('lumiere/sync')
export class LumiereSyncController {
  constructor(private readonly lumiere: LumiereService) {}

  private assertSigned(request: Request): void {
    const timestamp = request.headers['x-lumiere-timestamp'];
    const signature = request.headers['x-lumiere-signature'];

    const valid = this.lumiere.verifySignature(
      typeof timestamp === 'string' ? timestamp : undefined,
      typeof signature === 'string' ? signature : undefined,
      request.method,
      request.originalUrl,
    );

    if (!valid) {
      throw new UnauthorizedException('امضای درخواست معتبر نیست.');
    }
  }

  /** فهرست فروشگاه‌هایی که لومیر باید بشناسد (فعال و غیرفعال) */
  @Public()
  @Get('merchants')
  listMerchants(@Req() request: Request) {
    this.assertSigned(request);
    return this.lumiere.listMerchantsForSync();
  }

  /**
   * یک صفحه از محصولات یک فروشگاه.
   *
   * `since` برای همگام‌سازی افزایشی و `cursor` برای صفحه‌بندیِ پایدار است.
   */
  @Public()
  @Get('products')
  listProducts(
    @Req() request: Request,
    @Query('tenantId') tenantId: string,
    @Query('since') since?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    this.assertSigned(request);
    return this.lumiere.listProductsForSync({
      tenantId,
      since,
      cursor,
      limit: Number.parseInt(limit ?? '200', 10) || 200,
    });
  }
}
