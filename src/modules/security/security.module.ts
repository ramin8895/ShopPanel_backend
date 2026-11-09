import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SecurityAdminController } from './security-admin.controller';
import { SecurityInternalController } from './security-internal.controller';
import { SecurityService } from './security.service';

@Global()
@Module({
  imports: [AuditModule],
  controllers: [SecurityAdminController, SecurityInternalController],
  providers: [SecurityService],
  exports: [SecurityService],
})
export class SecurityModule {}
