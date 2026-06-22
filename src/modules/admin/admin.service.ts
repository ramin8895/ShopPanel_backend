import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

type TenantStatus = 'ACTIVE' | 'SUSPENDED' | 'PENDING';
const VALID_STATUS: TenantStatus[] = ['ACTIVE', 'SUSPENDED', 'PENDING'];

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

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
  async listStores(params: { search?: string; status?: string }) {
    const where: any = {};
    if (params.status && VALID_STATUS.includes(params.status as TenantStatus)) {
      where.status = params.status;
    }
    if (params.search) {
      where.OR = [
        { name: { contains: params.search, mode: 'insensitive' } },
        { subdomain: { contains: params.search, mode: 'insensitive' } },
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
        subscription: {
          select: {
            status: true,
            expiresAt: true,
            plan: { select: { name: true } },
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
    return tenants.map((t) => ({
      ...t,
      revenue: revMap.get(t.id) ?? 0,
      subscriptionActive: t.subscription
        ? t.subscription.status === 'ACTIVE' &&
          new Date(t.subscription.expiresAt) > now
        : false,
    }));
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
            plan: { select: { name: true } },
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

  /** تغییر وضعیت فروشگاه */
  async setStatus(id: string, status: string) {
    if (!VALID_STATUS.includes(status as TenantStatus)) {
      throw new BadRequestException('وضعیت نامعتبر است');
    }
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant) throw new NotFoundException('فروشگاه پیدا نشد');
    return this.prisma.tenant.update({
      where: { id },
      data: { status: status as TenantStatus },
      select: { id: true, status: true },
    });
  }

  /** اعطای/تمدید دستی اشتراک توسط ادمین */
  async grantSubscription(id: string, months: number) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant) throw new NotFoundException('فروشگاه پیدا نشد');
    const sub = await this.subscriptions.grantMonths(id, months);
    return { expiresAt: sub.expiresAt, status: sub.status };
  }
}
