import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { TrackViewDto } from './dto/track-view.dto';
import { classifyPath, classifySource, detectDevice, isBotUserAgent } from './traffic.util';

const ID_RE = /^[A-Za-z0-9_-]{10,60}$/;
const CACHE_TTL = 2 * 60_000;
const CACHE_MAX = 5000;

type Resolved = { id: string; categoryId: string | null } | null;

/**
 * ثبت بازدید صفحه‌های ویترین. ربات‌ها و مسیرهای فنی ثبت نمی‌شوند؛
 * IP و User-Agent ذخیره نمی‌شود.
 */
@Injectable()
export class TrafficTrackService {
  private readonly slugCache = new Map<string, { at: number; v: Resolved }>();

  constructor(private readonly prisma: PrismaService) {}

  private async resolve(
    tenantId: string,
    type: 'product' | 'category',
    slug: string,
  ): Promise<Resolved> {
    const key = `${tenantId}:${type}:${slug}`;
    const hit = this.slugCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.v;

    const v: Resolved =
      type === 'product'
        ? await this.prisma.product
            .findFirst({
              where: { tenantId, slug, status: 'ACTIVE' },
              select: { id: true, categoryId: true },
            })
            .then((p) => (p ? { id: p.id, categoryId: p.categoryId ?? null } : null))
        : await this.prisma.category
            .findFirst({ where: { tenantId, slug }, select: { id: true } })
            .then((c) => (c ? { id: c.id, categoryId: c.id } : null));

    if (this.slugCache.size >= CACHE_MAX) this.slugCache.clear();
    this.slugCache.set(key, { at: Date.now(), v });
    return v;
  }

  /** true = ثبت شد؛ false = عمداً نادیده گرفته شد (ربات، مسیر فنی، …) */
  async record(
    tenantId: string,
    storeHost: string,
    dto: TrackViewDto,
    userAgent?: string,
  ): Promise<boolean> {
    if (isBotUserAgent(userAgent)) return false;
    const cp = classifyPath(dto.path);
    if (!cp) return false;

    let kind = cp.kind;
    let productId: string | null = null;
    let categoryId: string | null = null;
    if (kind === 'PRODUCT' || kind === 'CATEGORY') {
      const r = await this.resolve(tenantId, kind === 'PRODUCT' ? 'product' : 'category', cp.slug!);
      if (!r) kind = 'OTHER'; // اسلاگ ناموجود (۴۰۴) در آمار کالا/دسته نمی‌آید
      else if (kind === 'PRODUCT') {
        productId = r.id;
        categoryId = r.categoryId;
      } else categoryId = r.id;
    }

    const entry = dto.entry === true;
    const src = entry ? classifySource(dto.referrer, dto.qs, storeHost) : null;

    await this.prisma.storefrontVisit.create({
      data: {
        tenantId,
        path: cp.path.slice(0, 300),
        kind,
        productId,
        categoryId,
        visitorId: dto.visitorId && ID_RE.test(dto.visitorId) ? dto.visitorId : null,
        sessionId: dto.sessionId && ID_RE.test(dto.sessionId) ? dto.sessionId : null,
        isEntry: entry,
        source: src?.source ?? null,
        referrerHost: src?.referrerHost?.slice(0, 120) ?? null,
        device: detectDevice(userAgent),
      },
    });
    return true;
  }
}
