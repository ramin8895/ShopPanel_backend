import { InvoiceLine, InvoiceTotals } from './invoice.types';

export interface BuilderItem {
  title: string;
  variantName?: string | null;
  sku?: string | null;
  quantity: number;
  /** قیمت واحد پرداختی (بعد از رویداد فروش) */
  unitPrice: number;
  /** قیمت واحد قبل از رویداد (null = بدون رویداد) */
  listPrice?: number | null;
}

export interface BuilderOrder {
  discountAmount: number; // کد تخفیف
  taxAmount: number;
  shippingCost: number;
  shippingMethodName?: string | null;
  /** پس‌کرایه: هزینه‌ی ارسال هنگام تحویل جدا گرفته می‌شود */
  shippingOnDelivery?: boolean;
  pointsUsed: number;
  totalAmount: number;
  couponCode?: string | null;
}

/**
 * تقسیم یک مبلغ صحیح بین ردیف‌ها به نسبت وزن‌ها، طوری که جمع دقیقاً برابر
 * total شود (روش بزرگ‌ترین باقیمانده). بدون این، گرد کردن جداگانه‌ی هر ردیف
 * جمع فاکتور را یکی‌دو تومان با مبلغ سفارش ناهمخوان می‌کرد.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const floors = raw.map(Math.floor);
  let rest = total - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (rest <= 0) break;
    floors[i] += 1;
    rest -= 1;
  }
  return floors;
}

export function buildInvoice(
  items: BuilderItem[],
  order: BuilderOrder,
): { lines: InvoiceLine[]; totals: InvoiceTotals } {
  const afterCampaign = items.map((it) => it.unitPrice * it.quantity);
  const couponShares = allocate(Math.round(order.discountAmount), afterCampaign);
  const nets = afterCampaign.map((v, i) => v - couponShares[i]);
  const taxes = allocate(Math.round(order.taxAmount), nets);

  const lines: InvoiceLine[] = items.map((it, i) => {
    const unit = it.listPrice != null && it.listPrice > it.unitPrice ? it.listPrice : it.unitPrice;
    const gross = unit * it.quantity;
    const campaignDiscount = gross - afterCampaign[i];
    const discount = campaignDiscount + couponShares[i];
    const net = gross - discount;
    return {
      row: i + 1,
      title: it.title,
      variant: it.variantName ?? null,
      sku: it.sku ?? null,
      quantity: it.quantity,
      unitPrice: unit,
      gross,
      discount,
      net,
      tax: taxes[i],
      total: net + taxes[i],
    };
  });

  const sum = (k: keyof InvoiceLine) =>
    lines.reduce((s, l) => s + (l[k] as number), 0);
  const net = sum('net');
  const taxBase = Math.max(0, afterCampaign.reduce((a, b) => a + b, 0) - order.discountAmount);
  const totals: InvoiceTotals = {
    gross: sum('gross'),
    discount: sum('discount'),
    net,
    tax: sum('tax'),
    taxPercent: taxBase > 0 ? Math.round((order.taxAmount / taxBase) * 100) : 0,
    shipping: Math.round(order.shippingCost),
    shippingName: order.shippingMethodName ?? null,
    shippingOnDelivery: !!order.shippingOnDelivery,
    points: Math.round(order.pointsUsed),
    payable: 0,
    couponCode: order.couponCode ?? null,
  };
  totals.payable = totals.net + totals.tax + totals.shipping - totals.points;
  return { lines, totals };
}
