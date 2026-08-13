import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { Public } from '../../common/decorators/auth.decorators';

/**
 * چک سلامت برای مانیتورینگ بیرونی (UptimeRobot و مشابه) و برای گیتِ
 * سلامت در deploy.sh.
 *
 * عمداً سبک است: فقط یک SELECT 1 می‌زند تا هم بالا بودن پروسه و هم
 * در دسترس بودن دیتابیس را تأیید کند. هیچ داده‌ی حساسی برنمی‌گرداند.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check() {
    const startedAt = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      // پیام خطای دیتابیس عمداً بیرون داده نمی‌شود
      throw new ServiceUnavailableException('database unavailable');
    }
    return {
      ok: true,
      uptime: Math.round(process.uptime()),
      dbLatencyMs: Date.now() - startedAt,
      version: process.env.GIT_SHA ?? 'unknown',
      timestamp: new Date().toISOString(),
    };
  }
}
