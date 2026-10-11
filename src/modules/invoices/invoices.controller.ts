import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { NoImpersonation } from '../../common/decorators/auth.decorators';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { InvoicesService } from './invoices.service';
import {
  CancelInvoiceDto,
  InvoiceBuyerDto,
  InvoiceSettingsDto,
  IssueInvoiceDto,
  ReissueInvoiceDto,
} from './dto/invoice.dto';

import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
const actorOf = (u: AuthUser) => ({
  userId: u.userId,
  email: u.impersonatorEmail ? `${u.impersonatorEmail} (جانشینی)` : u.email,
  impersonated: !!u.impersonatedBy,
});

/** فاکتور رسمی/غیررسمی — پنل فروشنده */
@UseGuards(TenantOwnershipGuard)
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly cls: ClsService,
  ) {}

  @Get('settings')
  async getSettings() {
    const s = await this.invoices.getSettings(this.cls.get<string>('tenantId'));
    return { ...s, pdfAvailable: this.invoices.pdfAvailable() };
  }

  @Patch('settings')
  saveSettings(@Body() dto: InvoiceSettingsDto) {
    return this.invoices.saveSettings(this.cls.get<string>('tenantId'), dto);
  }

  @Get()
  list(@Query('status') status?: string, @Query('search') search?: string) {
    return this.invoices.list({ status, search });
  }

  /** سفارش‌های دارای درخواست فاکتور رسمیِ صادرنشده */
  @Get('requests')
  requests() {
    return this.invoices.pendingRequests();
  }

  @Get('order/:orderId')
  forOrder(@Param('orderId') orderId: string) {
    return this.invoices.forOrder(orderId);
  }

  /** ثبت/اصلاح مشخصات خریدار توسط فروشنده (بدون صدور) */
  @RequiresFeature('FORMAL_INVOICE')
  @Patch('order/:orderId/request')
  setRequest(@Param('orderId') orderId: string, @Body() dto: InvoiceBuyerDto) {
    return this.invoices.sellerSetRequest(orderId, dto);
  }

  @RequiresFeature('FORMAL_INVOICE')

  @Post('order/:orderId/issue')
  @HttpCode(200)
  async issue(
    @Param('orderId') orderId: string,
    @Body() dto: IssueInvoiceDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.invoices.issue(orderId, dto.buyer, actorOf(user));
    return this.invoices.forOrder(orderId);
  }

  // ابطال سند مالی‌ای است که به مشتری تحویل شده → در جانشینی مسدود
  @NoImpersonation()
  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() dto: CancelInvoiceDto) {
    return this.invoices.cancel(id, dto.reason);
  }

  @NoImpersonation()
  @RequiresFeature('FORMAL_INVOICE')
  @Post(':id/reissue')
  @HttpCode(200)
  reissue(
    @Param('id') id: string,
    @Body() dto: ReissueInvoiceDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.invoices.reissue(id, dto.buyer, dto.reason ?? '', actorOf(user));
  }
}
