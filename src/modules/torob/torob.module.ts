import { Module } from '@nestjs/common';
import { TorobApiController } from './torob-api.controller';
import { TorobCatalogService } from './torob-catalog.service';

/** اتصال ترب: Torob API v3 (فروشگاه‌ساز همکار) + فید XML قدیمی */
@Module({
  controllers: [TorobApiController],
  providers: [TorobCatalogService],
  exports: [TorobCatalogService],
})
export class TorobModule {}
