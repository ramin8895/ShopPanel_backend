import { BadRequestException, Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveTenantByHost } from '../../common/utils/resolve-tenant';
import { TrackViewDto } from './dto/track-view.dto';
import { TrafficTrackService } from './traffic-track.service';
import { PageStatsService } from './page-stats.service';
import { PresenceDto } from './dto/presence.dto';

/**
 * ثبت بازدید از مرورگر مشتری. فروشگاه مثل بقیه‌ی storefront از x-store-host می‌آید.
 * سقف نرخ بالاست چون کاربران اپراتورهای موبایل IP مشترک (CGNAT) دارند.
 */
@Public()
@Controller('storefront')
export class TrafficStorefrontController {
  private readonly tenants = new Map<string, { at: number; id: string }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly track: TrafficTrackService,
    private readonly stats: PageStatsService,
  ) {}

  private async tenant(host: string): Promise<string> {
    const hit = this.tenants.get(host);
    if (hit && Date.now() - hit.at < 60_000) return hit.id;
    const id = await resolveTenantByHost(this.prisma, this.config, host);
    if (this.tenants.size > 2000) this.tenants.clear();
    this.tenants.set(host, { at: Date.now(), id });
    return id;
  }

  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @Post('track')
  @HttpCode(204)
  async view(
    @Headers('x-store-host') host: string,
    @Headers('user-agent') ua: string | undefined,
    @Body() dto: TrackViewDto,
  ) {
    if (!host) throw new BadRequestException('store host missing');
    await this.track.record(await this.tenant(host), host, dto, ua);
  }

  /**
   * ضربان حضور + آمار نمایشی صفحه. فقط مقادیری که فروشنده در تنظیمات روشن کرده برمی‌گردد
   * ({} = هر دو خاموش). مرورگر هر ~۲۵ ثانیه تا وقتی تب دیده می‌شود صدا می‌زند.
   */
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @Post('presence')
  @HttpCode(200)
  async presence(
    @Headers('x-store-host') host: string,
    @Headers('user-agent') ua: string | undefined,
    @Body() dto: PresenceDto,
  ) {
    if (!host) throw new BadRequestException('store host missing');
    return this.stats.presenceAndStats(await this.tenant(host), dto.path, dto.visitorId, ua);
  }
}
