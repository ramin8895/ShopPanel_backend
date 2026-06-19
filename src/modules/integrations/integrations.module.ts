import { Module } from '@nestjs/common';
import { IntegrationsController } from './integrations.controller';
import { SearchConsoleService } from './search-console.service';
import { TorobService } from './torob.service';

@Module({
  controllers: [IntegrationsController],
  providers: [SearchConsoleService, TorobService],
})
export class IntegrationsModule {}
