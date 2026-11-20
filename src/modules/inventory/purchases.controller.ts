import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { PurchasesService } from './purchases.service';
import {
  CreatePurchaseDto,
  PurchasePaymentDto,
  PurchasesQueryDto,
  SupplierDto,
  UpdatePurchaseDto,
  UpdateSupplierDto,
} from './dto/inventory.dto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { FinanceAccessGuard } from '../../common/guards/finance-access.guard';
import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

/** تأمین‌کننده‌ها و فاکتورهای خرید — اطلاعات مالی: فقط مالک/مدیر */
@RequiresFeature('ACCOUNTING_INVENTORY')
@UseGuards(TenantOwnershipGuard, FinanceAccessGuard)
@Controller()
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Get('suppliers')
  suppliers() {
    return this.purchases.suppliers();
  }
  @Post('suppliers')
  createSupplier(@Body() dto: SupplierDto) {
    return this.purchases.createSupplier(dto);
  }
  @Patch('suppliers/:id')
  updateSupplier(@Param('id') id: string, @Body() dto: UpdateSupplierDto) {
    return this.purchases.updateSupplier(id, dto);
  }
  @Delete('suppliers/:id')
  removeSupplier(@Param('id') id: string) {
    return this.purchases.removeSupplier(id);
  }

  @Get('purchases')
  list(@Query() q: PurchasesQueryDto) {
    return this.purchases.list(q);
  }
  @Get('purchases/:id')
  one(@Param('id') id: string) {
    return this.purchases.findOne(id);
  }
  @Post('purchases')
  create(@Body() dto: CreatePurchaseDto, @CurrentUser('userId') userId: string) {
    return this.purchases.create(dto, userId);
  }
  @Patch('purchases/:id')
  update(@Param('id') id: string, @Body() dto: UpdatePurchaseDto) {
    return this.purchases.update(id, dto);
  }
  @Post('purchases/:id/receive')
  receive(@Param('id') id: string, @CurrentUser('userId') userId: string) {
    return this.purchases.receive(id, userId);
  }
  @Post('purchases/:id/cancel')
  cancel(@Param('id') id: string) {
    return this.purchases.cancel(id);
  }
  @Post('purchases/:id/payments')
  pay(@Param('id') id: string, @Body() dto: PurchasePaymentDto) {
    return this.purchases.addPayment(id, dto);
  }
}
