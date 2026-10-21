import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as os from 'os';
import { promises as fsp } from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { PrismaService } from '../../prisma/prisma.service';

const execFileAsync = promisify(execFile);

const CACHE_MS = 5_000;

function sampleCpuTimes(): { idle: number; total: number }[] {
  return os.cpus().map((cpu) => {
    const total = Object.values(cpu.times).reduce((a, b) => a + b, 0);
    return { idle: cpu.times.idle, total };
  });
}

async function getCpuUsagePercent(): Promise<number> {
  const s1 = sampleCpuTimes();
  await new Promise((r) => setTimeout(r, 200));
  const s2 = sampleCpuTimes();

  let totalDelta = 0;
  let idleDelta = 0;
  for (let i = 0; i < s1.length; i++) {
    totalDelta += s2[i].total - s1[i].total;
    idleDelta += s2[i].idle - s1[i].idle;
  }
  const pct = totalDelta > 0 ? ((totalDelta - idleDelta) / totalDelta) * 100 : 0;
  return Math.round(pct * 10) / 10;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface DiskInfo {
  totalGb: number;
  usedGb: number;
  freeGb: number;
  usagePercent: number;
  mountPoint: string;
}

/**
 * شکل پاسخ دقیقاً همان چیزی است که صفحه‌ی /system در پنل ادمین می‌خواند.
 * اگر این‌جا نام فیلدی عوض شد، interface بالای page.tsx را هم عوض کن.
 */
@Injectable()
export class SystemStatsService {
  private readonly logger = new Logger(SystemStatsService.name);
  private cache: { at: number; value: Promise<unknown> } | null = null;
  private readonly backupRoot: string;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.backupRoot =
      this.config.get<string>('BACKUP_DEST') ??
      this.config.get<string>('BACKUP_DIR') ??
      '/var/backups/nexcart';
  }

  /** چند ادمین هم‌زمان / رفرش پشت‌سرهم، فقط یک بار pm2 jlist و df اجرا کنند */
  getStats() {
    const now = Date.now();
    if (!this.cache || now - this.cache.at > CACHE_MS) {
      this.cache = { at: now, value: this.collect() };
      this.cache.value.catch(() => {
        this.cache = null;
      });
    }
    return this.cache.value as ReturnType<SystemStatsService['collect']>;
  }

  private async collect() {
    const [cpuUsage, mem, disk, backupDisk, pm2, db] = await Promise.all([
      getCpuUsagePercent(),
      this.getMemory(),
      this.getDisk('/'),
      this.getDisk(this.backupRoot),
      this.getPm2Processes(),
      this.getDbHealth(),
    ]);

    return {
      cpu: {
        usagePercent: cpuUsage,
        cores: os.cpus().length,
        model: os.cpus()[0]?.model ?? 'Unknown',
        loadAvg: os.loadavg().map(round1),
      },
      ram: mem,
      disk,
      // اگر پارتیشن بکاپ همان / باشد null می‌شود تا کارت تکراری نشان داده نشود
      backupDisk:
        backupDisk && backupDisk.mountPoint !== disk?.mountPoint ? backupDisk : null,
      uptimeSeconds: Math.floor(os.uptime()),
      processes: pm2.processes,
      pm2Error: pm2.error,
      db,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * os.freemem() در لینوکس کَش دیسک را «مصرف‌شده» حساب می‌کند و RAM همیشه ۹۰٪ دیده می‌شد.
   * MemAvailable معیار درست است.
   */
  private async getMemory() {
    let totalBytes = os.totalmem();
    let availBytes = os.freemem();
    try {
      const meminfo = await fsp.readFile('/proc/meminfo', 'utf8');
      const get = (key: string) => {
        const m = meminfo.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm'));
        return m ? parseInt(m[1], 10) * 1024 : null;
      };
      const t = get('MemTotal');
      const a = get('MemAvailable');
      if (t && a !== null) {
        totalBytes = t;
        availBytes = a;
      }
    } catch {
      /* غیر لینوکس: همان os.freemem */
    }
    const used = totalBytes - availBytes;
    return {
      totalMb: Math.round(totalBytes / 1024 / 1024),
      usedMb: Math.round(used / 1024 / 1024),
      freeMb: Math.round(availBytes / 1024 / 1024),
      usagePercent: round1((used / totalBytes) * 100),
    };
  }

  /** df -kP برای یک مسیر. بدون شل (execFile) و قابل‌حمل. */
  private async getDisk(target: string): Promise<DiskInfo | null> {
    try {
      // پوشه‌ی بکاپ ممکن است هنوز ساخته نشده باشد؛ نزدیک‌ترین پوشه‌ی موجود را بسنج
      let probe = target;
      while (probe !== '/' && !(await fsp.stat(probe).then(() => true, () => false))) {
        probe = path.dirname(probe);
      }
      const { stdout } = await execFileAsync('df', ['-kP', probe], { timeout: 5_000 });
      const line = stdout.trim().split('\n').pop() ?? '';
      // Filesystem 1024-blocks Used Available Capacity Mounted-on
      const parts = line.split(/\s+/);
      const total = parseInt(parts[1], 10) * 1024;
      const used = parseInt(parts[2], 10) * 1024;
      const free = parseInt(parts[3], 10) * 1024;
      if (![total, used, free].every(Number.isFinite) || total <= 0) return null;
      const gb = (b: number) => round1(b / 1024 ** 3);
      return {
        totalGb: gb(total),
        usedGb: gb(used),
        freeGb: gb(free),
        usagePercent: round1((used / (used + free)) * 100),
        mountPoint: parts.slice(5).join(' ') || target,
      };
    } catch (err) {
      this.logger.warn(`df ${target} failed: ${(err as Error).message}`);
      return null;
    }
  }

  private async getPm2Processes(): Promise<{
    processes: {
      name: string;
      pid: number;
      status: string;
      cpu: number;
      memory: number;
      restarts: number;
      uptime: number;
    }[];
    error: string | null;
  }> {
    try {
      const { stdout } = await execFileAsync('pm2', ['jlist'], {
        timeout: 10_000,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, PM2_SILENT: 'true' },
      });
      // اگر daemon تازه بالا آمده باشد pm2 قبل از JSON چند خط متن چاپ می‌کند
      // (خطوط بنر هم با «[PM2]» شروع می‌شوند، پس فقط خطی که آرایه‌ی JSON است: «[{» یا «[]»)
      const jsonLine = stdout.split('\n').find((l) => /^\s*\[\s*(\{|\])/.test(l));
      if (!jsonLine) throw new Error('خروجی JSON از pm2 دریافت نشد');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const list: any[] = JSON.parse(jsonLine);
      return {
        error: null,
        processes: list.map((p) => {
          const status = (p.pm2_env?.status ?? 'unknown') as string;
          return {
            name: String(p.name),
            pid: Number(p.pid) || 0,
            status,
            cpu: Number(p.monit?.cpu) || 0,
            memory: Number(p.monit?.memory) || 0, // بایت
            restarts: Number(p.pm2_env?.restart_time) || 0,
            // مدت زنده‌بودن به میلی‌ثانیه؛ برای پروسه‌ی متوقف معنایی ندارد
            uptime:
              status === 'online' && p.pm2_env?.pm_uptime != null
                ? Math.max(0, Date.now() - Number(p.pm2_env.pm_uptime))
                : 0,
          };
        }),
      };
    } catch (err) {
      this.logger.warn(`pm2 jlist failed: ${(err as Error).message}`);
      return { processes: [], error: 'دسترسی به PM2 ممکن نیست' };
    }
  }

  private async getDbHealth(): Promise<{ ok: boolean; latencyMs: number | null }> {
    const t0 = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { ok: true, latencyMs: Date.now() - t0 };
    } catch {
      return { ok: false, latencyMs: null };
    }
  }
}
