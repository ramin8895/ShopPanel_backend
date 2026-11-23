import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveStoreBaseUrl } from '../../common/utils/store-url';
import { normalizeCatalogSettings } from '../../common/utils/catalog-settings';

export type OnboardingStepKey =
  | 'store'
  | 'logo'
  | 'contact'
  | 'products'
  | 'shipping'
  | 'payment'
  | 'preview'
  | 'firstOrder';

export interface OnboardingStep {
  key: OnboardingStepKey;
  done: boolean;
  /** در درصد پیشرفت حساب نمی‌شود (مثلاً درگاه — بدون اینماد ممکن نیست) */
  optional?: boolean;
  /** برای قدم‌های شمارشی: «۱ از ۳ محصول» */
  current?: number;
  target?: number;
}

interface OnboardingState {
  dismissedAt?: string;
  visitedStoreAt?: string;
  completedAt?: string;
}

/** حداقل محصول فعال برای «فروشگاه آماده» (ویترین خالی نباشد) */
const PRODUCT_TARGET = 3;

/**
 * چک‌لیست راه‌اندازی فروشنده‌ی تازه: قدم‌ها از روی داده‌ی واقعی فروشگاه حساب
 * می‌شوند (نه تیک دستی)، پس هر جای پنل کاری انجام شود، این‌جا هم تیک می‌خورد.
 */
@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly config: ConfigService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  private state(raw: unknown): OnboardingState {
    return raw && typeof raw === 'object' ? (raw as OnboardingState) : {};
  }

  async get() {
    const tenantId = this.tenantId();
    const [tenant, activeProducts, activeShipping, orders, storeUrl] = await Promise.all([
      this.prisma.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: {
          logoUrl: true,
          onboarding: true,
          createdAt: true,
          settings: { select: { phone: true, catalogSettings: true } },
          paymentSettings: { select: { enabled: true, testMode: true, merchantId: true } },
          subscription: { select: { isTrial: true, status: true, expiresAt: true } },
        },
      }),
      this.prisma.product.count({ where: { tenantId, status: 'ACTIVE', deletedAt: null } }),
      this.prisma.shippingMethod.count({ where: { tenantId, isActive: true } }),
      this.prisma.order.count({
        // سفارشی که به درگاه رفته و پرداختش شکست خورده، سفارش حساب نمی‌شود
        where: { tenantId, NOT: { paymentStatus: 'FAILED', paymentGateway: { not: null } } },
      }),
      resolveStoreBaseUrl(this.prisma, this.config, tenantId),
    ]);

    const st = this.state(tenant.onboarding);
    const catalog = normalizeCatalogSettings(tenant.settings?.catalogSettings);
    // فروشگاهی که فقط فایل می‌فروشد روش ارسال لازم ندارد
    const needsShipping = catalog.physical || catalog.custom;
    // چند درگاه ممکن است باشد؛ حداقل یک درگاه واقعی فعال کافی است
    const hasRealGateway = tenant.paymentSettings.some((g) => g.enabled && !g.testMode && !!g.merchantId);

    const steps: OnboardingStep[] = [
      { key: 'store', done: true },
      { key: 'logo', done: !!tenant.logoUrl },
      { key: 'contact', done: !!tenant.settings?.phone?.trim() },
      {
        key: 'products',
        done: activeProducts >= PRODUCT_TARGET,
        current: Math.min(activeProducts, PRODUCT_TARGET),
        target: PRODUCT_TARGET,
      },
      ...(needsShipping ? [{ key: 'shipping' as const, done: activeShipping > 0 }] : []),
      { key: 'payment', done: hasRealGateway, optional: true },
      { key: 'preview', done: !!st.visitedStoreAt },
      { key: 'firstOrder', done: orders > 0 },
    ];

    const required = steps.filter((s) => !s.optional);
    const doneCount = required.filter((s) => s.done).length;
    const complete = doneCount === required.length;

    // اولین باری که همه‌چیز کامل شد ثبت می‌شود (پیام تبریک یک‌بار)
    if (complete && !st.completedAt) {
      st.completedAt = new Date().toISOString();
      await this.save(tenantId, st);
    }

    const sub = tenant.subscription;
    const trial =
      sub?.isTrial && sub.status === 'ACTIVE'
        ? {
            expiresAt: sub.expiresAt,
            daysLeft: Math.max(0, Math.ceil((sub.expiresAt.getTime() - Date.now()) / 86_400_000)),
          }
        : null;

    return {
      show: !st.dismissedAt,
      completedAt: st.completedAt ?? null,
      storeUrl,
      trial,
      doneCount,
      total: required.length,
      steps,
    };
  }

  async update(action: string) {
    const tenantId = this.tenantId();
    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { onboarding: true },
    });
    const st = this.state(tenant.onboarding);
    const now = new Date().toISOString();
    if (action === 'dismiss') st.dismissedAt = now;
    else if (action === 'restore') delete st.dismissedAt;
    else if (action === 'visited') st.visitedStoreAt = st.visitedStoreAt ?? now;
    else throw new BadRequestException('عملیات نامعتبر است');
    await this.save(tenantId, st);
    return this.get();
  }

  private save(tenantId: string, st: OnboardingState) {
    return this.prisma.tenant.update({
      where: { id: tenantId },
      data: { onboarding: st as object },
    });
  }
}
