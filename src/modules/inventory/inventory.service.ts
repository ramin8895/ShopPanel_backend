import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { Prisma, StockMovementType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { applyStock, OutOfStockError } from '../../common/utils/stock';
import {
  AdjustStockDto,
  ItemsQueryDto,
  MovementsQueryDto,
  StockCountDto,
  UpdateItemCostDto,
} from './dto/inventory.dto';

export const DEFAULT_LOW_STOCK = 3;

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private get tenantId() {
    return this.cls.get<string>('tenantId');
  }

  // ───────────── خلاصه ─────────────

  async overview(includeCost: boolean) {
    const tenantId = this.tenantId;
    const [stats] = await this.prisma.$queryRaw<
      { products: bigint; units: bigint; out: bigint; low: bigint }[]
    >`
      WITH items AS (
        SELECT p."id", p."lowStockThreshold" AS thr, p."stock" AS stock
        FROM "Product" p
        WHERE p."tenantId" = ${tenantId} AND p."deletedAt" IS NULL AND p."isDigital" = false
      )
      SELECT COUNT(*) AS products,
             COALESCE(SUM(GREATEST(stock, 0)), 0) AS units,
             COUNT(*) FILTER (WHERE stock <= 0) AS out,
             COUNT(*) FILTER (WHERE stock > 0 AND stock <= COALESCE(thr, ${DEFAULT_LOW_STOCK})) AS low
      FROM items
    `;
    const base = {
      products: Number(stats?.products ?? 0),
      units: Number(stats?.units ?? 0),
      outOfStock: Number(stats?.out ?? 0),
      lowStock: Number(stats?.low ?? 0),
      defaultLowStockThreshold: DEFAULT_LOW_STOCK,
    };
    if (!includeCost) return base;
    return { ...base, ...(await this.valuation()) };
  }

  /** ارزش موجودی به بهای تمام‌شده + تعداد واحدهای بدون بها (که در ارزش نیامده‌اند) */
  async valuation() {
    const tenantId = this.tenantId;
    const [a] = await this.prisma.$queryRaw<{ value: number; unknown_units: bigint }[]>`
      SELECT COALESCE(SUM(GREATEST(p."stock",0) * COALESCE(p."costPrice",0)), 0)::float8 AS value,
             COALESCE(SUM(GREATEST(p."stock",0)) FILTER (WHERE p."costPrice" IS NULL), 0) AS unknown_units
      FROM "Product" p
      WHERE p."tenantId" = ${tenantId} AND p."deletedAt" IS NULL AND p."isDigital" = false
        AND NOT EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."productId" = p."id" AND v."isActive")
    `;
    const [b] = await this.prisma.$queryRaw<{ value: number; unknown_units: bigint }[]>`
      SELECT COALESCE(SUM(GREATEST(v."stock",0) * COALESCE(v."costPrice", p."costPrice", 0)), 0)::float8 AS value,
             COALESCE(SUM(GREATEST(v."stock",0)) FILTER (WHERE v."costPrice" IS NULL AND p."costPrice" IS NULL), 0) AS unknown_units
      FROM "ProductVariant" v JOIN "Product" p ON p."id" = v."productId"
      WHERE p."tenantId" = ${tenantId} AND p."deletedAt" IS NULL AND p."isDigital" = false AND v."isActive"
    `;
    return {
      inventoryValue: Math.round((a?.value ?? 0) + (b?.value ?? 0)),
      unitsWithoutCost: Number(a?.unknown_units ?? 0) + Number(b?.unknown_units ?? 0),
    };
  }

  // ───────────── فهرست کالاها ─────────────

  async items(q: ItemsQueryDto, includeCost: boolean) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 30;
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      isDigital: false,
      ...(q.search
        ? {
            OR: [
              { title: { contains: q.search, mode: 'insensitive' } },
              { sku: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(q.status === 'out' ? { stock: { lte: 0 } } : {}),
    };
    // «رو‌به‌اتمام» آستانه‌ی هر کالا را دارد → بعد از واکشی فیلتر می‌شود
    const all = q.status === 'low';
    const rows = await this.prisma.scoped.product.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      ...(all ? {} : { skip: (page - 1) * limit, take: limit }),
      select: {
        id: true,
        title: true,
        sku: true,
        stock: true,
        costPrice: true,
        lowStockThreshold: true,
        images: { take: 1, orderBy: { sortOrder: 'asc' }, select: { url: true } },
        variants: {
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: { id: true, name: true, sku: true, stock: true, costPrice: true },
        },
      },
    });
    let list = rows.map((p) => {
      const threshold = p.lowStockThreshold ?? DEFAULT_LOW_STOCK;
      const shape = (r: { stock: number; costPrice: Prisma.Decimal | null }, fallback?: Prisma.Decimal | null) => {
        const cost = r.costPrice ?? fallback ?? null;
        return includeCost
          ? { costPrice: cost == null ? null : Number(cost), value: cost == null ? null : Math.max(r.stock, 0) * Number(cost) }
          : {};
      };
      return {
        id: p.id,
        title: p.title,
        sku: p.sku,
        imageUrl: p.images[0]?.url ?? null,
        stock: p.stock,
        lowStockThreshold: p.lowStockThreshold,
        status: p.stock <= 0 ? 'out' : p.stock <= threshold ? 'low' : 'ok',
        ...shape(p),
        variants: p.variants.map((v) => ({
          id: v.id,
          name: v.name,
          sku: v.sku,
          stock: v.stock,
          ...shape(v, p.costPrice),
        })),
      };
    });
    if (all) {
      list = list.filter((x) => x.status === 'low');
      const total = list.length;
      return { items: list.slice((page - 1) * limit, page * limit), total, page, limit };
    }
    const total = await this.prisma.scoped.product.count({ where });
    return { items: list, total, page, limit };
  }

  // ───────────── دفتر حرکت ─────────────

  async movements(q: MovementsQueryDto) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 30;
    const where: Prisma.StockMovementWhereInput = {
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.type ? { type: q.type as StockMovementType } : {}),
      ...(q.from || q.to
        ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lt: new Date(q.to) } : {}) } }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.scoped.stockMovement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { product: { select: { title: true, sku: true } } },
      }),
      this.prisma.scoped.stockMovement.count({ where }),
    ]);
    const variantIds = Array.from(new Set(rows.map((r) => r.variantId).filter((x): x is string => !!x)));
    const variants = variantIds.length
      ? await this.prisma.productVariant.findMany({
          where: { id: { in: variantIds }, product: { tenantId: this.tenantId } },
          select: { id: true, name: true },
        })
      : [];
    const vname = new Map(variants.map((v) => [v.id, v.name]));
    return {
      items: rows.map((r) => ({
        id: r.id,
        type: r.type,
        quantity: r.quantity,
        stockBefore: r.stockBefore,
        stockAfter: r.stockAfter,
        unitCost: r.unitCost == null ? null : Number(r.unitCost),
        productId: r.productId,
        productTitle: r.product.title,
        sku: r.product.sku,
        variantId: r.variantId,
        variantName: r.variantId ? vname.get(r.variantId) ?? null : null,
        orderId: r.orderId,
        purchaseId: r.purchaseId,
        note: r.note,
        createdAt: r.createdAt,
      })),
      total,
      page,
      limit,
    };
  }

  // ───────────── اصلاح و انبارگردانی ─────────────

  /** محصول/تنوع را (متعلق به همین فروشگاه) پیدا می‌کند و موجودی فعلی‌اش را می‌دهد */
  private async resolveLine(tx: Prisma.TransactionClient, productId: string, variantId?: string | null) {
    const product = await tx.product.findFirst({
      where: { id: productId, tenantId: this.tenantId, deletedAt: null },
      select: {
        id: true,
        title: true,
        stock: true,
        isDigital: true,
        variants: { where: { isActive: true }, select: { id: true, name: true, stock: true } },
      },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');
    if (product.isDigital) throw new BadRequestException(`«${product.title}» کالای فایلی است و موجودی ندارد`);
    if (product.variants.length) {
      if (!variantId) throw new BadRequestException(`برای «${product.title}» تنوع را مشخص کنید`);
      const v = product.variants.find((x) => x.id === variantId);
      if (!v) throw new BadRequestException(`تنوع «${product.title}» معتبر نیست`);
      return { productId: product.id, variantId: v.id, current: v.stock, label: `${product.title} - ${v.name}` };
    }
    if (variantId) throw new BadRequestException(`«${product.title}» تنوع ندارد`);
    return { productId: product.id, variantId: null as string | null, current: product.stock, label: product.title };
  }

  private async move(
    tx: Prisma.TransactionClient,
    line: { productId: string; variantId: string | null; label: string },
    delta: number,
    type: StockMovementType,
    note: string | undefined,
    actorId: string | undefined,
  ) {
    if (delta === 0) return false;
    try {
      await applyStock(
        tx,
        [{ productId: line.productId, variantId: line.variantId, quantity: Math.abs(delta) }],
        delta > 0 ? 'increment' : 'decrement',
        { strict: true, type, note, actorId },
      );
    } catch (e) {
      if (e instanceof OutOfStockError) {
        throw new BadRequestException(`موجودی «${line.label}» برای این کاهش کافی نیست`);
      }
      throw e;
    }
    return true;
  }

  async adjust(dto: AdjustStockDto, actorId?: string) {
    if ((dto.delta == null) === (dto.newStock == null)) {
      throw new BadRequestException('فقط یکی از «تغییر» (delta) یا «موجودی جدید» (newStock) را بفرستید');
    }
    const type = (dto.type ?? 'ADJUSTMENT') as StockMovementType;
    return this.prisma.$transaction(async (tx) => {
      const line = await this.resolveLine(tx, dto.productId, dto.variantId);
      const delta = dto.delta ?? (dto.newStock as number) - line.current;
      if (type === 'DAMAGE' && delta > 0) throw new BadRequestException('ضایعات باید کاهش موجودی باشد');
      const changed = await this.move(tx, line, delta, type, dto.note, actorId);
      return { productId: line.productId, variantId: line.variantId, delta: changed ? delta : 0, stock: line.current + (changed ? delta : 0) };
    });
  }

  async count(dto: StockCountDto, actorId?: string) {
    const seen = new Set<string>();
    for (const l of dto.lines) {
      const k = `${l.productId}:${l.variantId ?? ''}`;
      if (seen.has(k)) throw new BadRequestException('یک کالا بیش از یک‌بار در لیست شمارش آمده است');
      seen.add(k);
    }
    return this.prisma.$transaction(async (tx) => {
      const result: { productId: string; variantId: string | null; before: number; after: number }[] = [];
      for (const l of dto.lines) {
        const line = await this.resolveLine(tx, l.productId, l.variantId);
        const delta = l.counted - line.current;
        await this.move(tx, line, delta, 'COUNT', dto.note, actorId);
        result.push({ productId: line.productId, variantId: line.variantId, before: line.current, after: l.counted });
      }
      return { counted: result.length, changed: result.filter((r) => r.before !== r.after).length, lines: result };
    });
  }

  // ───────────── بهای تمام‌شده و آستانه ─────────────

  async updateProduct(productId: string, dto: UpdateItemCostDto) {
    const p = await this.prisma.scoped.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true } });
    if (!p) throw new NotFoundException('محصول پیدا نشد');
    const data: Prisma.ProductUpdateInput = {};
    if (dto.costPrice !== undefined) data.costPrice = dto.costPrice;
    if (dto.lowStockThreshold !== undefined) data.lowStockThreshold = dto.lowStockThreshold;
    // updatedAt عمداً لمس نمی‌شود؛ ولی @updatedAt خودکار است و ترب هم فقط یک بازخوانی می‌کند
    await this.prisma.scoped.product.update({ where: { id: productId }, data });
    return { ok: true };
  }

  async updateVariantCost(variantId: string, costPrice: number | null | undefined) {
    const v = await this.prisma.productVariant.findFirst({
      where: { id: variantId, product: { tenantId: this.tenantId, deletedAt: null } },
      select: { id: true },
    });
    if (!v) throw new NotFoundException('تنوع پیدا نشد');
    await this.prisma.productVariant.update({ where: { id: variantId }, data: { costPrice: costPrice ?? null } });
    return { ok: true };
  }
}
