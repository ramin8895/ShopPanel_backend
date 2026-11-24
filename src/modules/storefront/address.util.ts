import { BadRequestException } from '@nestjs/common';

/** محدوده‌ی تقریبی جغرافیایی ایران (برای رد کردن مختصات بی‌معنی یا (0,0)) */
export const IRAN_BOUNDS = { latMin: 24.0, latMax: 40.5, lngMin: 43.5, lngMax: 63.8 };

export function toEnDigits(v?: string | null): string {
  return (v ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

export function isInIran(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= IRAN_BOUNDS.latMin &&
    lat <= IRAN_BOUNDS.latMax &&
    lng >= IRAN_BOUNDS.lngMin &&
    lng <= IRAN_BOUNDS.lngMax
  );
}

export interface RawAddress {
  recipientName?: string | null;
  recipientPhone?: string | null;
  province?: string | null;
  city?: string | null;
  postalCode?: string | null;
  address?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export interface CleanAddress {
  recipientName: string;
  recipientPhone: string;
  province: string;
  city: string;
  postalCode: string;
  address: string;
  /** موقعیت روی نقشه اختیاری است؛ اگر داده شود باید معتبر و داخل ایران باشد */
  lat: number | null;
  lng: number | null;
}

const clean = (v?: string | null) => (v ?? '').replace(/\s+/g, ' ').trim();

/**
 * اعتبارسنجی و پاک‌سازی آدرس تحویل. همه‌ی فیلدهای متنی اجباری‌اند؛ موقعیت روی نقشه اختیاری است.
 * هم برای ثبت سفارش و هم برای ذخیره‌ی آدرس مشتری استفاده می‌شود.
 */
export function normalizeAddress(raw: RawAddress): CleanAddress {
  const recipientName = clean(raw.recipientName);
  const recipientPhone = toEnDigits(raw.recipientPhone).replace(/\s/g, '');
  const province = clean(raw.province);
  const city = clean(raw.city);
  const postalCode = toEnDigits(raw.postalCode).replace(/[\s-]/g, '');
  const address = clean(raw.address);

  if (recipientName.length < 2 || recipientName.length > 80) {
    throw new BadRequestException('نام گیرنده را وارد کنید');
  }
  if (!/^09\d{9}$/.test(recipientPhone)) {
    throw new BadRequestException('شماره موبایل گیرنده معتبر نیست (مثال: 09123456789)');
  }
  if (!province) throw new BadRequestException('استان را انتخاب کنید');
  if (province.length > 60) throw new BadRequestException('نام استان معتبر نیست');
  if (city.length < 2 || city.length > 60) throw new BadRequestException('شهر را وارد کنید');
  if (!/^\d{10}$/.test(postalCode)) {
    throw new BadRequestException('کدپستی باید ۱۰ رقم باشد');
  }
  if (address.length < 10) {
    throw new BadRequestException('آدرس کامل پستی را وارد کنید (خیابان، کوچه، پلاک و واحد)');
  }
  if (address.length > 500) throw new BadRequestException('آدرس بیش از حد طولانی است');

  // موقعیت نقشه اختیاری: هیچ‌کدام = بدون موقعیت؛ یکی‌ـ‌تنها یا نامعتبر = خطا
  let lat: number | null = null;
  let lng: number | null = null;
  if (raw.lat != null || raw.lng != null) {
    const la = Number(raw.lat);
    const ln = Number(raw.lng);
    if (raw.lat == null || raw.lng == null || !Number.isFinite(la) || !Number.isFinite(ln)) {
      throw new BadRequestException('موقعیت نقشه معتبر نیست');
    }
    if (!isInIran(la, ln)) {
      throw new BadRequestException('موقعیت انتخاب‌شده روی نقشه داخل ایران نیست');
    }
    lat = Math.round(la * 1e6) / 1e6;
    lng = Math.round(ln * 1e6) / 1e6;
  }

  return {
    recipientName,
    recipientPhone,
    province,
    city,
    postalCode,
    address,
    lat,
    lng,
  };
}
