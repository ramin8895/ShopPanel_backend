import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ALL_FEATURES,
  LEGACY_PLAN_SLUG,
  PLAN_FEATURES,
  PLAN_SLUGS,
  PLANS,
  PlanFeature,
  PlanLimits,
  PlanSlug,
  isPlanSlug,
  minimumPlanFor,
} from './plans.config';

export interface PlanAccess {
  /** اسلاگ پلن ذخیره‌شده (start/growth/pro/panel یا پلن سفارشی ادمین) */
  slug: string;
  name: string;
  /** پلن قدیمی تک‌پلنی: همه‌ی امکانات تا پایان دوره */
  legacy: boolean;
  features: PlanFeature[];
  limits: PlanLimits;
}

const CACHE_TTL_MS = 60_000;

/**
 * امکانات و سقف‌های پلن هر فروشگاه.
 *
 * - پلن‌های start/growth/pro از plans.config خوانده می‌شوند.
 * - پلن قدیمی panel همه‌ی امکانات را دارد (مشتری‌های قبلی تا پایان دوره‌ی
 *   پرداخت‌شده چیزی از دست نمی‌دهند؛ با خرید بعدی یکی از سه پلن را انتخاب می‌کنند).
 * - پلن سفارشی که ادمین از «پلن‌ها» ساخته: امکانات پلن شروع، به‌علاوه‌ی
 *   productLimit و customDomainAllowed خود ردیف.
 * - فروشگاه بدون اشتراک: امکانات پلن شروع (نوشتن را ActiveSubscriptionGuard می‌بندد).
 *
 * نتیجه برای هر فروشگاه ۶۰ ثانیه کش می‌شود؛ بعد از تغییر پلن invalidate() صدا زده شود.
 */
@Injectable()
export class PlanAccessService {
  private readonly logger = new Logger(PlanAccessService.name);
  private readonly cache = new Map<string, { at: number; value: PlanAccess }>();

  constructor(private readonly prisma: PrismaService) {}

  invalidate(tenantId?: string) {
    if (tenantId) this.cache.delete(tenantId);
    else this.cache.clear();
  }

  async get(tenantId: string): Promise<PlanAccess> {
    const hit = this.cache.get(tenantId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

    const sub = await this.prisma.subscription.findUnique({
      where: { tenantId },
      select: {
        plan: { select: { slug: true, name: true, productLimit: true, customDomainAllowed: true } },
      },
    });
    const value = this.resolve(sub?.plan ?? null);
    this.cache.set(tenantId, { at: Date.now(), value });
    if (this.cache.size > 5000) {
      // جلوگیری از رشد بی‌حد حافظه
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    return value;
  }

  resolve(
    plan: { slug: string; name: string; productLimit: number | null; customDomainAllowed: boolean } | null,
  ): PlanAccess {
    if (!plan) {
      const p = PLANS.start;
      return { slug: p.slug, name: p.name, legacy: false, features: [...p.features], limits: { ...p.limits } };
    }
    if (isPlanSlug(plan.slug)) {
      const p = PLANS[plan.slug];
      return { slug: p.slug, name: p.name, legacy: false, features: [...p.features], limits: { ...p.limits } };
    }
    if (plan.slug === LEGACY_PLAN_SLUG) {
      return {
        slug: LEGACY_PLAN_SLUG,
        name: plan.name,
        legacy: true,
        features: [...ALL_FEATURES],
        limits: { products: plan.productLimit ?? null, users: null },
      };
    }
    // پلن سفارشی ادمین
    const base = PLANS.start;
    const features = [...base.features];
    if (plan.customDomainAllowed) features.push('CUSTOM_DOMAIN');
    return {
      slug: plan.slug,
      name: plan.name,
      legacy: false,
      features,
      limits: { products: plan.productLimit ?? null, users: base.limits.users },
    };
  }

  async has(tenantId: string, feature: PlanFeature): Promise<boolean> {
    try {
      return (await this.get(tenantId)).features.includes(feature);
    } catch (e: any) {
      // خطای دیتابیس نباید فروشگاه را از کار بیندازد؛ در شک، امکان باز می‌ماند
      this.logger.error(`plan lookup failed for ${tenantId}: ${e?.message ?? e}`);
      return true;
    }
  }

  async assert(tenantId: string, feature: PlanFeature): Promise<void> {
    if (await this.has(tenantId, feature)) return;
    throw PlanAccessService.upgradeError(feature);
  }

  static upgradeError(feature: PlanFeature) {
    const required = minimumPlanFor(feature);
    return new ForbiddenException({
      statusCode: 403,
      code: 'PLAN_UPGRADE_REQUIRED',
      feature,
      requiredPlan: required.slug,
      message: `«${PLAN_FEATURES[feature]}» در پلن فعلی شما نیست. برای استفاده، اشتراک را به ${required.name} ارتقا دهید.`,
    });
  }

  static limitError(kind: 'products' | 'users', limit: number) {
    const next = PLAN_SLUGS.map((s) => PLANS[s]).find(
      (p) => p.limits[kind] === null || (p.limits[kind] as number) > limit,
    );
    const what = kind === 'products' ? `${limit} محصول` : `${limit} کاربر پنل`;
    return new ForbiddenException({
      statusCode: 403,
      code: 'PLAN_LIMIT_REACHED',
      limit: kind,
      max: limit,
      requiredPlan: next?.slug ?? null,
      message: `به سقف ${what} پلن فعلی رسیده‌اید.${next ? ` برای بیشتر، اشتراک را به ${next.name} ارتقا دهید.` : ''}`,
    });
  }

  /** پلن شناخته‌شده‌ی فعلی یا null (برای پیش‌فرض خرید) */
  async currentTier(tenantId: string): Promise<PlanSlug | null> {
    const a = await this.get(tenantId);
    return isPlanSlug(a.slug) ? a.slug : null;
  }
}
