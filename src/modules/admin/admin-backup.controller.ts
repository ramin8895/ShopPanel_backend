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
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles, CurrentUser } from '../auth/auth.decorators';
import { BackupService } from './backup.service';

@Controller('admin/backup')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class AdminBackupController {
  constructor(private readonly backupService: BackupService) {}

  /** لیست فایل‌های پشتیبان */
  @Get('list')
  list() {
    return this.backupService.listBackups();
  }

  /** اجرای پشتیبان‌گیری جدید */
  @Post('trigger')
  @HttpCode(HttpStatus.OK)
  trigger(@CurrentUser() actor: { id: string }) {
    return this.backupService.triggerBackup(actor.id);
  }

  /** دانلود فایل پشتیبان */
  @Get('download/:filename')
  download(
    @Param('filename') filename: string,
    @Res() res: Response,
  ) {
    return this.backupService.streamDownload(filename, res);
  }
}
