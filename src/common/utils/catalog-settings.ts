/**
 * «نحوه‌ی کار فروشگاه» (StoreSettings.catalogSettings).
 *
 * هدف: هر فروشگاه فقط گزینه‌هایی را ببیند که به کارش می‌خورد. فروشگاهی که
 * فقط کالای فیزیکی می‌فروشد فرم محصول و صفحه‌ی محصولش دست نمی‌خورد؛ فروشنده‌ی
 * رزین «ساخت سفارشی» را روشن می‌کند و اگر همه‌ی کارهایش سفارشی است، لازم
 * نیست برای تک‌تک محصولات تیک بزند (customByDefault).
 */
export interface CatalogSettings {
  /** کالای فیزیکی (ارسال پستی) */
  physical: boolean;
  /** فایل دانلودی */
  digital: boolean;
  /** ساخت سفارشی: مشتری بعد از پرداخت طرح/عکس خودش را آپلود می‌کند */
  custom: boolean;
  /** همه‌ی محصولات سفارشی‌اند مگر در فرم محصول خاموش شود */
  customByDefault: boolean;
  /** متن راهنمای صفحه‌ی آپلود (برای همه‌ی محصولات؛ هر محصول می‌تواند بازنویسی کند) */
  customInstructions: string;
  /** حداکثر فایل برای هر قلم */
  customMaxFiles: number;
  /** زمان آماده‌سازی به روز کاری (null = نمایش داده نشود) */
  customLeadDays: number | null;
  /** «جهت قیمت تماس بگیرید» برای محصولاتی که قیمت ثابت ندارند */
  priceOnRequest: boolean;
  /** متن جای قیمت */
  priceOnRequestLabel: string;
  /** راه تماس برای استعلام */
  priceOnRequestChannel: 'phone' | 'whatsapp' | 'chat';
}

export const DEFAULT_CUSTOM_INSTRUCTIONS =
  'عکس یا طرح موردنظرتان را با بهترین کیفیت آپلود کنید. اگر توضیحی (اندازه، رنگ، متن روی کار) دارید در کادر توضیحات بنویسید.';

export const DEFAULT_CATALOG_SETTINGS: CatalogSettings = {
  physical: true,
  digital: false,
  custom: false,
  customByDefault: false,
  customInstructions: DEFAULT_CUSTOM_INSTRUCTIONS,
  customMaxFiles: 3,
  customLeadDays: null,
  priceOnRequest: false,
  priceOnRequestLabel: 'جهت استعلام قیمت تماس بگیرید',
  priceOnRequestChannel: 'phone',
};

const str = (v: unknown, max: number, d: string) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d;
const int = (v: unknown, min: number, max: number): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

export function normalizeCatalogSettings(raw: unknown): CatalogSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_CATALOG_SETTINGS;
  const bool = (k: keyof CatalogSettings) => (v[k] === undefined ? (d[k] as boolean) : !!v[k]);
  const out: CatalogSettings = {
    physical: bool('physical'),
    digital: bool('digital'),
    custom: bool('custom'),
    customByDefault: bool('customByDefault'),
    customInstructions: str(v.customInstructions, 600, d.customInstructions),
    customMaxFiles: int(v.customMaxFiles, 1, 10) ?? d.customMaxFiles,
    customLeadDays: int(v.customLeadDays, 1, 90),
    priceOnRequest: bool('priceOnRequest'),
    priceOnRequestLabel: str(v.priceOnRequestLabel, 80, d.priceOnRequestLabel),
    priceOnRequestChannel: (['phone', 'whatsapp', 'chat'] as const).includes(v.priceOnRequestChannel as any)
      ? (v.priceOnRequestChannel as CatalogSettings['priceOnRequestChannel'])
      : d.priceOnRequestChannel,
  };
  // فروشگاه بدون هیچ نوع کالایی بی‌معناست
  if (!out.physical && !out.digital && !out.custom) out.physical = true;
  return out;
}

/** آیا این محصول (با تنظیم فروشگاه) ساخت سفارشی است؟ */
export function isCustomProduct(p: { customOrder?: boolean | null }, c: CatalogSettings) {
  return c.custom && (p.customOrder ?? c.customByDefault);
}

/** آیا قیمت این محصول با تماس است؟ */
export function isPriceOnRequest(p: { priceOnRequest?: boolean | null }, c: CatalogSettings) {
  return c.priceOnRequest && !!p.priceOnRequest;
}
