import {
  BadGatewayException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { LumiereService } from './lumiere.service';
import { Public } from '../../common/decorators/auth.decorators';
import { SmsService } from '../sms/sms.service';
import { LumiereSmsDto } from './dto/lumiere-sms.dto';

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
  /** سقف داخلیِ ارسال از مسیر لومیر (در دقیقه) — پشتیبانِ بالای سقف روزانه‌ی SmsService */
  private smsWindowStart = 0;
  private smsInWindow = 0;
  private static readonly SMS_PER_MINUTE = 60;

  constructor(
    private readonly lumiere: LumiereService,
    private readonly sms: SmsService,
    private readonly config: ConfigService,
  ) {}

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

  /**
   * ارسال پیامک برای لومیر (کد ورود کاربران، هشدار کاهش قیمت).
   *
   * کلیدهای سرویس‌دهنده‌ی پیامک فقط این‌جاست؛ لومیر خودش هیچ کلیدی ندارد.
   * امضا روی مسیر + `?h=<sha256 بدنه>` است، پس بدنه (شماره و متن) بعد از امضا
   * قابل تغییر نیست.
   *
   * اگر `code` داده شود و `SMS_LUMIERE_OTP_PATTERN` تنظیم باشد، با الگو (خط
   * خدماتی) ارسال می‌شود؛ متغیر الگو همان `SMS_OTP_PATTERN_VAR` (پیش‌فرض code)
   * است. بدون الگو، متنِ آماده‌ی لومیر (با نام برند خودش) فرستاده می‌شود.
   */
  @Public()
  @Post('sms')
  async sendSms(@Req() request: Request, @Body() body: LumiereSmsDto) {
    this.assertSigned(request);

    const expected = createHash('sha256')
      .update(JSON.stringify(body))
      .digest('hex');
    const given = new URL(request.originalUrl, 'http://x').searchParams.get('h');
    if (given !== expected) {
      throw new UnauthorizedException('امضای درخواست معتبر نیست.');
    }

    const now = Date.now();
    if (now - this.smsWindowStart > 60_000) {
      this.smsWindowStart = now;
      this.smsInWindow = 0;
    }
    if (++this.smsInWindow > LumiereSyncController.SMS_PER_MINUTE) {
      throw new BadGatewayException('سقف ارسال پیامک لومیر پر شده است.');
    }

    const pattern = this.config.get<string>('SMS_LUMIERE_OTP_PATTERN');
    if (body.code && pattern) {
      const variable = this.config.get<string>('SMS_OTP_PATTERN_VAR') || 'code';
      if (await this.sms.sendPattern(body.to, pattern, { [variable]: body.code })) {
        return { ok: true };
      }
      // الگو ناموفق بود: به متن ساده برگرد
    }
    const result = await this.sms.sendResult(body.to, body.text);
    if (!result.ok) throw new BadGatewayException(result.error ?? 'ارسال ناموفق بود.');
    return { ok: true };
  }
}
