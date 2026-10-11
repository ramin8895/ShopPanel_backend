import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { DomainsService } from './domains.service';
import { AddDomainDto } from './dto/domain.dto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { ClsService } from 'nestjs-cls';

import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
@UseGuards(TenantOwnershipGuard)
@Controller('domains')
export class DomainsController {
  constructor(
    private readonly domainsService: DomainsService,
    private readonly cls: ClsService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  @RequiresFeature('CUSTOM_DOMAIN')

  @Post()
  add(@Body() dto: AddDomainDto) {
    return this.domainsService.addDomain(this.tenantId(), dto);
  }

  @Get()
  list() {
    return this.domainsService.listForTenant(this.tenantId());
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.domainsService.remove(this.tenantId(), id);
  }

  /** کاربر می‌تواند دستی درخواست بررسی DNS بدهد */
  @RequiresFeature('CUSTOM_DOMAIN')
  @Post(':id/verify')
  verify(@Param('id') id: string) {
    return this.domainsService.verifyForTenant(this.tenantId(), id);
  }
}
