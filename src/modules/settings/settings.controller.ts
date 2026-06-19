import {
  Body,
  Controller,
  Get,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { SettingsService } from './settings.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import {
  CurrentUser,
  AuthUser,
} from '../../common/decorators/current-user.decorator';
import { IsOptional, IsString } from 'class-validator';

class UpdateSettingsDto {
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() instagram?: string;
  @IsOptional() @IsString() telegram?: string;
  @IsOptional() @IsString() whatsapp?: string;
  @IsOptional() @IsString() metaTitle?: string;
  @IsOptional() @IsString() metaDescription?: string;
}

class UpdateProfileDto {
  @IsOptional() @IsString() fullName?: string;
  @IsOptional() @IsString() phone?: string;
}

@Controller()
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  // تنظیمات فروشگاه نیاز به tenant دارد
  @UseGuards(TenantOwnershipGuard)
  @Get('settings/store')
  getStore() {
    return this.settingsService.getSettings();
  }

  @UseGuards(TenantOwnershipGuard)
  @Patch('settings/store')
  updateStore(@Body() dto: UpdateSettingsDto) {
    return this.settingsService.updateSettings(dto);
  }

  // پروفایل نیاز به tenant ندارد، فقط کاربر لاگین‌شده
  @Get('settings/profile')
  getProfile(@CurrentUser() user: AuthUser) {
    return this.settingsService.getProfile(user.userId);
  }

  @Patch('settings/profile')
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.settingsService.updateProfile(user.userId, dto);
  }
}
