import { Module } from '@nestjs/common';
import { LumiereService } from './lumiere.service';
import { LumiereController } from './lumiere.controller';
import { LumiereSyncController } from './lumiere-sync.controller';

@Module({
  controllers: [LumiereController, LumiereSyncController],
  providers: [LumiereService],
  exports: [LumiereService],
})
export class LumiereModule {}
