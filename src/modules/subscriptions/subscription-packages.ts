// بسته‌های اشتراک پنل فروشنده (مبتنی بر مدت).
// قیمت پایه ماهانه؛ بسته‌های بلندمدت تخفیف می‌گیرند.

export interface SubscriptionPackage {
  months: number;
  price: number; // قیمت نهایی با تخفیف (تومان)
  originalPrice: number; // قیمت بدون تخفیف (months × پایه)
  discountPercent: number;
}

export const BASE_MONTHLY_PRICE = 800_000;

// درصد تخفیف هر مدت
const DISCOUNTS: Record<number, number> = { 1: 0, 3: 10, 6: 15, 12: 20 };

export const SUBSCRIPTION_PACKAGES: SubscriptionPackage[] = [1, 3, 6, 12].map(
  (months) => {
    const originalPrice = months * BASE_MONTHLY_PRICE;
    const discountPercent = DISCOUNTS[months] ?? 0;
    const price = Math.round((originalPrice * (100 - discountPercent)) / 100);
    return { months, price, originalPrice, discountPercent };
  },
);

export function findPackage(months: number): SubscriptionPackage | undefined {
  return SUBSCRIPTION_PACKAGES.find((p) => p.months === months);
}
