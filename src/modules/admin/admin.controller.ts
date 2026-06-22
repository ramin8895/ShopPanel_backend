import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { IsIn, IsInt } from 'class-validator';
import { AdminService } from './admin.service';
import { Roles } from '../../common/decorators/auth.decorators';

class SetStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'PENDING'])
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
}

class GrantSubscriptionDto {
  @IsInt()
  @IsIn([1, 3, 6, 12])
  months: number;
}

@Roles('SUPER_ADMIN')
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  overview() {
    return this.admin.overview();
  }

  @Get('stores')
  stores(
    @Query('search') search?: string,
    @Query('status') status?: string,
  ) {
    return this.admin.listStores({ search, status });
  }

  @Get('stores/:id')
  store(@Param('id') id: string) {
    return this.admin.getStore(id);
  }

  @Patch('stores/:id/status')
  setStatus(@Param('id') id: string, @Body() dto: SetStatusDto) {
    return this.admin.setStatus(id, dto.status);
  }

  @Post('stores/:id/subscription')
  grantSubscription(@Param('id') id: string, @Body() dto: GrantSubscriptionDto) {
    return this.admin.grantSubscription(id, dto.months);
  }
}
