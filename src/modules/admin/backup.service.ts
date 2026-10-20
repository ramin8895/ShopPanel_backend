import {
  Injectable,
  Logger,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import * as fs from 'fs';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { createReadStream } from 'fs';
import type { Response } from 'express';

const execAsync = promisify(exec);

export interface BackupFile {
  name: string;
  size: number;
  sizeHuman: string;
  createdAt: Date;
}

@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);
  private readonly backupDir: string;
  private readonly backupScript: string;

  constructor(
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {
    this.backupDir = this.config.get<string>(
      'BACKUP_DIR',
      '/var/backups/nexcart',
    );
    this.backupScript = this.config.get<string>(
      'BACKUP_SCRIPT',
      path.resolve(process.cwd(), 'deploy/scripts/backup.sh'),
    );
  }

  async triggerBackup(actorId: string): Promise<{ message: string; filename?: string }> {
    try {
      await execAsync(`bash "${this.backupScript}"`, {
        timeout: 10 * 60 * 1000, // ۱۰ دقیقه
      });

      const files = await this.listBackups();
      const latest = files[0];

      await this.audit.log({
        actorId,
        action: 'backup.trigger',
        targetType: 'system',
        meta: { filename: latest?.name ?? null },
      });

      return { message: 'پشتیبان‌گیری با موفقیت انجام شد', filename: latest?.name };
    } catch (err) {
      this.logger.error('Backup script failed', err);
      throw new InternalServerErrorException('خطا در اجرای پشتیبان‌گیری');
    }
  }

  async listBackups(): Promise<BackupFile[]> {
    try {
      if (!fs.existsSync(this.backupDir)) return [];

      const EXTENSIONS = ['.tar.gz', '.sql.gz', '.dump', '.zip'];
      const entries = fs
        .readdirSync(this.backupDir)
        .filter((f) => EXTENSIONS.some((ext) => f.endsWith(ext)));

      const files: BackupFile[] = entries.map((name) => {
        const filePath = path.join(this.backupDir, name);
        const stat = fs.statSync(filePath);
        return {
          name,
          size: stat.size,
          sizeHuman: this.formatBytes(stat.size),
          createdAt: stat.birthtime ?? stat.ctime,
        };
      });

      return files.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    } catch (err) {
      this.logger.error('Failed to list backup directory', err);
      return [];
    }
  }

  async streamDownload(filename: string, res: Response): Promise<void> {
    // جلوگیری از path traversal
    const safe = path.basename(filename);
    if (safe !== filename) throw new NotFoundException('نام فایل نامعتبر است');

    const filePath = path.join(this.backupDir, safe);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundException('فایل پشتیبان پیدا نشد');
    }

    const stat = fs.statSync(filePath);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
    res.setHeader('Content-Length', String(stat.size));

    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(filePath);
      stream.pipe(res);
      stream.on('end', resolve);
      stream.on('error', reject);
    });
  }

  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'] as const;
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  }
}
