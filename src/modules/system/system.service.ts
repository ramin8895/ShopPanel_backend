import { Injectable, Logger } from '@nestjs/common';
import { execSync } from 'child_process';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';

const BACKUP_DIR = process.env.BACKUP_DIR || '/var/backups/nexcart';

@Injectable()
export class SystemService {
  private readonly logger = new Logger(SystemService.name);

  getStats() {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();

    let disk = { total: 0, used: 0, free: 0 };
    try {
      const parts = execSync("df -B1 --output=size,used,avail / | tail -1", {
        timeout: 5000,
      })
        .toString()
        .trim()
        .split(/\s+/);
      disk = {
        total: parseInt(parts[0], 10),
        used: parseInt(parts[1], 10),
        free: parseInt(parts[2], 10),
      };
    } catch (e) {
  this.logger.warn(`df failed: ${(e as Error).message}`);
    }

    return {
      memory: { total: totalMem, used: totalMem - freeMem, free: freeMem },
      disk,
      loadAvg: os.loadavg(),
      uptime: os.uptime(),
      cpus: os.cpus().length,
    };
  }

  getPm2Processes() {
    try {
      const raw = execSync('pm2 jlist', { timeout: 10_000 }).toString();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (JSON.parse(raw) as any[]).map((p) => ({
        name: p.name,
        pid: p.pid,
        status: p.pm2_env?.status,
        cpu: p.monit?.cpu,
        memory: p.monit?.memory,
        restarts: p.pm2_env?.restart_time,
        uptime: p.pm2_env?.pm_uptime,
      }));
    } catch (e) {
  this.logger.warn(`pm2 jlist failed: ${(e as Error).message}`);
      return [];
    }
  }

  listBackups() {
    try {
      if (!fs.existsSync(BACKUP_DIR)) return [];
      return fs
        .readdirSync(BACKUP_DIR)
        .filter((f) => /\.(tar\.gz|sql\.gz|sql)$/.test(f))
        .map((filename) => {
          const stat = fs.statSync(path.join(BACKUP_DIR, filename));
          return { filename, size: stat.size, createdAt: stat.mtime };
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    } catch (e) {
  this.logger.warn(`listBackups failed: ${(e as Error).message}`);
      return [];
    }
  }

  resolveBackupPath(filename: string): string {
    // جلوگیری از path traversal
    const safe = path.basename(filename);
    const full = path.join(BACKUP_DIR, safe);
    if (!fs.existsSync(full)) throw new Error('فایل بکاپ یافت نشد');
    return full;
  }

  triggerBackup(): void {
    const script = path.resolve(process.cwd(), 'deploy/scripts/backup.sh');
    if (!fs.existsSync(script)) throw new Error('backup.sh یافت نشد');
    execSync(`bash "${script}"`, { timeout: 300_000 });
  }
}
