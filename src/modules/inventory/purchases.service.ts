import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { applyStock } from '../../common/utils/stock';
import {
  CreatePurchaseDto,
  PurchaseItemDto,
  PurchasePaymentDto,
  PurchasesQueryDto,
  SupplierDto,
  UpdatePurchaseDto,
  UpdateSupplierDto,
} from './dto/inventory.dto';

const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));

@Injectable()
export class PurchasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private get tenantId() {
    return this.cls.get<string>('tenantId');
  }

  // ───────────── تأمین‌کننده ─────────────

  async suppliers() {
    const tenantId = this.tenantId;
    const list = await this.prisma.scoped.supplier.findMany({ orderBy: { name: 'asc' } });
    // بدهی هر تأمین‌کننده = جمع مانده‌ی فاکتورهای دریافت‌شده (groupBy از extension عبور نمی‌کند → tenantId صریح)
    const rows = await this.prisma.$queryRaw<{ supplierId: string; balance: number }[]>`
      SELECT "supplierId", SUM("totalAmount" - "paidAmount")::float8 AS balance
      FROM "Purchase"
      WHERE "tenantId" = ${tenantId} AND "status" = 'RECEIVED' AND "supplierId" IS NOT NULL
      GROUP BY "supplierId"
    `;
    const bal = new Map(rows.map((r) => [r.supplierId, r.balance]));
    return list.map((s) => ({ ...s, balance: bal.get(s.id) ?? 0 }));
  }

  createSupplier(dto: SupplierDto) {
    return this.prisma.scoped.supplier.create({ data: dto as any });
  }

  async updateSupplier(id: string, dto: UpdateSupplierDto) {
    const s = await this.prisma.scoped.supplier.findFirst({ where: { id } });
    if (!s) throw new NotFoundException('تأمین‌کننده پیدا نشد');
    return this.prisma.scoped.supplier.update({ where: { id }, data: dto as any });
  }

  async removeSupplier(id: string) {
    const s = await this.prisma.scoped.supplier.findFirst({ where: { id }, include: { _count: { select: { purchases: true } } } });
    if (!s) throw new NotFoundException('تأمین‌کننده پیدا نشد');
    // تأمین‌کننده‌ی دارای فاکتور حذف نمی‌شود (تاریخچه‌ی حسابداری)؛ غیرفعال می‌شود
    if (s._count.purchases) {
      await this.prisma.scoped.supplier.update({ where: { id }, data: { isActive: false } });
      return { deleted: 'deactivated' as const };
    }
    await this.prisma.scoped.supplier.delete({ where: { id } });
    return { deleted: 'hard' as const };
  }

  private async assertSupplier(supplierId?: string | null) {
    if (!supplierId) return;
    const s = await this.prisma.scoped.supplier.findFirst({ where: { id: supplierId }, select: { id: true } });
    if (!s) throw new BadRequestException('تأمین‌کننده معتبر نیست');
  }

  // ───────────── فاکتور خرید ─────────────

  /** هر قلم باید به محصول (و تنوع در صورت وجود) همین فروشگاه اشاره کند و کالای فیزیکی باشد */
  private async validateItems(items: PurchaseItemDto[]) {
    const ids = Array.from(new Set(items.map((i) => i.productId)));
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids }, tenantId: this.tenantId, deletedAt: null },
      select: { id: true, title: true, isDigital: true, variants: { where: { isActive: true }, select: { id: true } } },
    });
    for (const it of items) {
      const p = products.find((x) => x.id === it.productId);
      if (!p) throw new BadRequestException('یکی از محصولات فاکتور پیدا نشد');
      if (p.isDigital) throw new BadRequestException(`«${p.title}» کالای فایلی است و موجودی ندارد`);
      if (p.variants.length) {
        if (!it.variantId || !p.variants.some((v) => v.id === it.variantId)) {
          throw new BadRequestException(`برای «${p.title}» تنوع معتبر انتخاب کنید`);
        }
      } else if (it.variantId) {
        throw new BadRequestException(`«${p.title}» تنوع ندارد`);
      }
    }
  }

  private total(items: PurchaseItemDto[]) {
    return items.reduce((n, i) => n + i.quantity * i.unitCost, 0);
  }

  private shape(p: any) {
    return {
      ...p,
      totalAmount: num(p.totalAmount),
      paidAmount: num(p.paidAmount),
      remaining: num(p.totalAmount) - num(p.paidAmount),
      ...(p.items
        ? { items: p.items.map((i: any) => ({ ...i, unitCost: num(i.unitCost), lineTotal: i.quantity * num(i.unitCost) })) }
        : {}),
      ...(p.payments ? { payments: p.payments.map((x: any) => ({ ...x, amount: num(x.amount) })) } : {}),
    };
  }

  async list(q: PurchasesQueryDto) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 30;
    const tenantId = this.tenantId;
    let idFilter: { id: { in: string[] } } | {} = {};
    if (q.unpaid === 'true') {
      const ids = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Purchase"
        WHERE "tenantId" = ${tenantId} AND "status" = 'RECEIVED' AND "paidAmount" < "totalAmount"
      `;
      idFilter = { id: { in: ids.map((r) => r.id) } };
    }
    const where: Prisma.PurchaseWhereInput = {
      ...(q.status ? { status: q.status as any } : {}),
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
      ...idFilter,
    };
    const [rows, total] = await Promise.all([
      this.prisma.scoped.purchase.findMany({
        where,
        orderBy: { date: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { supplier: { select: { id: true, name: true } }, _count: { select: { items: true } } },
      }),
      this.prisma.scoped.purchase.count({ where }),
    ]);
    return { items: rows.map((r) => this.shape(r)), total, page, limit };
  }

  async findOne(id: string) {
    const p = await this.prisma.scoped.purchase.findFirst({
      where: { id },
      include: {
        supplier: { select: { id: true, name: true, phone: true } },
        items: { include: { product: { select: { title: true, sku: true } } } },
        payments: { orderBy: { paidAt: 'desc' } },
      },
    });
    if (!p) throw new NotFoundException('فاکتور خرید پیدا نشد');
    return this.shape(p);
  }

  async create(dto: CreatePurchaseDto, actorId?: string) {
    await this.assertSupplier(dto.supplierId);
    await this.validateItems(dto.items);
    const created = await this.prisma.scoped.purchase.create({
      data: {
        supplierId: dto.supplierId ?? null,
        date: dto.date ? new Date(dto.date) : new Date(),
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        note: dto.note,
        totalAmount: this.total(dto.items),
        createdById: actorId,
        items: {
          create: dto.items.map((i) => ({
            productId: i.productId,
            variantId: i.variantId ?? null,
            quantity: i.quantity,
            unitCost: i.unitCost,
          })),
        },
      } as any,
      select: { id: true },
    });
    return this.findOne(created.id);
  }

  async update(id: string, dto: UpdatePurchaseDto) {
    const cur = await this.prisma.scoped.purchase.findFirst({ where: { id }, select: { status: true } });
    if (!cur) throw new NotFoundException('فاکتور خرید پیدا نشد');
    if (cur.status !== 'DRAFT') throw new BadRequestException('فقط پیش‌نویس قابل ویرایش است');
    if (dto.supplierId !== undefined) await this.assertSupplier(dto.supplierId);
    if (dto.items) await this.validateItems(dto.items);

    await this.prisma.$transaction(async (tx) => {
      // شرط status در خود update: اگر هم‌زمان «دریافت» شد، ویرایش رد می‌شود
      const c = await tx.purchase.updateMany({
        where: { id, tenantId: this.tenantId, status: 'DRAFT' },
        data: {
          ...(dto.supplierId !== undefined ? { supplierId: dto.supplierId || null } : {}),
          ...(dto.date ? { date: new Date(dto.date) } : {}),
          ...(dto.dueDate ? { dueDate: new Date(dto.dueDate) } : {}),
          ...(dto.note !== undefined ? { note: dto.note } : {}),
          ...(dto.items ? { totalAmount: this.total(dto.items) } : {}),
        },
      });
      if (!c.count) throw new BadRequestException('فاکتور دیگر پیش‌نویس نیست');
      if (dto.items) {
        await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });
        await tx.purchaseItem.createMany({
          data: dto.items.map((i) => ({
            purchaseId: id,
            productId: i.productId,
            variantId: i.variantId ?? null,
            quantity: i.quantity,
            unitCost: i.unitCost,
          })),
        });
      }
    });
    return this.findOne(id);
  }

  async cancel(id: string) {
    const c = await this.prisma.purchase.updateMany({
      where: { id, tenantId: this.tenantId, status: 'DRAFT' },
      data: { status: 'CANCELLED' },
    });
    if (!c.count) {
      await this.findOne(id); // 404 اگر نبود
      throw new BadRequestException('فقط پیش‌نویس قابل لغو است؛ برای فاکتور دریافت‌شده موجودی را با «اصلاح» درست کنید');
    }
    return this.findOne(id);
  }

  /**
   * دریافت کالا: موجودی زیاد می‌شود و بهای تمام‌شده‌ی هر کالا میانگین موزون
   * (موجودی فعلی × بهای فعلی + ورودی × بهای خرید) می‌شود. اگر موجودی فعلی صفر
   * یا بهای فعلی ثبت نشده باشد، بهای خرید جایگزین می‌شود. همه در یک تراکنش؛
   * ادعای وضعیت DRAFT→RECEIVED اتمیک است، پس دو «دریافت» هم‌زمان دوبار موجودی نمی‌افزاید.
   */
  async receive(id: string, actorId?: string) {
    const tenantId = this.tenantId;
    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.purchase.updateMany({
        where: { id, tenantId, status: 'DRAFT' },
        data: { status: 'RECEIVED', receivedAt: new Date() },
      });
      if (!claim.count) throw new BadRequestException('این فاکتور پیش‌نویس نیست یا قبلاً دریافت شده است');
      const items = await tx.purchaseItem.findMany({ where: { purchaseId: id } });
      if (!items.length) throw new BadRequestException('فاکتور بدون قلم است');

      for (const it of items) {
        const product = await tx.product.findFirst({
          where: { id: it.productId, tenantId },
          select: { stock: true, costPrice: true },
        });
        if (!product) throw new BadRequestException('یکی از محصولات فاکتور دیگر وجود ندارد');
        let stock = product.stock;
        let curCost = product.costPrice;
        if (it.variantId) {
          const v = await tx.productVariant.findFirst({
            where: { id: it.variantId, productId: it.productId },
            select: { stock: true, costPrice: true },
          });
          if (!v) throw new BadRequestException('یکی از تنوع‌های فاکتور دیگر وجود ندارد');
          stock = v.stock;
          curCost = v.costPrice ?? product.costPrice;
        }
        const unit = Number(it.unitCost);
        const s = Math.max(stock, 0);
        const newCost =
          curCost == null || s === 0
            ? unit
            : Math.round((s * Number(curCost) + it.quantity * unit) / (s + it.quantity));

        await applyStock(
          tx,
          [{ productId: it.productId, variantId: it.variantId, quantity: it.quantity }],
          'increment',
          { type: 'PURCHASE', purchaseId: id, unitCost: unit, actorId },
        );
        if (it.variantId) {
          await tx.productVariant.update({ where: { id: it.variantId }, data: { costPrice: newCost } });
        } else {
          await tx.product.update({ where: { id: it.productId }, data: { costPrice: newCost } });
        }
      }
    });
    return this.findOne(id);
  }

  async addPayment(id: string, dto: PurchasePaymentDto) {
    const tenantId = this.tenantId;
    await this.prisma.$transaction(async (tx) => {
      const p = await tx.purchase.findFirst({ where: { id, tenantId }, select: { status: true, totalAmount: true, paidAmount: true } });
      if (!p) throw new NotFoundException('فاکتور خرید پیدا نشد');
      if (p.status !== 'RECEIVED') throw new BadRequestException('پرداخت فقط برای فاکتور دریافت‌شده ثبت می‌شود');
      const remaining = Number(p.totalAmount) - Number(p.paidAmount);
      if (dto.amount > remaining) {
        throw new BadRequestException(`مبلغ بیشتر از مانده‌ی فاکتور است (مانده: ${remaining.toLocaleString('en-US')} تومان)`);
      }
      // شرط روی paidAmount خوانده‌شده: دو پرداخت هم‌زمان از سقف عبور نمی‌کنند
      const c = await tx.purchase.updateMany({
        where: { id, tenantId, status: 'RECEIVED', paidAmount: p.paidAmount },
        data: { paidAmount: { increment: dto.amount } },
      });
      if (!c.count) throw new BadRequestException('فاکتور هم‌زمان تغییر کرد؛ دوباره تلاش کنید');
      await tx.purchasePayment.create({
        data: {
          tenantId,
          purchaseId: id,
          amount: dto.amount,
          paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
          method: dto.method,
          note: dto.note,
        },
      });
    });
    return this.findOne(id);
  }
}
