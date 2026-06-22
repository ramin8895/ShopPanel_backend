import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsNumber,
  IsString,
  Min,
} from 'class-validator';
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

class CreatePlanDto {
  @IsString() @IsNotEmpty() name: string;
  @IsString() @IsNotEmpty() slug: string;
  @IsNumber() @Min(0) priceMonthly: number;
  @IsOptional() @IsNumber() @Min(0) priceYearly?: number;
  @IsOptional() @IsInt() @Min(0) productLimit?: number | null;
  @IsOptional() @IsBoolean() customDomainAllowed?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) features?: string[];
}

class UpdatePlanDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() slug?: string;
  @IsOptional() @IsNumber() @Min(0) priceMonthly?: number;
  @IsOptional() @IsNumber() @Min(0) priceYearly?: number;
  @IsOptional() @IsInt() @Min(0) productLimit?: number | null;
  @IsOptional() @IsBoolean() customDomainAllowed?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) features?: string[];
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

  // ───────────── پلن‌ها ─────────────

  @Get('plans')
  plans() {
    return this.admin.listPlans();
  }

  @Post('plans')
  createPlan(@Body() dto: CreatePlanDto) {
    return this.admin.createPlan(dto);
  }

  @Patch('plans/:id')
  updatePlan(@Param('id') id: string, @Body() dto: UpdatePlanDto) {
    return this.admin.updatePlan(id, dto);
  }

  @Delete('plans/:id')
  deletePlan(@Param('id') id: string) {
    return this.admin.deletePlan(id);
  }

  // ───────────── درآمد پلتفرم ─────────────

  @Get('revenue')
  revenue() {
    return this.admin.revenue();
  }
}
