import { Injectable, Logger } from '@nestjs/common';
import * as os from 'os';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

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

@Injectable()
export class SystemStatsService {
  private readonly logger = new Logger(SystemStatsService.name);

  async getStats() {
    const [cpuUsage, disk, pm2] = await Promise.all([
      getCpuUsagePercent(),
      this.getDiskInfo(),
      this.getPm2Processes(),
    ]);

    const total = os.totalmem();
    const free = os.freemem();
    const used = total - free;

    return {
      cpu: {
        usagePercent: cpuUsage,
        cores: os.cpus().length,
        model: os.cpus()[0]?.model ?? 'Unknown',
      },
      memory: {
        totalMB: Math.round(total / 1024 / 1024),
        usedMB: Math.round(used / 1024 / 1024),
        freeMB: Math.round(free / 1024 / 1024),
        usagePercent: Math.round((used / total) * 1000) / 10,
      },
      disk,
      uptimeSeconds: Math.floor(os.uptime()),
      pm2Processes: pm2,
      timestamp: new Date().toISOString(),
    };
  }

  private async getDiskInfo() {
    try {
      // -BG → block size in GB; tail -1 skips header; awk prints size/used/avail/use%
      const { stdout } = await execAsync(
        "df -BG / | tail -1 | awk '{print $2,$3,$4,$5}'",
      );
      const [totalRaw, usedRaw, freeRaw, pctRaw] = stdout.trim().split(/\s+/);
      return {
        totalGB: parseInt(totalRaw),
        usedGB: parseInt(usedRaw),
        freeGB: parseInt(freeRaw),
        usagePercent: parseInt(pctRaw),
        mountPoint: '/',
      };
    } catch (err) {
      this.logger.warn(`getDiskInfo failed: ${(err as Error).message}`);
      return { totalGB: 0, usedGB: 0, freeGB: 0, usagePercent: 0, mountPoint: '/' };
    }
  }

  private async getPm2Processes() {
    try {
      const { stdout } = await execAsync('pm2 jlist');
      const list: any[] = JSON.parse(stdout);
      return list.map((proc) => ({
        name: proc.name as string,
        pid: proc.pid as number,
        status: (proc.pm2_env?.status ?? 'unknown') as string,
        cpu: (proc.monit?.cpu ?? 0) as number,
        memoryMB: Math.round((proc.monit?.memory ?? 0) / 1024 / 1024),
        uptimeMs:
          proc.pm2_env?.pm_uptime != null
            ? Date.now() - (proc.pm2_env.pm_uptime as number)
            : 0,
      }));
    } catch (err) {
      this.logger.warn(`getPm2Processes failed: ${(err as Error).message}`);
      return [];
    }
  }
}
