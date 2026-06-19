import {
  Injectable,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GSC_BASE = 'https://www.googleapis.com/webmasters/v3';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

@Injectable()
export class SearchConsoleService {
  private readonly logger = new Logger(SearchConsoleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cls: ClsService,
  ) {}

  private clientId() {
    return this.config.get<string>('GOOGLE_CLIENT_ID');
  }
  private clientSecret() {
    return this.config.get<string>('GOOGLE_CLIENT_SECRET');
  }
  private redirectUri() {
    return this.config.get<string>('GOOGLE_REDIRECT_URI');
  }

  /**
   * گام ۱: ساخت URL رضایت گوگل.
   * tenantId را در state می‌گذاریم تا در callback بدانیم متعلق به کدام فروشگاه است.
   */
  buildAuthUrl(): { url: string } {
    const tenantId = this.cls.get<string>('tenantId');
    if (!this.clientId() || !this.redirectUri()) {
      throw new BadRequestException(
        'اتصال سرچ کنسول پیکربندی نشده است (GOOGLE_CLIENT_ID / REDIRECT_URI)',
      );
    }
    const params = new URLSearchParams({
      client_id: this.clientId()!,
      redirect_uri: this.redirectUri()!,
      response_type: 'code',
      scope: SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state: tenantId,
    });
    return { url: `${GOOGLE_AUTH_URL}?${params.toString()}` };
  }

  /**
   * گام ۲: callback — تبادل code با token و ذخیره refresh_token.
   * این متد public است (گوگل کاربر را به اینجا برمی‌گرداند) و tenantId را از state می‌گیرد.
   */
  async handleCallback(code: string, tenantId: string) {
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.clientId()!,
        client_secret: this.clientSecret()!,
        redirect_uri: this.redirectUri()!,
        grant_type: 'authorization_code',
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      this.logger.error(`Token exchange failed: ${text}`);
      throw new BadRequestException('تبادل توکن با گوگل ناموفق بود');
    }

    const tokens = await res.json();
    // tokens: { access_token, refresh_token, expires_in, ... }

    await this.prisma.integration.upsert({
      where: {
        tenantId_type: { tenantId, type: 'SEARCH_CONSOLE' },
      },
      create: {
        tenantId,
        type: 'SEARCH_CONSOLE',
        status: 'CONNECTED',
        connectedAt: new Date(),
        config: {
          refreshToken: tokens.refresh_token,
          accessToken: tokens.access_token,
          expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
        },
      },
      update: {
        status: 'CONNECTED',
        connectedAt: new Date(),
        config: {
          refreshToken: tokens.refresh_token,
          accessToken: tokens.access_token,
          expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
        },
      },
    });

    return { connected: true };
  }

  /** توکن دسترسی معتبر می‌گیرد (در صورت انقضا، با refresh_token تازه می‌کند) */
  private async getAccessToken(tenantId: string): Promise<string> {
    const integration = await this.prisma.integration.findUnique({
      where: { tenantId_type: { tenantId, type: 'SEARCH_CONSOLE' } },
    });
    if (!integration || integration.status !== 'CONNECTED') {
      throw new BadRequestException('سرچ کنسول متصل نیست');
    }
    const config = integration.config as any;

    // اگر access_token هنوز معتبر است
    if (config.accessToken && config.expiresAt > Date.now() + 60_000) {
      return config.accessToken;
    }

    // refresh
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.clientId()!,
        client_secret: this.clientSecret()!,
        refresh_token: config.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    if (!res.ok) {
      throw new BadRequestException('تازه‌سازی توکن گوگل ناموفق بود');
    }
    const tokens = await res.json();
    const newConfig = {
      ...config,
      accessToken: tokens.access_token,
      expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    };
    await this.prisma.integration.update({
      where: { tenantId_type: { tenantId, type: 'SEARCH_CONSOLE' } },
      data: { config: newConfig },
    });
    return tokens.access_token;
  }

  /** لیست سایت‌های تأییدشده در سرچ کنسول کاربر */
  async listSites() {
    const tenantId = this.cls.get<string>('tenantId');
    const token = await this.getAccessToken(tenantId);
    const res = await fetch(`${GSC_BASE}/sites`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new BadRequestException('دریافت سایت‌ها ناموفق بود');
    const data = await res.json();
    return data.siteEntry ?? [];
  }

  /** آمار جستجو: top queries در ۲۸ روز اخیر */
  async searchAnalytics(siteUrl: string) {
    const tenantId = this.cls.get<string>('tenantId');
    const token = await this.getAccessToken(tenantId);

    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 28);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);

    const res = await fetch(
      `${GSC_BASE}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          startDate: fmt(start),
          endDate: fmt(end),
          dimensions: ['query'],
          rowLimit: 25,
        }),
      },
    );
    if (!res.ok) throw new BadRequestException('دریافت آمار ناموفق بود');
    const data = await res.json();
    return (data.rows ?? []).map((r: any) => ({
      query: r.keys[0],
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    }));
  }

  async disconnect() {
    const tenantId = this.cls.get<string>('tenantId');
    await this.prisma.integration.updateMany({
      where: { tenantId, type: 'SEARCH_CONSOLE' },
      data: { status: 'DISCONNECTED', config: {} },
    });
    return { disconnected: true };
  }
}
