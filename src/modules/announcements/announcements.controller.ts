import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { Roles } from '../../common/decorators/auth.decorators';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { AnnouncementsService } from './announcements.service';
import { AnnouncementSmsDto, CreateAnnouncementDto, UpdateAnnouncementDto } from './announcements.dto';

/**
 * اطلاعیه‌ها برای فروشنده (هر کاربر لاگین‌شده؛ به فروشگاه خاصی وابسته نیست،
 * پس x-tenant-id لازم ندارد). وضعیت خوانده‌شده برای هر کاربر جداست.
 */
@Controller('announcements')
export class SellerAnnouncementsController {
  constructor(private readonly ann: AnnouncementsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.ann.sellerList(user.userId);
  }

  @Get('unread-count')
  unread(@CurrentUser() user: AuthUser) {
    return this.ann.sellerUnreadCount(user.userId);
  }

  @Post('read-all')
  @HttpCode(200)
  readAll(@CurrentUser() user: AuthUser) {
    return this.ann.markAllRead(user.userId);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ann.markRead(user.userId, id);
  }
}

@Roles('SUPER_ADMIN')
@Controller('admin/announcements')
export class AdminAnnouncementsController {
  constructor(private readonly ann: AnnouncementsService) {}

  @Get()
  list() {
    return this.ann.adminList();
  }

  @Post()
  create(@Body() dto: CreateAnnouncementDto, @CurrentUser() user: AuthUser) {
    return this.ann.create(dto, user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateAnnouncementDto, @CurrentUser() user: AuthUser) {
    return this.ann.update(id, dto, user);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ann.remove(id, user);
  }

  /** پیامک اطلاعیه به فروشنده‌ها — فقط وقتی ادمین بخواهد. dryRun = پیش‌نمایش */
  @Post(':id/sms')
  @HttpCode(200)
  sms(@Param('id') id: string, @Body() dto: AnnouncementSmsDto, @CurrentUser() user: AuthUser) {
    return this.ann.sendSms(id, dto, user);
  }
}
