import { Module } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { PurchasesService } from './purchases.service';
import { InventoryController } from './inventory.controller';
import { PurchasesController } from './purchases.controller';
import { FinanceAccessGuard } from '../../common/guards/finance-access.guard';

@Module({
  controllers: [InventoryController, PurchasesController],
  providers: [InventoryService, PurchasesService, FinanceAccessGuard],
  exports: [FinanceAccessGuard],
})
export class InventoryModule {}
