import {
  Controller,
  Get,
  Post,
  Param,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/auth.decorators';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { BackupService } from './backup.service';

@Controller('admin/backup')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class AdminBackupController {
  constructor(private readonly backupService: BackupService) {}

  /** لیست فایل‌های بکاپ دیتابیس */
  @Get('list')
  list() {
    return this.backupService.listBackups();
  }

  /** وضعیت: در حال اجرا؟ آخرین اجرا؟ هشدارها (قدیمی‌بودن، بدون رمز، بدون کپی بیرونی) */
  @Get('status')
  status() {
    return this.backupService.getStatus();
  }

  /** شروع بکاپ جدید در پس‌زمینه — فوراً ۲۰۲ برمی‌گرداند */
  @Post('trigger')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 3, ttl: 10 * 60_000 } })
  trigger(@CurrentUser() actor: AuthUser) {
    return this.backupService.startBackup({ userId: actor.userId, email: actor.email });
  }

  /** دانلود فایل بکاپ */
  @Get('download/:filename')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  download(
    @Param('filename') filename: string,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ) {
    return this.backupService.streamDownload(filename, res, {
      userId: actor.userId,
      email: actor.email,
    });
  }
}
