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
import { Roles } from '../../common/decorators/auth.decorators';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { AdminStoresService } from './admin-stores.service';
import {
  BulkStatusDto,
  BulkTrialDto,
  CreateNoteDto,
  CreateStoreDto,
  CreateUserDto,
  GrantSubscriptionDto,
  PaymentInputDto,
  ResetPasswordDto,
  ShippingInputDto,
  StoreSettingsInputDto,
  UpdateShippingInputDto,
  UpdateStoreDto,
  UpdateSubscriptionDto,
  UpdateUserDto,
} from './dto/admin-store.dto';

/**
 * ساخت و مدیریت کامل فروشگاه‌ها و فروشنده‌ها از پنل سوپرادمین.
 * (فهرست/وضعیت/جانشینی همچنان در AdminController است.)
 */
@Roles('SUPER_ADMIN')
@Controller('admin')
export class AdminStoresController {
  constructor(private readonly svc: AdminStoresService) {}

  // ───────────── داشبورد ─────────────

  /** موارد نیازمند اقدام: در انتظار تأیید، اشتراک‌های رو به اتمام، تیکت‌ها */
  @Get('attention')
  attention() {
    return this.svc.attention();
  }

  // ───────────── ساخت فروشگاه ─────────────

  @Get('subdomain-check')
  checkSubdomain(@Query('subdomain') subdomain: string) {
    return this.svc.checkSubdomain(subdomain);
  }

  @Post('stores')
  create(@Body() dto: CreateStoreDto, @CurrentUser() user: AuthUser) {
    return this.svc.createStore(dto, user);
  }

  // ───────────── پیکربندی یک فروشگاه ─────────────

  @Get('stores/:id/config')
  config(@Param('id') id: string) {
    return this.svc.getConfig(id);
  }

  @Patch('stores/:id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateStoreDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.updateStore(id, dto, user);
  }

  @Patch('stores/:id/settings')
  updateSettings(
    @Param('id') id: string,
    @Body() dto: StoreSettingsInputDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.updateSettings(id, dto, user);
  }

  @Patch('stores/:id/payment')
  updatePayment(
    @Param('id') id: string,
    @Body() dto: PaymentInputDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.updatePayment(id, dto, user);
  }

  @Post('stores/:id/shipping')
  addShipping(
    @Param('id') id: string,
    @Body() dto: ShippingInputDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.addShipping(id, dto, user);
  }

  @Patch('stores/:id/shipping/:methodId')
  updateShipping(
    @Param('id') id: string,
    @Param('methodId') methodId: string,
    @Body() dto: UpdateShippingInputDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.updateShipping(id, methodId, dto, user);
  }

  @Delete('stores/:id/shipping/:methodId')
  removeShipping(
    @Param('id') id: string,
    @Param('methodId') methodId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.removeShipping(id, methodId, user);
  }

  // ───────────── اقدام گروهی ─────────────

  /** دوره‌ی آزمایشی ۱۴ روزه برای فروشگاه‌های انتخاب‌شده (اشتراک پولی فعال رد می‌شود) */
  @Post('stores/bulk/trial')
  bulkTrial(@Body() dto: BulkTrialDto, @CurrentUser() user: AuthUser) {
    return this.svc.bulkTrial(dto, user);
  }

  /** فعال/معلق کردن گروهی */
  @Post('stores/bulk/status')
  bulkStatus(@Body() dto: BulkStatusDto, @CurrentUser() user: AuthUser) {
    return this.svc.bulkStatus(dto, user);
  }

  // ───────────── اشتراک ─────────────

  /** تمدید n ماهه (+ ثبت اختیاری پرداخت دستی در درآمد) */
  @Post('stores/:id/subscription')
  grant(
    @Param('id') id: string,
    @Body() dto: GrantSubscriptionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.grantSubscription(id, dto, user);
  }

  /** تنظیم دقیق تاریخ انقضا یا وضعیت */
  @Patch('stores/:id/subscription')
  setSubscription(
    @Param('id') id: string,
    @Body() dto: UpdateSubscriptionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.updateSubscription(id, dto, user);
  }

  // ───────────── یادداشت و تاریخچه ─────────────

  @Get('stores/:id/timeline')
  timeline(@Param('id') id: string) {
    return this.svc.timeline(id);
  }

  @Post('stores/:id/notes')
  addNote(
    @Param('id') id: string,
    @Body() dto: CreateNoteDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.addNote(id, dto.text, user);
  }

  // ───────────── کاربران ─────────────

  @Get('users')
  users(
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('role') role?: string,
  ) {
    return this.svc.listUsers({
      search,
      role,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('users')
  createUser(@Body() dto: CreateUserDto, @CurrentUser() user: AuthUser) {
    return this.svc.createUser(dto, user);
  }

  @Patch('users/:id')
  updateUser(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.updateUser(id, dto, user);
  }

  @Post('users/:id/reset-password')
  resetPassword(
    @Param('id') id: string,
    @Body() dto: ResetPasswordDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.svc.resetPassword(id, dto, user);
  }
}
