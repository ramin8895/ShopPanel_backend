import { Module } from '@nestjs/common';
import { TorobModule } from '../torob/torob.module';
import { IranMarketApiController } from './iranmarket-api.controller';

/** فید محصولات برای ایران‌مارکت (از کاتالوگ ترب استفاده می‌کند) */
@Module({
  imports: [TorobModule],
  controllers: [IranMarketApiController],
})
export class IranMarketModule {}
