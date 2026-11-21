import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AccountingService } from './accounting.service';
import {
  CreateExpenseDto,
  ExpensesQueryDto,
  RangeQueryDto,
  TopProductsQueryDto,
  UpdateExpenseDto,
} from './dto/accounting.dto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { FinanceAccessGuard } from '../../common/guards/finance-access.guard';
import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

/** حسابداری فروشگاه (پلن حرفه‌ای) — فقط مالک/مدیر */
@RequiresFeature('ACCOUNTING_INVENTORY')
@UseGuards(TenantOwnershipGuard, FinanceAccessGuard)
@Controller('accounting')
export class AccountingController {
  constructor(private readonly accounting: AccountingService) {}

  @Get('summary')
  summary(@Query() q: RangeQueryDto) {
    return this.accounting.summary(q);
  }

  @Get('daily')
  daily(@Query() q: RangeQueryDto) {
    return this.accounting.daily(q);
  }

  @Get('top-products')
  top(@Query() q: TopProductsQueryDto) {
    return this.accounting.topProducts(q);
  }

  @Get('expenses')
  expenses(@Query() q: ExpensesQueryDto) {
    return this.accounting.expenses(q);
  }

  @Post('expenses')
  create(@Body() dto: CreateExpenseDto, @CurrentUser('userId') userId: string) {
    return this.accounting.createExpense(dto, userId);
  }

  @Patch('expenses/:id')
  update(@Param('id') id: string, @Body() dto: UpdateExpenseDto) {
    return this.accounting.updateExpense(id, dto);
  }

  @Delete('expenses/:id')
  remove(@Param('id') id: string) {
    return this.accounting.removeExpense(id);
  }
}
