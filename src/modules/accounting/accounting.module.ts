import { Module } from '@nestjs/common';
import { AccountingService } from './accounting.service';
import { AccountingController } from './accounting.controller';
import { FinanceAccessGuard } from '../../common/guards/finance-access.guard';

@Module({
  controllers: [AccountingController],
  providers: [AccountingService, FinanceAccessGuard],
})
export class AccountingModule {}
