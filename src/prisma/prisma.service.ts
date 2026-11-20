import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ClsService } from 'nestjs-cls';

// مدل‌هایی که tenantId دارند و باید خودکار فیلتر شوند
const TENANT_MODELS = new Set([
  'Product',
  'Category',
  'Brand',
  'Order',
  'Customer',
  'StorefrontVisit',
  'Integration',
  'Domain',
  'Slide',
  'Page',
  'Review',
  'ProductQuestion',
  'ShippingMethod',
  'Coupon',
  'Campaign',
  'Invoice',
  'Redirect',
  'BlogPost',
  'BlogCategory',
  'StockMovement',
  'Supplier',
  'Purchase',
  'StoreExpense',
]);

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(private readonly cls: ClsService) {
    super();
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * نسخه‌ای از client که به صورت خودکار tenantId را
   * به همه کوئری‌های مدل‌های tenant-scoped تزریق می‌کند.
   * در سرویس‌ها از this.prisma.scoped استفاده کن.
   */
  get scoped() {
    const cls = this.cls;
    return this.$extends({
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }) {
            if (!model || !TENANT_MODELS.has(model)) {
              return query(args);
            }

            const tenantId = cls.get<string>('tenantId');
            if (!tenantId) {
              throw new Error(
                `Tenant context missing for operation ${operation} on ${model}`,
              );
            }

            // args یک union از همه حالت‌هاست؛ برای دستکاری به any کست می‌کنیم
            const a = args as any;

            // عملیات خواندن و آپدیت و حذف: فیلتر where
            if (
              [
                'findFirst',
                'findMany',
                'findUnique',
                'findUniqueOrThrow',
                'findFirstOrThrow',
                'count',
                'aggregate',
                'updateMany',
                'deleteMany',
                'update',
                'delete',
              ].includes(operation)
            ) {
              a.where = { ...(a.where ?? {}), tenantId };
            }

            // عملیات ساخت: تزریق tenantId در data
            if (operation === 'create') {
              a.data = { ...(a.data ?? {}), tenantId };
            }
            if (operation === 'createMany') {
              const data = Array.isArray(a.data) ? a.data : [a.data];
              a.data = data.map((d: any) => ({ ...d, tenantId }));
            }
            if (operation === 'upsert') {
              a.where = { ...(a.where ?? {}), tenantId };
              a.create = { ...(a.create ?? {}), tenantId };
            }

            return query(a);
          },
        },
      },
    });
  }
}
