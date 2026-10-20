import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
  MaxLength,
  Min,
} from 'class-validator';
import { AdminService } from './admin.service';
import { Roles } from '../../common/decorators/auth.decorators';
import {
  CurrentUser,
  AuthUser,
} from '../../common/decorators/current-user.decorator';
import { SystemStatsService } from './system-stats.service';

class SetStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED', 'PENDING'])
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
}

class UpdatePlatformPaymentDto {
  /** ZARINPAL | ZIBAL */
  @IsOptional() @IsString() gateway?: string;
  @IsOptional() @IsString() @MaxLength(100) merchantId?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() testMode?: boolean;
}

class TestPlatformPaymentDto {
  @IsOptional() @IsString() gateway?: string;
  @IsOptional() @IsString() @MaxLength(100) merchantId?: string;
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
constructor(
  private readonly adminService: AdminService,
  private readonly systemStatsService: SystemStatsService,
) {}
  @Get('overview')
  overview() {
    return this.adminService.overview();
  }

  @Get('stores')
  stores(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('subscription') subscription?: string,
    @Query('plan') plan?: string,
  ) {
    return this.adminService.listStores({ search, status, subscription, plan });
  }

  @Get('stores/:id')
  store(@Param('id') id: string) {
    return this.adminService.getStore(id);
  }

  @Patch('stores/:id/status')
  setStatus(
    @Param('id') id: string,
    @Body() dto: SetStatusDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.setStatus(id, dto.status, user);
  }

  /** لینک یک‌بارمصرف ورود به داشبورد این فروشگاه */
  @Post('stores/:id/impersonate')
  impersonate(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.adminService.impersonate(id, user);
  }

  // تمدید اشتراک (POST stores/:id/subscription) به AdminStoresController منتقل شد
  // تا پرداخت دستی و یادداشت را هم بپذیرد.

  // ───────────── درگاه پرداختِ پلتفرم ─────────────

  @Get('payment-settings')
  getPaymentSettings() {
    return this.adminService.getPaymentSetting();
  }

  @Patch('payment-settings')
  updatePaymentSettings(
    @Body() dto: UpdatePlatformPaymentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updatePaymentSetting(dto, user);
  }

  /** تست اتصال درگاه (مرچنت ذخیره‌شده یا مقدار ارسالی) — پولی گرفته نمی‌شود */
  @Post('payment-settings/test')
  @HttpCode(200)
  testPaymentSettings(@Body() dto: TestPlatformPaymentDto) {
    return this.adminService.testPaymentSetting(dto);
  }

  // ───────────── پلن‌ها ─────────────

  @Get('plans')
  plans() {
    return this.adminService.listPlans();
  }

  @Post('plans')
  createPlan(@Body() dto: CreatePlanDto, @CurrentUser() user: AuthUser) {
    return this.adminService.createPlan(dto, user);
  }

  @Patch('plans/:id')
  updatePlan(
    @Param('id') id: string,
    @Body() dto: UpdatePlanDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.adminService.updatePlan(id, dto, user);
  }

  @Delete('plans/:id')
  deletePlan(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.adminService.deletePlan(id, user);
  }

  // ───────────── درآمد پلتفرم ─────────────

  @Get('revenue')
  revenue() {
    return this.adminService.revenue();
  }

  // ───────────── لاگ ممیزی ─────────────

  @Get('audit')
  audit() {
    return this.adminService.auditList();
  }

  // ───────────── لاگ خطاها ─────────────

  @Get('error-logs')
  errorLogs(@Query('status') status?: string) {
    return this.adminService.listErrorLogs({
      status: status ? Number(status) : undefined,
    });
  }

  @Get('error-logs/stats')
  errorStats() {
    return this.adminService.errorStats();
  }

  @Delete('error-logs')
  clearErrorLogs(@CurrentUser() user: AuthUser) {
    return this.adminService.clearErrorLogs(user);
  }
  // ─── System Stats ───────────────────────────────────────────────
@Get('system-stats')
async getSystemStats() {
  return this.systemStatsService.getStats();
}

}
