import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/auth.decorators';
import { AdminAnalyticsService } from './admin-analytics.service';

/** آمار و گزارش‌های مدیریتی پلتفرم (فقط سوپرادمین) */
@Roles('SUPER_ADMIN')
@Controller('admin/analytics')
export class AdminAnalyticsController {
  constructor(private readonly svc: AdminAnalyticsService) {}

  /** KPI، سری زمانی و تفکیک پلن/درگاه. range = 7d | 30d | 90d | 12m | custom (+from,to) */
  @Get('summary')
  summary(@Query('range') range?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.summary(this.svc.resolveRange(range, from, to));
  }

  @Get('payments')
  payments(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('gateway') gateway?: string,
    @Query('plan') plan?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.payments(
      {
        status,
        gateway,
        plan,
        search,
        page: page ? Number(page) || 1 : undefined,
        limit: limit ? Number(limit) || 30 : undefined,
      },
      this.svc.resolveRange(range, from, to),
    );
  }

  @Get('payments/export')
  async exportPayments(
    @Res() res: Response,
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('gateway') gateway?: string,
    @Query('plan') plan?: string,
    @Query('search') search?: string,
  ) {
    const csv = await this.svc.paymentsCsv(
      { status, gateway, plan, search },
      this.svc.resolveRange(range, from, to),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="payments-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  }
}
