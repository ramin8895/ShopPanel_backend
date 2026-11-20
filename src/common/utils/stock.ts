import { Prisma, StockMovementType } from '@prisma/client';

export interface StockLine {
  productId: string;
  variantId: string | null;
  quantity: number;
}

export class OutOfStockError extends Error {
  constructor(public readonly line: StockLine) {
    super('insufficient stock');
  }
}

/** توضیحات دفتر حرکت موجودی (StockMovement) برای هر خط */
export interface StockMovementMeta {
  /** پیش‌فرض: کسر → SALE ، افزایش → SALE_CANCEL (همه‌ی مسیرهای سفارش) */
  type?: StockMovementType;
  orderId?: string | null;
  purchaseId?: string | null;
  note?: string | null;
  actorId?: string | null;
  /** بهای واحد (برای ورود از خرید) */
  unitCost?: number | null;
}

/**
 * کسر/برگرداندن موجودی اقلام سفارش داخل یک تراکنش.
 *
 * - اقلام دارای تنوع روی همان تنوع اعمال می‌شوند (نه محصول مادر).
 * - در حالت strict، کسر فقط وقتی انجام می‌شود که موجودی کافی باشد (شرط اتمیک
 *   stock >= qty)؛ وگرنه OutOfStockError و کل تراکنش rollback می‌شود.
 *   برای درگاه‌هایی که پول را قبل از کسر موجودی گرفته‌اند لازم است تا بتوان
 *   پرداخت را revert کرد نه اینکه موجودی منفی شود.
 * - updatedAt محصول لمس می‌شود تا ترب (date_updated_desc) تغییر موجودیِ
 *   تنوع را هم ببیند.
 * - هر تغییر موفق یک ردیف در دفتر حرکت موجودی (StockMovement) می‌گذارد؛
 *   همین تراکنش است، پس اگر rollback شود ردیفش هم برمی‌گردد.
 */
export async function applyStock(
  tx: Prisma.TransactionClient,
  lines: StockLine[],
  direction: 'decrement' | 'increment',
  opts: { strict?: boolean } & StockMovementMeta = {},
): Promise<void> {
  // کالای فایلی موجودی ندارد (تمام‌شدنی نیست) → کسر/برگشت نمی‌خورد
  const ids = Array.from(new Set(lines.map((l) => l.productId)));
  const meta = new Map<string, { isDigital: boolean; tenantId: string }>(
    ids.length
      ? (
          await tx.product.findMany({
            where: { id: { in: ids } },
            select: { id: true, isDigital: true, tenantId: true },
          })
        ).map((p) => [p.id, { isDigital: p.isDigital, tenantId: p.tenantId }] as const)
      : [],
  );
  const type: StockMovementType =
    opts.type ?? (direction === 'decrement' ? 'SALE' : 'SALE_CANCEL');

  for (const li of lines) {
    const info = meta.get(li.productId);
    if (info?.isDigital) continue;
    const op = { [direction]: li.quantity };
    let applied = false;
    if (li.variantId) {
      const res = await tx.productVariant.updateMany({
        where: {
          id: li.variantId,
          ...(opts.strict && direction === 'decrement'
            ? { stock: { gte: li.quantity } }
            : {}),
        },
        data: { stock: op },
      });
      if (opts.strict && direction === 'decrement' && res.count === 0) {
        throw new OutOfStockError(li);
      }
      applied = res.count > 0;
      // موجودی محصولِ دارای تنوع = جمع موجودی تنوع‌ها (فهرست‌ها، کارت محصول،
      // فیلتر «فقط موجود» و ترب از همین می‌خوانند) → هم‌گام کسر/اضافه می‌شود.
      // updatedAt هم لمس می‌شود تا ترب (date_updated_desc) تغییر را ببیند.
      // شرط موجودی روی خود تنوع است (بالا)؛ جمع، تابعی از تنوع‌هاست.
      await tx.product.updateMany({
        where: { id: li.productId },
        data: { stock: op, updatedAt: new Date() },
      });
    } else {
      const res = await tx.product.updateMany({
        where: {
          id: li.productId,
          ...(opts.strict && direction === 'decrement'
            ? { stock: { gte: li.quantity } }
            : {}),
        },
        data: { stock: op },
      });
      if (opts.strict && direction === 'decrement' && res.count === 0) {
        throw new OutOfStockError(li);
      }
      applied = res.count > 0;
    }

    if (applied && info) {
      // ردیف قفل‌شده‌ی همین تراکنش است، پس مقدار بعد از به‌روزرسانی دقیق است
      const after = li.variantId
        ? (await tx.productVariant.findUnique({ where: { id: li.variantId }, select: { stock: true } }))?.stock
        : (await tx.product.findUnique({ where: { id: li.productId }, select: { stock: true } }))?.stock;
      const delta = direction === 'decrement' ? -li.quantity : li.quantity;
      await tx.stockMovement.create({
        data: {
          tenantId: info.tenantId,
          productId: li.productId,
          variantId: li.variantId,
          type,
          quantity: delta,
          stockAfter: after ?? null,
          stockBefore: after == null ? null : after - delta,
          unitCost: opts.unitCost ?? null,
          orderId: opts.orderId ?? null,
          purchaseId: opts.purchaseId ?? null,
          note: opts.note ?? null,
          actorId: opts.actorId ?? null,
        },
      });
    }
  }
}

/**
 * موجودی محصولِ دارای تنوع را برابر جمع موجودی تنوع‌های فعال می‌کند.
 * محصول بدون تنوع دست نمی‌خورد. بعد از هر ذخیره‌ی تنوع‌ها صدا زده می‌شود.
 */
export async function syncVariantStock(tx: Prisma.TransactionClient, productId: string): Promise<void> {
  const agg = await tx.productVariant.aggregate({
    where: { productId, isActive: true },
    _sum: { stock: true },
    _count: { _all: true },
  });
  if (!agg._count._all) return;
  await tx.product.updateMany({
    where: { id: productId, isDigital: false },
    data: { stock: Math.max(0, agg._sum.stock ?? 0) },
  });
}

type TxRunner = {
  $transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T>;
};

/**
 * سفارش آنلاینِ پرداخت‌نشده را ناموفق/لغو می‌کند و اگر موجودی‌اش رزرو شده بود
 * (stockApplied) آزادش می‌کند — دقیقاً یک بار، با شرط اتمیک روی stockApplied.
 * برای: انصراف/شکست در درگاه، سفارش رهاشده (cron)، خطای ساخت لینک پرداخت.
 * سفارش پرداخت‌شده (SUCCESS) هرگز دست نمی‌خورد.
 * @returns true اگر موجودی آزاد شد
 */
export async function failUnpaidOrder(db: TxRunner, orderId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const released = await tx.order.updateMany({
      where: { id: orderId, paymentStatus: { not: 'SUCCESS' }, stockApplied: true },
      data: { paymentStatus: 'FAILED', status: 'CANCELLED', stockApplied: false },
    });
    if (released.count) {
      const items = await tx.orderItem.findMany({
        where: { orderId },
        select: { productId: true, variantId: true, quantity: true },
      });
      await applyStock(tx, items, 'increment', { orderId });
      return true;
    }
    await tx.order.updateMany({
      where: { id: orderId, paymentStatus: 'PENDING' },
      data: { paymentStatus: 'FAILED', status: 'CANCELLED' },
    });
    return false;
  });
}
