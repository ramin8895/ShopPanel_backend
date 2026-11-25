import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { classifyPath, isBotUserAgent } from './traffic.util';

const ID_RE = /^[A-Za-z0-9_-]{10,60}$/;
/** بازدیدکننده تا این مدت بعد از آخرین ضربان «آنلاین» حساب می‌شود (ضربان‌ها ~۲۵ ثانیه‌ای‌اند) */
const LIVE_WINDOW_MS = 70_000;
const FLAGS_TTL = 30_000;
const VIEWS_TTL = 30_000;
const MAX_CACHE = 5000;
const MAX_PATHS_PER_TENANT = 2000;

export interface PageStats {
  views?: number;
  live?: number;
}

/**
 * آمار نمایشی ویترین: تعداد بازدید صفحه + تعداد بازدیدکننده‌ی آنلاین همان صفحه.
 * - فقط فلگ‌هایی که فروشنده روشن کرده محاسبه و برگردانده می‌شوند؛ هر دو خاموش = هیچ کاری نمی‌کند.
 * - حضور آنلاین در حافظه‌ی همین پروسه است (بدون ذخیره در دیتابیس). اگر بک‌اند چند نمونه‌ای شد،
 *   عدد هر نمونه جدا شمرده می‌شود → برای آن حالت باید به Redis منتقل شود.
 */
@Injectable()
export class PageStatsService {
  private readonly flags = new Map<string, { at: number; views: boolean; live: boolean }>();
  private readonly views = new Map<string, { at: number; n: number }>();
  /** tenantId → path → visitorId → آخرین ضربان */
  private readonly presence = new Map<string, Map<string, Map<string, number>>>();

  constructor(private readonly prisma: PrismaService) {}

  private async getFlags(tenantId: string) {
    const hit = this.flags.get(tenantId);
    if (hit && Date.now() - hit.at < FLAGS_TTL) return hit;
    const s = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { showPageViews: true, showLiveVisitors: true },
    });
    const v = { at: Date.now(), views: !!s?.showPageViews, live: !!s?.showLiveVisitors };
    if (this.flags.size >= MAX_CACHE) this.flags.clear();
    this.flags.set(tenantId, v);
    return v;
  }

  /** بعد از تغییر تنظیمات صدا زده می‌شود تا تغییر فلگ فوراً اعمال شود */
  invalidate(tenantId: string) {
    this.flags.delete(tenantId);
  }

  private beat(tenantId: string, path: string, visitorId: string | null) {
    const now = Date.now();
    let paths = this.presence.get(tenantId);
    if (!paths) this.presence.set(tenantId, (paths = new Map()));
    let vis = paths.get(path);
    if (!vis) {
      if (paths.size >= MAX_PATHS_PER_TENANT) this.sweep(paths, now);
      if (paths.size >= MAX_PATHS_PER_TENANT) return; // سقف حافظه (مسیرهای ساختگی)
      paths.set(path, (vis = new Map()));
    }
    // بدون شناسه (حالت خصوصی): هر ضربان یک بازدیدکننده‌ی ناشناس نیست؛ شمرده نمی‌شود
    if (visitorId) vis.set(visitorId, now);
  }

  private sweep(paths: Map<string, Map<string, number>>, now: number) {
    for (const [p, vis] of paths) {
      for (const [id, at] of vis) if (now - at > LIVE_WINDOW_MS) vis.delete(id);
      if (vis.size === 0) paths.delete(p);
    }
  }

  private liveCount(tenantId: string, path: string): number {
    const vis = this.presence.get(tenantId)?.get(path);
    if (!vis) return 0;
    const now = Date.now();
    let n = 0;
    for (const [id, at] of vis) {
      if (now - at > LIVE_WINDOW_MS) vis.delete(id);
      else n++;
    }
    return n;
  }

  private async viewCount(tenantId: string, path: string, kind: string, slug?: string) {
    const key = `${tenantId}:${path}`;
    const hit = this.views.get(key);
    if (hit && Date.now() - hit.at < VIEWS_TTL) return hit.n;

    let n: number;
    if (kind === 'PRODUCT' && slug) {
      const p = await this.prisma.product.findFirst({
        where: { tenantId, slug },
        select: { id: true },
      });
      n = p
        ? await this.prisma.storefrontVisit.count({ where: { tenantId, kind: 'PRODUCT', productId: p.id } })
        : 0;
    } else {
      n = await this.prisma.storefrontVisit.count({ where: { tenantId, path } });
    }
    if (this.views.size >= MAX_CACHE) this.views.clear();
    this.views.set(key, { at: Date.now(), n });
    return n;
  }

  async presenceAndStats(
    tenantId: string,
    rawPath: string,
    visitorId: string | undefined,
    userAgent: string | undefined,
  ): Promise<PageStats> {
    const flags = await this.getFlags(tenantId);
    if (!flags.views && !flags.live) return {};
    const cp = classifyPath(rawPath);
    if (!cp) return {};

    const out: PageStats = {};
    if (flags.live) {
      // ربات‌ها نه شمرده می‌شوند و نه حضورشان ثبت می‌شود
      if (!isBotUserAgent(userAgent)) {
        this.beat(tenantId, cp.path, visitorId && ID_RE.test(visitorId) ? visitorId : null);
      }
      out.live = this.liveCount(tenantId, cp.path);
    }
    if (flags.views) out.views = await this.viewCount(tenantId, cp.path, cp.kind, cp.slug);
    return out;
  }
}
