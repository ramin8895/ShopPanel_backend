import { Global, Module } from '@nestjs/common';
import { InvoicesController } from './invoices.controller';
import { InvoicesPublicController } from './invoices-public.controller';
import { InvoicesService } from './invoices.service';
import { PdfRendererService } from './pdf-renderer.service';

/**
 * سراسری: ثبت سفارش (درخواست فاکتور)، لغو سفارش (ابطال خودکار) و اعلان
 * «سفارش قطعی شد» (صدور خودکار) هر کدام در ماژول دیگری‌اند.
 */
@Global()
@Module({
  controllers: [InvoicesController, InvoicesPublicController],
  providers: [InvoicesService, PdfRendererService],
  exports: [InvoicesService],
})
export class InvoicesModule {}
