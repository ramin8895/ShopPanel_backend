import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import {
  AdjustStockDto,
  ItemsQueryDto,
  MovementsQueryDto,
  StockCountDto,
  UpdateItemCostDto,
} from './dto/inventory.dto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { FinanceAccessGuard } from '../../common/guards/finance-access.guard';
import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

/** انبارداری (پلن حرفه‌ای). مشاهده/اصلاح موجودی برای همه‌ی اعضا؛ بها و ارزش فقط مالک/مدیر. */
@RequiresFeature('ACCOUNTING_INVENTORY')
@UseGuards(TenantOwnershipGuard)
@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly inventory: InventoryService,
    private readonly finance: FinanceAccessGuard,
  ) {}

  @Get('overview')
  async overview(@CurrentUser() user: any) {
    return this.inventory.overview(await this.finance.allowed(user));
  }

  @Get('items')
  async items(@Query() q: ItemsQueryDto, @CurrentUser() user: any) {
    return this.inventory.items(q, await this.finance.allowed(user));
  }

  @Get('movements')
  movements(@Query() q: MovementsQueryDto) {
    return this.inventory.movements(q);
  }

  @Post('adjust')
  adjust(@Body() dto: AdjustStockDto, @CurrentUser('userId') userId: string) {
    return this.inventory.adjust(dto, userId);
  }

  @Post('count')
  count(@Body() dto: StockCountDto, @CurrentUser('userId') userId: string) {
    return this.inventory.count(dto, userId);
  }

  @UseGuards(FinanceAccessGuard)
  @Patch('products/:id')
  updateProduct(@Param('id') id: string, @Body() dto: UpdateItemCostDto) {
    return this.inventory.updateProduct(id, dto);
  }

  @UseGuards(FinanceAccessGuard)
  @Patch('variants/:id/cost')
  updateVariantCost(@Param('id') id: string, @Body() dto: UpdateItemCostDto) {
    return this.inventory.updateVariantCost(id, dto.costPrice);
  }
}
