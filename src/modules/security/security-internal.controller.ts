import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { Public } from '../../common/decorators/auth.decorators';
import { SecurityService } from './security.service';

function checkKey(given: string | undefined) {
  const key = process.env.SECURITY_INTERNAL_KEY;
  if (!key || key.length < 16) throw new ServiceUnavailableException('internal security API is not configured');
  const a = Buffer.from(given ?? '');
  const b = Buffer.from(key);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();
}

interface ReportedEvent {
  ip?: string;
  path?: string;
  host?: string;
  method?: string;
  userAgent?: string;
  source?: string;
  /** تلاش یک IP بلاک‌شده (فقط شمارش) */
  blockedHit?: boolean;
}

/**
 * API داخلی برای استورفرانت/پنل (middleware نکست) و اسکریپت nginx.
 * با هدر x-security-key محافظت می‌شود؛ مقدار در SECURITY_INTERNAL_KEY (حداقل ۱۶ کاراکتر).
 * مسیر قاعده‌ها دوباره در بک‌اند ارزیابی می‌شود؛ گزارش‌دهنده نمی‌تواند رویداد جعلی بسازد.
 */
@Public()
@SkipThrottle()
@Controller('internal/security')
export class SecurityInternalController {
  constructor(private readonly sec: SecurityService) {}

  @Get('blocklist')
  @Header('Cache-Control', 'no-store')
  async blocklist(@Headers('x-security-key') key: string | undefined, @Query('format') format: string | undefined) {
    checkKey(key);
    const list = await this.sec.exportBlocklist();
    if (format === 'geo') {
      // برای nginx: geo $nx_blocked { default 0; include ...; }
      return list.ips.map((ip) => `${ip} 1;`).join('\n') + '\n';
    }
    return list;
  }

  @Post('events')
  @HttpCode(204)
  events(@Headers('x-security-key') key: string | undefined, @Body() body: { events?: ReportedEvent[] }) {
    checkKey(key);
    for (const e of (body?.events ?? []).slice(0, 50)) {
      if (!e?.ip) continue;
      if (e.blockedHit) {
        this.sec.noteBlockedHit(e.ip);
        continue;
      }
      if (!e.path) continue;
      this.sec.inspect({
        ip: e.ip,
        source: e.source === 'panel' || e.source === 'admin' ? e.source : 'storefront',
        path: String(e.path),
        host: e.host,
        method: e.method,
        userAgent: e.userAgent,
      });
    }
  }
}
