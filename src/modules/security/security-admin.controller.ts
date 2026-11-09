import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { IsIP, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import type { Request } from 'express';
import { Roles } from '../../common/decorators/auth.decorators';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { SecurityService } from './security.service';

class BlockDto {
  @IsIP() ip!: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
  /** خالی = دائمی */
  @IsOptional() @IsInt() @Min(1) @Max(24 * 365) hours?: number;
}

class AllowDto {
  @IsIP() ip!: string;
  @IsOptional() @IsString() @MaxLength(100) label?: string;
}

const MESSAGES: Record<string, string> = {
  INVALID_IP: 'آدرس IP معتبر نیست.',
  PRIVATE_IP: 'IP داخلی/محلی را نمی‌شود بلاک کرد.',
  ALLOWLISTED: 'این IP در لیست سفید است؛ اول از لیست سفید حذفش کنید.',
  SELF_BLOCK: 'IP خودتان را نمی‌توانید بلاک کنید.',
};

@Controller('admin/security')
@Roles('SUPER_ADMIN')
export class SecurityAdminController {
  constructor(private readonly sec: SecurityService) {}

  @Get('overview')
  overview(@Query('hours') hours?: string) {
    const h = Math.min(24 * 14, Math.max(1, Number(hours) || 24));
    return this.sec.overview(h);
  }

  @Get('blocked')
  blocked() {
    return this.sec.listBlocked();
  }

  @Post('blocked')
  async block(@Body() dto: BlockDto, @CurrentUser() u: AuthUser, @Req() req: Request) {
    try {
      return await this.sec.block(dto.ip, { reason: dto.reason, hours: dto.hours }, { userId: u.userId, email: u.email }, req.ip);
    } catch (e: any) {
      throw new BadRequestException(MESSAGES[e?.message] ?? 'خطا');
    }
  }

  @Delete('blocked/:id')
  unblock(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.sec.unblock(id, { userId: u.userId, email: u.email });
  }

  @Get('allowed')
  allowed() {
    return this.sec.listAllowed();
  }

  @Post('allowed')
  async allow(@Body() dto: AllowDto, @CurrentUser() u: AuthUser) {
    try {
      return await this.sec.allow(dto.ip, dto.label, { userId: u.userId, email: u.email });
    } catch (e: any) {
      throw new BadRequestException(MESSAGES[e?.message] ?? 'خطا');
    }
  }

  @Delete('allowed/:id')
  removeAllowed(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.sec.removeAllowed(id, { userId: u.userId, email: u.email });
  }

  /** IP خود ادمین (برای دکمه‌ی «افزودن IP من به لیست سفید») */
  @Get('my-ip')
  myIp(@Req() req: Request) {
    return { ip: req.ip };
  }
}
