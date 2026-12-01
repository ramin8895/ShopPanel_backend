/**
 * شرکت ارسال و رهگیری مرسوله — تنها منبع لینک‌ها؛ پنل، فروشگاه و پیامک از همین استفاده می‌کنند.
 *
 * فاز ۱: بدون اتصال API. پست لینک مستقیم با کد دارد؛ برای تیپاکس لینکِ کددار
 * شناخته‌شده‌ای نیست و مشتری کد را در صفحه‌ی رهگیری وارد می‌کند.
 */
export const SHIPPING_CARRIERS = ['POST', 'TIPAX', 'COURIER', 'OTHER'] as const;
export type ShippingCarrier = (typeof SHIPPING_CARRIERS)[number];

const LABELS: Record<ShippingCarrier, string> = {
  POST: 'پست',
  TIPAX: 'تیپاکس',
  COURIER: 'پیک',
  OTHER: 'شرکت حمل',
};

const POST_TRACKING_URL = 'https://tracking.post.ir/';
const TIPAX_TRACKING_URL = 'https://tipaxco.com/tracking';

const isCarrier = (v: unknown): v is ShippingCarrier =>
  (SHIPPING_CARRIERS as readonly string[]).includes(v as string);

/** برای روش‌ها و سفارش‌های قدیمی که شرکت ارسال ندارند، از روی اسم روش حدس زده می‌شود */
export function guessCarrier(name?: string | null): ShippingCarrier | null {
  if (!name) return null;
  const n = name.replace(/ي/g, 'ی').replace(/ك/g, 'ک').toLowerCase();
  if (/تیپاکس|تی پاکس|tipax/.test(n)) return 'TIPAX';
  if (/پیک|موتور/.test(n)) return 'COURIER';
  if (/پست|پیشتاز|سفارشی پستی|\bpost\b/.test(n)) return 'POST';
  return null;
}

/** ارقام فارسی/عربی → لاتین، حذف فاصله و نویسه‌های نامرئی (کد معمولاً کپی‌پیست می‌شود) */
export function normalizeTrackingCode(raw: string): string {
  return raw
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\s​-‏‪-‮⁦-⁩]/g, '');
}

export interface ShipmentInfo {
  carrier: ShippingCarrier | null;
  carrierLabel: string | null;
  trackingCode: string | null;
  /** صفحه‌ی رسمی رهگیری؛ فقط وقتی کد ثبت شده و شرکت آن را می‌شناسیم */
  trackingUrl: string | null;
  /** true: کد داخل لینک است · false: مشتری باید کد را در سایت وارد کند */
  codeInUrl: boolean;
}

export function shipmentInfo(order: {
  shippingCarrier?: string | null;
  shippingMethodName?: string | null;
  trackingCode?: string | null;
}): ShipmentInfo {
  const carrier = isCarrier(order.shippingCarrier)
    ? order.shippingCarrier
    : guessCarrier(order.shippingMethodName);
  const code = order.trackingCode ? normalizeTrackingCode(order.trackingCode) || null : null;

  let trackingUrl: string | null = null;
  let codeInUrl = false;
  if (code && carrier === 'POST') {
    codeInUrl = /^\d+$/.test(code);
    trackingUrl = codeInUrl ? `${POST_TRACKING_URL}?id=${code}` : POST_TRACKING_URL;
  } else if (code && carrier === 'TIPAX') {
    trackingUrl = TIPAX_TRACKING_URL;
  }

  return {
    carrier,
    carrierLabel: carrier ? LABELS[carrier] : null,
    trackingCode: code,
    trackingUrl,
    codeInUrl,
  };
}

/** خطوط رهگیری برای پیامک مشتری */
export function shipmentSmsLines(s: ShipmentInfo): string {
  if (!s.trackingCode) return '';
  let out = '';
  if (s.carrier && s.carrier !== 'OTHER') out += `\nارسال با ${s.carrierLabel}`;
  out += `\nکد رهگیری: ${s.trackingCode}`;
  if (s.trackingUrl) out += `\nرهگیری:\n${s.trackingUrl}`;
  return out;
}
