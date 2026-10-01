import { Global, Module } from '@nestjs/common';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { PricingService } from './pricing.service';

/**
 * سراسری است چون PricingService در استورفرانت، ثبت سفارش، ترب و لومیر
 * لازم است و import دستی در همه‌ی آن ماژول‌ها خطای فراموشی می‌سازد.
 */
@Global()
@Module({
  controllers: [CampaignsController],
  providers: [CampaignsService, PricingService],
  exports: [PricingService],
})
export class CampaignsModule {}
