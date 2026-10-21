import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { createReadStream, existsSync, promises as fsp } from 'fs';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service';

/** فایل‌های دیتابیس که backup.sh می‌سازد: nexcart-2026-10-20-030000-cron.dump[.gpg] */
const BACKUP_FILE_RE = /^nexcart-[A-Za-z0-9._-]+\.(dump|dump\.gpg|sql\.gz|tar\.gz)$/;
const TIMEOUT_MS = 30 * 60 * 1000; // ۳۰ دقیقه؛ برای دیتابیس‌های بزرگ کافی است

export interface BackupFile {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  encrypted: boolean;
  tag: string | null;
}

export interface BackupJob {
  id: string;
  state: 'running' | 'succeeded' | 'failed';
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

/** محتوای last-run.json که backup.sh در پایان هر اجرا (cron یا دستی) می‌نویسد */
export interface LastRun {
  result: 'ok' | 'failed';
  tag: string;
  startedAt: string;
  finishedAt: string;
  file: string | null;
  sizeBytes: number | null;
  encrypted: boolean;
  offsite: 'pushed' | 'failed' | 'not_configured';
  error: string | null;
}

export interface BackupWarning {
  level: 'error' | 'warning';
  message: string;
}

@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);
  /** ریشه‌ی مقصد بکاپ. نام env باید با backup.sh یکی باشد (BACKUP_DEST)؛ BACKUP_DIR برای سازگاری قدیمی. */
  private readonly rootDir: string;
  /** دامپ‌های دیتابیس داخل زیرپوشه‌ی db هستند */
  private readonly dbDir: string;
  private readonly backupScript: string;
  private readonly staleHours: number;
  private job: BackupJob | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {
    this.rootDir =
      this.config.get<string>('BACKUP_DEST') ??
      this.config.get<string>('BACKUP_DIR') ??
      '/var/backups/nexcart';
    this.dbDir = path.join(this.rootDir, 'db');
    this.backupScript = this.config.get<string>(
      'BACKUP_SCRIPT',
      path.resolve(process.cwd(), 'deploy/scripts/backup.sh'),
    );
    this.staleHours = Number(this.config.get('BACKUP_STALE_HOURS', 26)) || 26;
  }

  getBackupRoot(): string {
    return this.rootDir;
  }

  // ───────────────────────────── اجرا ─────────────────────────────

  /**
   * بکاپ را در پس‌زمینه شروع می‌کند و فوراً برمی‌گردد.
   * (قبلاً درخواست تا پایان بکاپ باز می‌ماند و nginx بعد از ۶۰ ثانیه ۵۰۴ می‌داد.)
   * وضعیت با GET /admin/backup/status پیگیری می‌شود.
   */
  startBackup(actor: { userId?: string; email?: string }): BackupJob {
    if (this.job?.state === 'running') {
      throw new ConflictException('یک پشتیبان‌گیری هم‌اکنون در حال اجراست');
    }
    if (!existsSync(this.backupScript)) {
      this.logger.error(`backup script not found: ${this.backupScript}`);
      throw new InternalServerErrorException('اسکریپت پشتیبان‌گیری پیدا نشد');
    }

    const job: BackupJob = {
      id: randomUUID(),
      state: 'running',
      startedAt: new Date().toISOString(),
    };
    this.job = job;

    void this.audit.log({
      actorId: actor.userId,
      actorEmail: actor.email,
      role: 'SUPER_ADMIN',
      action: 'backup.trigger',
      targetType: 'system',
      meta: { jobId: job.id },
    });

    let tail = '';
    const collect = (b: Buffer) => {
      tail = (tail + b.toString()).slice(-6000);
    };

    const child = spawn('bash', [this.backupScript, 'manual'], {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);

    const timer = setTimeout(() => child.kill('SIGTERM'), TIMEOUT_MS);

    const finish = (ok: boolean, error?: string) => {
      clearTimeout(timer);
      if (job.state !== 'running') return; // error + close هر دو ممکن است صدا شوند
      job.state = ok ? 'succeeded' : 'failed';
      job.finishedAt = new Date().toISOString();
      if (error) job.error = error;
      void this.audit.log({
        actorId: actor.userId,
        actorEmail: actor.email,
        role: 'SUPER_ADMIN',
        action: 'backup.finish',
        targetType: 'system',
        meta: { jobId: job.id, ok, error: error ?? null },
      });
    };

    child.on('error', (err) => {
      this.logger.error(`backup spawn failed: ${err.message}`);
      finish(false, 'اجرای اسکریپت پشتیبان‌گیری ممکن نشد');
    });

    child.on('close', (code, signal) => {
      if (code === 0) {
        this.logger.log(`backup job ${job.id} finished`);
        return finish(true);
      }
      // جزئیات کامل فقط در لاگ سرور؛ به ادمین فقط آخرین پیام «❌» اسکریپت می‌رسد
      this.logger.error(
        `backup job ${job.id} failed (code=${code}, signal=${signal}):\n${tail}`,
      );
      if (signal === 'SIGTERM') return finish(false, 'پشتیبان‌گیری از سقف زمانی گذشت و متوقف شد');
      if (code === 75) return finish(false, 'پشتیبان‌گیری دیگری (مثلاً cron) در حال اجراست؛ کمی بعد دوباره امتحان کن');
      const line = tail
        .split('\n')
        .reverse()
        .find((l) => l.includes('❌'));
      finish(false, line ? line.replace(/^\[[^\]]*\]\s*/, '').trim() : `پشتیبان‌گیری ناموفق بود (کد ${code})`);
    });

    return job;
  }

  // ───────────────────────────── وضعیت ─────────────────────────────

  async getStatus() {
    const [files, lastRun] = await Promise.all([
      this.listBackups(),
      this.readLastRun(),
    ]);
    const latest = files[0] ?? null;
    const ageHours = latest
      ? Math.round(((Date.now() - new Date(latest.createdAt).getTime()) / 3_600_000) * 10) / 10
      : null;

    const warnings: BackupWarning[] = [];
    if (!latest) {
      warnings.push({ level: 'error', message: 'هیچ فایل بکاپی پیدا نشد. اولین بکاپ را بگیر و cron را بررسی کن.' });
    } else if (ageHours !== null && ageHours > this.staleHours) {
      warnings.push({
        level: 'error',
        message: `آخرین بکاپ ${Math.round(ageHours)} ساعت پیش است؛ cron احتمالاً کار نمی‌کند.`,
      });
    }
    if (lastRun?.result === 'failed') {
      warnings.push({
        level: 'error',
        message: `آخرین اجرای بکاپ ناموفق بود${lastRun.error ? `: ${lastRun.error}` : '.'}`,
      });
    }
    if (lastRun && lastRun.result === 'ok') {
      if (lastRun.error) {
        // هشدار غیرکشنده‌ی اسکریپت (مثلاً rsync آپلودها)؛ دامپ دیتابیس سالم است
        warnings.push({ level: 'warning', message: lastRun.error });
      }
      if (!lastRun.encrypted) {
        warnings.push({
          level: 'warning',
          message: 'بکاپ رمزگذاری نشده است (فایل رمز ساخته نشده)؛ دامپ شامل اطلاعات مشتریان است.',
        });
      }
      if (lastRun.offsite === 'not_configured') {
        warnings.push({
          level: 'warning',
          message: 'کپی خارج از سرور (RCLONE_REMOTE) تنظیم نشده؛ با از دست رفتن سرور بکاپ‌ها هم از بین می‌روند.',
        });
      } else if (lastRun.offsite === 'failed') {
        warnings.push({
          level: 'error',
          message: 'ارسال بکاپ به خارج از سرور در آخرین اجرا ناموفق بود.',
        });
      }
    }

    return {
      running: this.job?.state === 'running',
      job: this.job,
      lastRun,
      latest,
      ageHours,
      stale: ageHours !== null && ageHours > this.staleHours,
      warnings,
    };
  }

  private async readLastRun(): Promise<LastRun | null> {
    try {
      const raw = await fsp.readFile(path.join(this.rootDir, 'last-run.json'), 'utf8');
      return JSON.parse(raw) as LastRun;
    } catch {
      return null;
    }
  }

  // ───────────────────────────── لیست ─────────────────────────────

  async listBackups(): Promise<BackupFile[]> {
    let names: string[];
    try {
      names = await fsp.readdir(this.dbDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.error(`Failed to list ${this.dbDir}: ${(err as Error).message}`);
      }
      return [];
    }

    const files: BackupFile[] = [];
    for (const filename of names.filter((n) => BACKUP_FILE_RE.test(n))) {
      try {
        const stat = await fsp.stat(path.join(this.dbDir, filename));
        if (!stat.isFile()) continue;
        files.push({
          filename,
          sizeBytes: stat.size,
          // mtime؛ birthtime روی بعضی فایل‌سیستم‌ها صفر/نامعتبر است
          createdAt: stat.mtime.toISOString(),
          encrypted: filename.endsWith('.gpg'),
          tag: filename.match(/^nexcart-\d{4}-\d{2}-\d{2}-\d{6}-([A-Za-z0-9_-]+)\./)?.[1] ?? null,
        });
      } catch {
        /* فایل بین readdir و stat پاک شده (retention) */
      }
    }
    return files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // ───────────────────────────── دانلود ─────────────────────────────

  async streamDownload(
    filename: string,
    res: Response,
    actor: { userId?: string; email?: string },
  ): Promise<void> {
    // فقط الگوی دقیق فایل‌های بکاپ (نه پوشه، نه last-run.json، نه هر چیز دیگر)
    if (!BACKUP_FILE_RE.test(filename)) {
      throw new NotFoundException('نام فایل نامعتبر است');
    }
    const filePath = path.resolve(this.dbDir, filename);
    if (path.dirname(filePath) !== path.resolve(this.dbDir)) {
      throw new NotFoundException('نام فایل نامعتبر است');
    }

    let size: number;
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) throw new Error('not a file');
      size = stat.size;
    } catch {
      throw new NotFoundException('فایل پشتیبان پیدا نشد');
    }

    void this.audit.log({
      actorId: actor.userId,
      actorEmail: actor.email,
      role: 'SUPER_ADMIN',
      action: 'backup.download',
      targetType: 'system',
      meta: { filename },
    });

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', String(size));
    res.setHeader('Cache-Control', 'no-store');

    try {
      // pipeline در قطع اتصال کلاینت هم استریم را می‌بندد (قبلاً Promise هرگز resolve نمی‌شد)
      await pipeline(createReadStream(filePath), res);
    } catch (err) {
      // بعد از ارسال هدرها نمی‌شود JSON خطا فرستاد؛ فقط لاگ می‌کنیم
      this.logger.warn(`download of ${filename} aborted: ${(err as Error).message}`);
      if (!res.destroyed) res.destroy();
    }
  }
}
