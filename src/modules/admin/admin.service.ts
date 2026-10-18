import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { AuditService } from '../audit/audit.service';
import { ImpersonationService } from '../auth/impersonation.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  DEFAULT_GATEWAY,
  PAYMENT_GATEWAYS,
  isPaymentGateway,
  isSandboxMerchant,
  normalizePaymentInput,
  testGatewayConnection,
} from '../payments/gateways/gateway.factory';

type TenantStatus = 'ACTIVE' | 'SUSPENDED' | 'PENDING';
const VALID_STATUS: TenantStatus[] = ['ACTIVE', 'SUSPENDED', 'PENDING'];

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly audit: AuditService,
    private readonly impersonation: ImpersonationService,
    private readonly config: ConfigService,
  ) {}

  private logAction(
    actor: AuthUser | undefined,
    action: string,
    targetId?: string,
    meta?: Record<string, any>,
    tenantId?: string,
  ) {
    return this.audit.log({
      actorId: actor?.userId,
      actorEmail: actor?.email,
      role: actor?.role,
      action,
      targetType: 'Tenant',
      targetId,
      tenantId,
      meta,
    });
  }

  auditList() {
    return this.audit.list(150);
  }

  // ───────────── لاگ خطاها (پشتیبانی و عیب‌یابی) ─────────────

  /** فهرست خطاهای ثبت‌شده؛ با فیلتر اختیاری بر اساس کد وضعیت. */
  listErrorLogs(params: { status?: number; limit?: number }) {
    return this.prisma.errorLog.findMany({
      where: params.status ? { statusCode: params.status } : {},
      orderBy: { createdAt: 'desc' },
      take: Math.min(params.limit ?? 200, 500),
    });
  }

  /** شمارش خطاها به تفکیک کد وضعیت (برای نمای کلی بالای صفحه). */
  async errorStats() {
    const rows = await this.prisma.errorLog.groupBy({
      by: ['statusCode'],
      _count: { _all: true },
    });
    const byStatus = rows
      .map((r) => ({ status: r.statusCode, count: r._count._all }))
      .sort((a, b) => b.count - a.count);
    const total = byStatus.reduce((s, r) => s + r.count, 0);
    return { total, byStatus };
  }

  /** پاک‌کردن همه‌ی لاگ‌های خطا. */
  async clearErrorLogs(actor?: AuthUser) {
    const { count } = await this.prisma.errorLog.deleteMany({});
    await this.logAction(actor, 'errorlog.clear', undefined, { deleted: count });
    return { deleted: count };
  }

  /** گزارش کلی پلتفرم (KPI + فروشگاه‌های برتر) */
  async overview() {
    const since = new Date();
    since.setDate(since.getDate() - 30);

    const [
      totalStores,
      activeStores,
      suspendedStores,
      pendingStores,
      newStores30d,
      totalProducts,
      totalOrders,
      totalCustomers,
      revenueAgg,
    ] = await Promise.all([
      this.prisma.tenant.count(),
      this.prisma.tenant.count({ where: { status: 'ACTIVE' } }),
      this.prisma.tenant.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.tenant.count({ where: { status: 'PENDING' } }),
      this.prisma.tenant.count({ where: { createdAt: { gte: since } } }),
      this.prisma.product.count(),
      this.prisma.order.count(),
      this.prisma.customer.count(),
      this.prisma.order.aggregate({
        where: { paymentStatus: 'SUCCESS' },
        _sum: { totalAmount: true },
      }),
    ]);

    // فروشگاه‌های برتر بر اساس درآمد موفق
    const revByTenant = await this.prisma.order.groupBy({
      by: ['tenantId'],
      where: { paymentStatus: 'SUCCESS' },
      _sum: { totalAmount: true },
      _count: { _all: true },
    });
    revByTenant.sort(
      (a, b) => Number(b._sum.totalAmount ?? 0) - Number(a._sum.totalAmount ?? 0),
    );
    const topIds = revByTenant.slice(0, 5).map((r) => r.tenantId);
    const topTenants = await this.prisma.tenant.findMany({
      where: { id: { in: topIds } },
      select: { id: true, name: true, subdomain: true },
    });
    const topStores = revByTenant.slice(0, 5).map((r) => {
      const t = topTenants.find((x) => x.id === r.tenantId);
      return {
        id: r.tenantId,
        name: t?.name ?? '—',
        subdomain: t?.subdomain ?? '',
        revenue: Number(r._sum.totalAmount ?? 0),
        orders: r._count._all,
      };
    });

    return {
      totalStores,
      activeStores,
      suspendedStores,
      pendingStores,
      newStores30d,
      totalProducts,
      totalOrders,
      totalCustomers,
      totalRevenue: Number(revenueAgg._sum.totalAmount ?? 0),
      topStores,
    };
  }

  /** لیست همه‌ی فروشگاه‌ها با جزئیات و آمار */
  async listStores(params: {
    search?: string;
    status?: string;
    /** active | trial | expiring | expired | none */
    subscription?: string;
    /** start | growth | pro | panel (پلن قدیمی) */
    plan?: string;
  }) {
    const where: any = {};
    if (params.status && VALID_STATUS.includes(params.status as TenantStatus)) {
      where.status = params.status;
    }
    if (params.search) {
      where.OR = [
        { name: { contains: params.search, mode: 'insensitive' } },
        { subdomain: { contains: params.search, mode: 'insensitive' } },
        { owner: { phone: { contains: params.search } } },
        { owner: { email: { contains: params.search, mode: 'insensitive' } } },
        { owner: { fullName: { contains: params.search, mode: 'insensitive' } } },
      ];
    }

    const tenants = await this.prisma.tenant.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
        createdAt: true,
        owner: { select: { email: true, fullName: true, phone: true } },
        logoUrl: true,
        subscription: {
          select: {
            status: true,
            isTrial: true,
            expiresAt: true,
            plan: { select: { name: true, slug: true } },
          },
        },
        _count: { select: { products: true, orders: true, customers: true } },
      },
    });

    // درآمد موفق هر فروشگاه
    const rev = await this.prisma.order.groupBy({
      by: ['tenantId'],
      where: { paymentStatus: 'SUCCESS' },
      _sum: { totalAmount: true },
    });
    const revMap = new Map(
      rev.map((r) => [r.tenantId, Number(r._sum.totalAmount ?? 0)]),
    );

    const now = new Date();
    const week = new Date(now.getTime() + 7 * 86_400_000);
    const rows = tenants.map((t) => ({
      ...t,
      revenue: revMap.get(t.id) ?? 0,
      subscriptionActive: t.subscription
        ? t.subscription.status === 'ACTIVE' &&
          new Date(t.subscription.expiresAt) > now
        : false,
    }));

    // فیلتر پلن
    const byPlan = params.plan
      ? rows.filter((r) => (r.subscription?.plan?.slug ?? null) === params.plan)
      : rows;
    return this.filterBySubscription(byPlan, params.subscription, week);
  }

  private filterBySubscription<
    T extends { subscriptionActive: boolean; subscription: { isTrial: boolean; expiresAt: Date } | null },
  >(rows: T[], filter: string | undefined, week: Date): T[] {
    switch (filter) {
      case 'active':
        return rows.filter((r) => r.subscriptionActive && !r.subscription?.isTrial);
      case 'trial':
        return rows.filter((r) => r.subscriptionActive && r.subscription?.isTrial);
      case 'expiring':
        return rows.filter(
          (r) => r.subscriptionActive && new Date(r.subscription!.expiresAt) <= week,
        );
      case 'expired':
        return rows.filter((r) => r.subscription && !r.subscriptionActive);
      case 'none':
        return rows.filter((r) => !r.subscription);
      default:
        return rows;
    }
  }

  /** جزئیات کامل یک فروشگاه */
  async getStore(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
        logoUrl: true,
        createdAt: true,
        owner: { select: { email: true, fullName: true, phone: true } },
        subscription: {
          select: {
            status: true,
            startedAt: true,
            expiresAt: true,
            plan: { select: { name: true, slug: true } },
          },
        },
        domains: { select: { domain: true, status: true } },
        _count: { select: { products: true, orders: true, customers: true } },
      },
    });
    if (!tenant) throw new NotFoundException('فروشگاه پیدا نشد');

    const [revenueAgg, recentOrders] = await Promise.all([
      this.prisma.order.aggregate({
        where: { tenantId: id, paymentStatus: 'SUCCESS' },
        _sum: { totalAmount: true },
      }),
      this.prisma.order.findMany({
        where: { tenantId: id },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          id: true,
          orderNumber: true,
          status: true,
          paymentStatus: true,
          totalAmount: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      ...tenant,
      revenue: Number(revenueAgg._sum.totalAmount ?? 0),
      recentOrders,
    };
  }

  // ───────────── جانشینی (ورود به پنل فروشنده) ─────────────

  /**
   * لینک یک‌بارمصرف برای ورود سوپرادمین به داشبورد این فروشگاه می‌سازد.
   * خودِ توکن اینجا صادر نمی‌شود؛ فقط یک کد ۶۰ثانیه‌ای که داشبورد آن را با
   * توکن نیم‌ساعته تعویض می‌کند.
   */
  async impersonate(tenantId: string, actor: AuthUser) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        subdomain: true,
        owner: { select: { id: true, email: true, role: true } },
      },
    });
    if (!tenant) throw new NotFoundException('فروشگاه پیدا نشد');

    // جانشینی حسابِ یک سوپرادمین دیگر یعنی ترفیع دسترسی، نه پشتیبانی
    if (tenant.owner.role === 'SUPER_ADMIN') {
      throw new BadRequestException('جانشینی حساب سوپرادمین مجاز نیست');
    }

    const code = this.impersonation.issueCode({
      tenantId: tenant.id,
      tenantName: tenant.name,
      ownerId: tenant.owner.id,
      ownerEmail: tenant.owner.email,
      adminId: actor.userId,
      adminEmail: actor.email,
    });

    await this.logAction(
      actor,
      'store.impersonate',
      tenant.id,
      { ownerEmail: tenant.owner.email, subdomain: tenant.subdomain },
      tenant.id,
    );

    const base = (
      this.config.get<string>('FRONTEND_URL') ?? 'https://dash.nexcart.ir'
    ).replace(/\/+$/, '');

    return {
      url: `${base}/impersonate?c=${code}`,
      expiresInSeconds: 60,
      store: {
        id: tenant.id,
        name: tenant.name,
        subdomain: tenant.subdomain,
      },
    };
  }

  /** تغییر وضعیت فروشگاه */
  async setStatus(id: string, status: string, actor?: AuthUser) {
    if (!VALID_STATUS.includes(status as TenantStatus)) {
      throw new BadRequestException('وضعیت نامعتبر است');
    }
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant) throw new NotFoundException('فروشگاه پیدا نشد');
    const updated = await this.prisma.tenant.update({
      where: { id },
      data: { status: status as TenantStatus },
      select: { id: true, status: true },
    });
    await this.logAction(actor, `store.status.${status.toLowerCase()}`, id, {
      name: tenant.name,
    }, id);
    return updated;
  }

  // ───────────── درگاه پرداختِ پلتفرم (برای خرید اشتراک) ─────────────

  /**
   * تنظیمات درگاه پرداخت پلتفرم؛ اگر هنوز ثبت نشده، پیش‌فرض‌ها را برمی‌گرداند.
   * `gateways` فهرست درگاه‌های قابل انتخاب برای فرم ادمین است و
   * `sandbox` وقتی true است که مرچنت تستیِ زیبال («zibal») ثبت شده — در این حالت
   * پرداخت واقعی نیست و نباید روی production فعال بماند.
   */
  async getPaymentSetting() {
    const s = await this.prisma.platformPaymentSetting.findUnique({
      where: { id: 'platform' },
    });
    const setting = s ?? {
      id: 'platform',
      gateway: DEFAULT_GATEWAY as string,
      merchantId: null as string | null,
      enabled: false,
      testMode: true,
    };
    return {
      ...setting,
      gateways: PAYMENT_GATEWAYS,
      sandbox: !setting.testMode && isSandboxMerchant(setting.gateway, setting.merchantId),
    };
  }

  async updatePaymentSetting(
    data: {
      gateway?: string;
      merchantId?: string | null;
      enabled?: boolean;
      testMode?: boolean;
    },
    actor?: AuthUser,
  ) {
    const current = await this.prisma.platformPaymentSetting.findUnique({
      where: { id: 'platform' },
    });
    const next = normalizePaymentInput(data, {
      gateway: current?.gateway ?? DEFAULT_GATEWAY,
      merchantId: current?.merchantId ?? null,
      enabled: current?.enabled ?? false,
      testMode: current?.testMode ?? true,
    });
    const saved = await this.prisma.platformPaymentSetting.upsert({
      where: { id: 'platform' },
      create: { id: 'platform', ...next },
      update: next,
    });
    await this.logAction(actor, 'platform.payment.update', 'platform', {
      gateway: saved.gateway,
      enabled: saved.enabled,
      testMode: saved.testMode,
    });
    return {
      ...saved,
      gateways: PAYMENT_GATEWAYS,
      sandbox: !saved.testMode && isSandboxMerchant(saved.gateway, saved.merchantId),
    };
  }

  /**
   * تست اتصال درگاه پلتفرم با مرچنت ذخیره‌شده (یا مقدار ارسالی، بدون ذخیره).
   * یک درخواست پرداخت ۱۰٬۰۰۰ تومانی ثبت می‌کند و رها می‌کند؛ پولی گرفته نمی‌شود.
   * تا وقتی زیبال حساب را تأیید نکرده باشد «درگاه هنوز فعال نیست» برمی‌گردد.
   */
  async testPaymentSetting(data: { gateway?: string; merchantId?: string }) {
    const s = await this.prisma.platformPaymentSetting.findUnique({
      where: { id: 'platform' },
    });
    const gateway = data.gateway ?? s?.gateway ?? DEFAULT_GATEWAY;
    if (!isPaymentGateway(gateway)) {
      throw new BadRequestException('درگاه نامعتبر است');
    }
    const merchantId = data.merchantId?.trim() || s?.merchantId;
    const base = this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000';
    return {
      gateway,
      sandbox: isSandboxMerchant(gateway, merchantId),
      ...(await testGatewayConnection(gateway, merchantId, `${base}/api/subscriptions/payment/test`)),
    };
  }

  // ───────────── پلن‌ها ─────────────

  async listPlans() {
    const plans = await this.prisma.plan.findMany({
      orderBy: { priceMonthly: 'asc' },
    });
    // تعداد اشتراک فعال هر پلن
    const counts = await this.prisma.subscription.groupBy({
      by: ['planId'],
      _count: { _all: true },
    });
    const map = new Map(counts.map((c) => [c.planId, c._count._all]));
    return plans.map((p) => ({
      ...p,
      priceMonthly: Number(p.priceMonthly),
      priceYearly: p.priceYearly == null ? null : Number(p.priceYearly),
      subscriberCount: map.get(p.id) ?? 0,
    }));
  }

  async createPlan(dto: any, actor?: AuthUser) {
    const existing = await this.prisma.plan.findUnique({
      where: { slug: dto.slug },
    });
    if (existing) throw new BadRequestException('این اسلاگ قبلاً استفاده شده است');
    await this.audit.log({
      actorId: actor?.userId,
      actorEmail: actor?.email,
      role: actor?.role,
      action: 'plan.create',
      targetType: 'Plan',
      meta: { name: dto.name, slug: dto.slug },
    });
    return this.prisma.plan.create({
      data: {
        name: dto.name,
        slug: dto.slug,
        priceMonthly: dto.priceMonthly,
        priceYearly: dto.priceYearly ?? null,
        productLimit: dto.productLimit ?? null,
        customDomainAllowed: dto.customDomainAllowed ?? false,
        isActive: dto.isActive ?? true,
        features: dto.features ?? undefined,
      },
    });
  }

  async updatePlan(id: string, dto: any, actor?: AuthUser) {
    const plan = await this.prisma.plan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException('پلن پیدا نشد');
    await this.audit.log({
      actorId: actor?.userId,
      actorEmail: actor?.email,
      role: actor?.role,
      action: 'plan.update',
      targetType: 'Plan',
      targetId: id,
      meta: { name: plan.name },
    });
    return this.prisma.plan.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
        ...(dto.priceMonthly !== undefined
          ? { priceMonthly: dto.priceMonthly }
          : {}),
        ...(dto.priceYearly !== undefined
          ? { priceYearly: dto.priceYearly }
          : {}),
        ...(dto.productLimit !== undefined
          ? { productLimit: dto.productLimit }
          : {}),
        ...(dto.customDomainAllowed !== undefined
          ? { customDomainAllowed: dto.customDomainAllowed }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.features !== undefined ? { features: dto.features } : {}),
      },
    });
  }

  async deletePlan(id: string, actor?: AuthUser) {
    const subCount = await this.prisma.subscription.count({
      where: { planId: id },
    });
    if (subCount > 0) {
      throw new BadRequestException(
        'این پلن اشتراک فعال دارد و قابل حذف نیست.',
      );
    }
    const plan = await this.prisma.plan.findUnique({ where: { id } });
    await this.prisma.plan.delete({ where: { id } });
    await this.audit.log({
      actorId: actor?.userId,
      actorEmail: actor?.email,
      role: actor?.role,
      action: 'plan.delete',
      targetType: 'Plan',
      targetId: id,
      meta: { name: plan?.name },
    });
    return { ok: true };
  }

  // ───────────── درآمد پلتفرم (پرداخت اشتراک‌ها) ─────────────

  async revenue() {
    const since = new Date();
    since.setMonth(since.getMonth() - 1);

    const [agg, recent, monthlyRows] = await Promise.all([
      this.prisma.payment.aggregate({
        where: { status: 'SUCCESS' },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.prisma.payment.findMany({
        where: { status: 'SUCCESS' },
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          id: true,
          amount: true,
          gateway: true,
          createdAt: true,
          subscription: {
            select: { tenant: { select: { name: true, subdomain: true } } },
          },
        },
      }),
      this.prisma.$queryRaw<{ month: Date; total: bigint; count: bigint }[]>`
        SELECT date_trunc('month', "createdAt") AS month,
               SUM("amount")::bigint AS total,
               COUNT(*)::bigint AS count
        FROM "Payment"
        WHERE "status" = 'SUCCESS'
        GROUP BY month
        ORDER BY month DESC
        LIMIT 6
      `,
    ]);

    const last30 = await this.prisma.payment.aggregate({
      where: { status: 'SUCCESS', createdAt: { gte: since } },
      _sum: { amount: true },
      _count: { _all: true },
    });

    return {
      totalRevenue: Number(agg._sum.amount ?? 0),
      totalPayments: agg._count._all,
      revenue30d: Number(last30._sum.amount ?? 0),
      payments30d: last30._count._all,
      monthly: monthlyRows
        .map((m) => ({
          month: m.month,
          total: Number(m.total),
          count: Number(m.count),
        }))
        .reverse(),
      recent: recent.map((p) => ({
        id: p.id,
        amount: Number(p.amount),
        gateway: p.gateway,
        createdAt: p.createdAt,
        store: p.subscription?.tenant?.name ?? '—',
        subdomain: p.subscription?.tenant?.subdomain ?? '',
      })),
    };
  }
}
