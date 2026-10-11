import { Global, Module } from '@nestjs/common';
import { PlanAccessService } from './plan-access.service';
import { PlansController } from './plans.controller';

/** سراسری: هر ماژولی می‌تواند PlanAccessService را تزریق کند */
@Global()
@Module({
  controllers: [PlansController],
  providers: [PlanAccessService],
  exports: [PlanAccessService],
})
export class PlansModule {}
