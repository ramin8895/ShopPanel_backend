import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { Public } from '../../common/decorators/auth.decorators';
import { InvoicesService } from './invoices.service';

/**
 * لینک‌های عمومی فاکتور (بدون ورود): فاکتور رسمی با کلید تصادفی ۱۹۲ بیتی،
 * رسید غیررسمی با امضای HMAC روی شناسه‌ی سفارش. noindex و no-store.
 */
@Public()
@Controller('public')
export class InvoicesPublicController {
  constructor(private readonly invoices: InvoicesService) {}

  private send(
    res: Response,
    out: { type: 'html' | 'pdf'; body: string | Buffer; filename: string },
  ) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (out.type === 'pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    } else {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    }
    res.send(out.body);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('invoices/:key')
  async formal(
    @Param('key') key: string,
    @Query('format') format: string,
    @Res() res: Response,
  ) {
    this.send(res, await this.invoices.renderFormal(key, format === 'pdf' ? 'pdf' : 'html'));
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('receipts/:orderId')
  async receipt(
    @Param('orderId') orderId: string,
    @Query('sig') sig: string,
    @Query('format') format: string,
    @Res() res: Response,
  ) {
    this.send(
      res,
      await this.invoices.renderReceipt(orderId, sig, format === 'pdf' ? 'pdf' : 'html'),
    );
  }
}
