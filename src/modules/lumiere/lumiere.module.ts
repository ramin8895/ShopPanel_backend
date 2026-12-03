import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SmsModule } from '../sms/sms.module';
import { LumiereService } from './lumiere.service';
import { LumiereController } from './lumiere.controller';
import { LumiereSyncController } from './lumiere-sync.controller';
import { LumiereAdminController } from './lumiere-admin.controller';
import { LumiereCampaignScheduler } from './lumiere-campaign.scheduler';

@Module({
  imports: [AuditModule, SmsModule],
  controllers: [LumiereController, LumiereSyncController, LumiereAdminController],
  providers: [LumiereService, LumiereCampaignScheduler],
  exports: [LumiereService],
})
export class LumiereModule {}
