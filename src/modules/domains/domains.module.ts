import { Module } from '@nestjs/common';
import { DomainsService } from './domains.service';
import { DomainsController } from './domains.controller';
import { DomainsScheduler } from './domains.scheduler';

@Module({
  controllers: [DomainsController],
  // اگر ScheduleModule را در AppModule فعال کردی، DomainsScheduler را
  // به providers اضافه کن. در غیر این صورت کامنتش کن.
  providers: [DomainsService, DomainsScheduler],
  exports: [DomainsService],
})
export class DomainsModule {}
