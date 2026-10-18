import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { IsIn, IsInt, IsOptional } from 'class-validator';
import { PLAN_SLUGS, PlanSlug } from '../plans/plans.config';
import { SubscriptionsService } from './subscriptions.service';
import { parseGatewayCallback } from '../payments/gateways/gateway.factory';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { Public } from '../../common/decorators/auth.decorators';

class PurchaseDto {
  @IsInt()
  @IsIn([1, 3, 6, 12])
  months: number;

  /** پلن خرید؛ اگر نیاید پلن پولی فعلی یا پلن شروع */
  @IsOptional()
  @IsIn(PLAN_SLUGS as unknown as string[])
  plan?: PlanSlug;
}

@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  // ───────── فروشنده (نیاز به مالکیت فروشگاه) ─────────

  @UseGuards(TenantOwnershipGuard)
  @Get('packages')
  packages(@Query('plan') plan?: string) {
    return this.subscriptions.getPackages(plan);
  }

  /** سه پلن با بسته‌ها + پلن فعلی فروشگاه */
  @UseGuards(TenantOwnershipGuard)
  @Get('plans')
  plans() {
    return this.subscriptions.getPlans();
  }

  @UseGuards(TenantOwnershipGuard)
  @Get('me')
  me() {
    return this.subscriptions.getMySubscription();
  }

  @UseGuards(TenantOwnershipGuard)
  @Post('purchase')
  purchase(@Body() dto: PurchaseDto) {
    return this.subscriptions.purchase(dto.months, dto.plan);
  }

  // ───────── بازگشت از درگاه (عمومی، بدون توکن کاربر) ─────────

  /** صفحه‌ی شبیه‌سازی پرداخت (فقط حالت تست) */
  @Public()
  @Get('payment/mock')
  mock(@Query('token') token: string, @Res() res: Response) {
    res.type('html').send(this.subscriptions.mockPageHtml(token));
  }

  /**
   * تأیید پرداخت و هدایت به پنل. توکن در مسیر است تا درگاه واقعی بتواند
   * ?Authority=..&Status=.. را بی‌ابهام اضافه کند.
   */
  @Public()
  @Get('payment/verify/:token')
  async verify(
    @Param('token') token: string,
    @Query() query: Record<string, string>,
    @Res() res: Response,
  ) {
    // زرین‌پال: Authority/Status · زیبال: trackId/success
    const { authority, status } = parseGatewayCallback(query);
    const redirect = await this.subscriptions.verifyAndRedirect(
      token,
      status,
      authority,
    );
    res.redirect(redirect);
  }
}
