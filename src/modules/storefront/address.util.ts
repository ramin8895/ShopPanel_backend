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
  lat: number;
  lng: number;
}

const clean = (v?: string | null) => (v ?? '').replace(/\s+/g, ' ').trim();

/**
 * اعتبارسنجی و پاک‌سازی آدرس تحویل. همه‌ی فیلدها اجباری‌اند، از جمله موقعیت روی نقشه.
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

  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (raw.lat == null || raw.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new BadRequestException('موقعیت آدرس را روی نقشه مشخص کنید');
  }
  if (!isInIran(lat, lng)) {
    throw new BadRequestException('موقعیت انتخاب‌شده روی نقشه داخل ایران نیست');
  }

  return {
    recipientName,
    recipientPhone,
    province,
    city,
    postalCode,
    address,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
  };
}
