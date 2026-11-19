import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { AdminSmsService, Audience } from './admin-sms.service';
import { Roles } from '../../common/decorators/auth.decorators';
import {
  CurrentUser,
  AuthUser,
} from '../../common/decorators/current-user.decorator';

const AUDIENCES = [
  'ALL',
  'ACTIVE',
  'SUSPENDED',
  'PENDING',
  'SUBSCRIBED',
  'EXPIRED',
  'SEGMENT',
  'SELECTED',
  'MANUAL',
] as const;

class SendSmsDto {
  @IsString()
  @MinLength(1, { message: 'متن پیام خالی است' })
  @MaxLength(1000, { message: 'متن پیام بیش از حد بلند است' })
  text: string;

  @IsIn(AUDIENCES as unknown as string[])
  audience: Audience;

  /** فقط وقتی audience = SELECTED */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  tenantIds?: string[];

  /** فقط وقتی audience = MANUAL */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  phones?: string[];

  /** فقط وقتی audience = SEGMENT — کلید سگمنت‌های CRM */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  segments?: string[];

  /** فقط وقتی audience = SEGMENT — slug پلن‌ها */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  plans?: string[];

  /** فقط وقتی audience = SEGMENT — good | mid | bad */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  health?: string[];
}

/** پیش‌نمایش با متن خالی هم معنا دارد: «چند نفر مخاطبند» قبل از نوشتن متن */
class PreviewSmsDto {
  @IsString()
  @MaxLength(1000)
  text: string;

  @IsIn(AUDIENCES as unknown as string[])
  audience: Audience;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  tenantIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @IsString({ each: true })
  phones?: string[];

  /** فقط وقتی audience = SEGMENT — کلید سگمنت‌های CRM */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  segments?: string[];

  /** فقط وقتی audience = SEGMENT — slug پلن‌ها */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  plans?: string[];

  /** فقط وقتی audience = SEGMENT — good | mid | bad */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  health?: string[];
}

/**
 * پیامک ادمین به فروشنده‌ها — تکی یا گروهی.
 * فقط سوپرادمین. هر ارسال در AuditLog و SmsBroadcast ثبت می‌شود.
 */
@Roles('SUPER_ADMIN')
@Controller('admin/sms')
export class AdminSmsController {
  constructor(private readonly sms: AdminSmsService) {}

  /** سرویس‌دهنده‌ی فعال، سقف روزانه و مصرف امروز */
  @Get('status')
  status() {
    return this.sms.status();
  }

  /** دسته‌بندی‌های CRM با تعداد فروشگاه و شماره‌ی قابل‌پیامک — برای انتخاب مخاطب */
  @Get('segments')
  segments() {
    return this.sms.segmentOverview();
  }

  /** فهرست فروشنده‌ها برای انتخاب دستی + شماره‌های ناقص */
  @Get('sellers')
  sellers(
    @Query('audience') audience?: Audience,
    @Query('search') search?: string,
  ) {
    return this.sms.listSellers({ audience, search });
  }

  /** چند نفر، چند بخش، نمونه‌ی متنِ رندرشده — قبل از ارسال */
  @Post('preview')
  preview(@Body() dto: PreviewSmsDto) {
    return this.sms.preview(dto);
  }

  @Post('send')
  send(@Body() dto: SendSmsDto, @CurrentUser() user: AuthUser) {
    return this.sms.send(dto, user);
  }

  @Get('broadcasts')
  broadcasts(@Query('limit') limit?: string) {
    return this.sms.listBroadcasts(limit ? Number(limit) : 50);
  }

  @Get('broadcasts/:id')
  broadcast(@Param('id') id: string) {
    return this.sms.getBroadcast(id);
  }

  @Post('broadcasts/:id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.sms.cancel(id, user);
  }
}
