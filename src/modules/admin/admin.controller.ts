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
import {
  CurrentUser,
  AuthUser,
} from '../../common/decorators/current-user.decorator';

class SetStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'PENDING'])
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
}

class GrantSubscriptionDto {
  @IsInt()
  @IsIn([1, 3, 6, 12])
  months: number;
}

class UpdatePlatformPaymentDto {
  @IsOptional() @IsString() gateway?: string;
  @IsOptional() @IsString() merchantId?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() testMode?: boolean;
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
  setStatus(
    @Param('id') id: string,
    @Body() dto: SetStatusDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.setStatus(id, dto.status, user);
  }

  /** لینک یک‌بارمصرف ورود به داشبورد این فروشگاه */
  @Post('stores/:id/impersonate')
  impersonate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.impersonate(id, user);
  }

  @Post('stores/:id/subscription')
  grantSubscription(
    @Param('id') id: string,
    @Body() dto: GrantSubscriptionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.grantSubscription(id, dto.months, user);
  }

  // ───────────── درگاه پرداختِ پلتفرم ─────────────

  @Get('payment-settings')
  getPaymentSettings() {
    return this.admin.getPaymentSetting();
  }

  @Patch('payment-settings')
  updatePaymentSettings(
    @Body() dto: UpdatePlatformPaymentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updatePaymentSetting(dto, user);
  }

  // ───────────── پلن‌ها ─────────────

  @Get('plans')
  plans() {
    return this.admin.listPlans();
  }

  @Post('plans')
  createPlan(@Body() dto: CreatePlanDto, @CurrentUser() user: AuthUser) {
    return this.admin.createPlan(dto, user);
  }

  @Patch('plans/:id')
  updatePlan(
    @Param('id') id: string,
    @Body() dto: UpdatePlanDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.admin.updatePlan(id, dto, user);
  }

  @Delete('plans/:id')
  deletePlan(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.admin.deletePlan(id, user);
  }

  // ───────────── درآمد پلتفرم ─────────────

  @Get('revenue')
  revenue() {
    return this.admin.revenue();
  }

  // ───────────── لاگ ممیزی ─────────────

  @Get('audit')
  audit() {
    return this.admin.auditList();
  }

  // ───────────── لاگ خطاها ─────────────

  @Get('error-logs')
  errorLogs(@Query('status') status?: string) {
    return this.admin.listErrorLogs({
      status: status ? Number(status) : undefined,
    });
  }

  @Get('error-logs/stats')
  errorStats() {
    return this.admin.errorStats();
  }

  @Delete('error-logs')
  clearErrorLogs(@CurrentUser() user: AuthUser) {
    return this.admin.clearErrorLogs(user);
  }
}
