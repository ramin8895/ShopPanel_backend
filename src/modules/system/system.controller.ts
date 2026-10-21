// src/modules/system/system.controller.ts
import {
  Controller,
  Get,
  Post,
  Param,
  Res,
  UseGuards,
  HttpCode,
  NotFoundException,
} from '@nestjs/common';
import { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { SystemService } from './system.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/auth.decorators';

@Controller('admin/system')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class SystemController {
  constructor(private readonly system: SystemService) {}

  @Get('stats')
  stats() { return this.system.getStats(); }

  @Get('pm2')
  pm2() { return this.system.getPm2Processes(); }

  @Get('backups')
  backups() { return this.system.listBackups(); }

  @Get('backups/:filename/download')
  download(@Param('filename') filename: string, @Res() res: Response) {
    try {
      const filePath = this.system.resolveBackupPath(filename);
      const safeName = path.basename(filePath);
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', fs.statSync(filePath).size);
      fs.createReadStream(filePath).pipe(res);
    } catch {
      throw new NotFoundException('فایل بکاپ یافت نشد');
    }
  }

  @Post('backups/trigger')
  @HttpCode(200)
  trigger() {
    this.system.triggerBackup();
    return { message: 'بکاپ با موفقیت ایجاد شد' };
  }
}
