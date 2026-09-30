import { Prisma } from '@prisma/client';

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
 */
export async function applyStock(
  tx: Prisma.TransactionClient,
  lines: StockLine[],
  direction: 'decrement' | 'increment',
  opts: { strict?: boolean } = {},
): Promise<void> {
  for (const li of lines) {
    const op = { [direction]: li.quantity };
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
      await tx.product.updateMany({
        where: { id: li.productId },
        data: { updatedAt: new Date() },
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
    }
  }
}
