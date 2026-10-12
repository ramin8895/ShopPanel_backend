import { BadRequestException } from '@nestjs/common';
import {
  digitsOnly,
  isValidEconomicCode,
  isValidLegalNationalId,
  isValidNationalCode,
  isValidPostalCode,
} from './iran';

/** تنظیمات فاکتور فروشگاه (StoreSettings.invoiceSettings) */
export interface InvoiceSettings {
  /** مشتری بتواند هنگام پرداخت/بعد از خرید فاکتور رسمی درخواست کند */
  formalEnabled: boolean;
  /** فاکتور غیررسمی (رسید فروش) برای مشتری قابل دانلود باشد */
  informalEnabled: boolean;
  /** درخواست بعد از خرید تا چند روز مجاز است (۰ = فقط هنگام پرداخت) */
  requestWindowDays: number;
  /** صدور خودکار فاکتور رسمی به‌محض قطعی شدن سفارشی که درخواست داشته */
  autoIssue: boolean;
  sellerType: 'INDIVIDUAL' | 'COMPANY';
  legalName: string;
  economicCode?: string;
  /** شناسه‌ی ملی (حقوقی) یا کد ملی (حقیقی) */
  nationalId?: string;
  registrationNumber?: string;
  address?: string;
  postalCode?: string;
  phone?: string;
  sealImageUrl?: string;
  /** پیشوند نمایشی شماره، مثلا «NX-» */
  numberPrefix?: string;
  /** شماره‌ی شروع (اگر قبلاً دفتر فاکتور داشته‌اند) */
  startNumber?: number;
  /** واحد مبالغ فاکتور رسمی */
  currency: 'RIAL' | 'TOMAN';
  /** یادداشت پای فاکتور */
  footerNote?: string;
}

export const DEFAULT_INVOICE_SETTINGS: InvoiceSettings = {
  formalEnabled: false,
  informalEnabled: true,
  requestWindowDays: 30,
  autoIssue: false,
  sellerType: 'COMPANY',
  legalName: '',
  currency: 'RIAL',
  numberPrefix: '',
  startNumber: 1,
};

export function readInvoiceSettings(raw: unknown): InvoiceSettings {
  const v = raw && typeof raw === 'object' ? (raw as Partial<InvoiceSettings>) : {};
  return { ...DEFAULT_INVOICE_SETTINGS, ...v };
}

/** مشخصات خریدار برای فاکتور رسمی (Order.invoiceRequest / Invoice.buyer) */
export interface InvoiceBuyer {
  type: 'INDIVIDUAL' | 'COMPANY';
  /** حقیقی: نام و نام خانوادگی — حقوقی: نام شرکت */
  name: string;
  /** حقیقی: کد ملی ۱۰ رقمی */
  nationalCode?: string;
  /** حقوقی: شناسه‌ی ملی ۱۱ رقمی */
  nationalId?: string;
  economicCode?: string;
  registrationNumber?: string;
  phone?: string;
  postalCode: string;
  address: string;
  province?: string;
  city?: string;
}

export interface InvoiceRequest extends InvoiceBuyer {
  requestedAt: string;
  source: 'CHECKOUT' | 'ACCOUNT' | 'SELLER';
}

const trim = (v: unknown, max = 300) =>
  typeof v === 'string' ? v.trim().slice(0, max) : undefined;

/**
 * اعتبارسنجی و نرمال‌سازی مشخصات خریدار. پیام‌های خطا فارسی‌اند چون
 * مستقیم زیر فرم پرداخت نمایش داده می‌شوند.
 */
export function cleanBuyer(input: any): InvoiceBuyer {
  if (!input || typeof input !== 'object') {
    throw new BadRequestException('مشخصات فاکتور رسمی ارسال نشده است');
  }
  const type = input.type === 'COMPANY' ? 'COMPANY' : 'INDIVIDUAL';
  const name = trim(input.name, 150);
  if (!name || name.length < 2) {
    throw new BadRequestException(
      type === 'COMPANY' ? 'نام شرکت را وارد کنید' : 'نام و نام خانوادگی را وارد کنید',
    );
  }
  const postalCode = digitsOnly(input.postalCode);
  if (!isValidPostalCode(postalCode)) {
    throw new BadRequestException('کدپستی فاکتور باید ۱۰ رقم باشد');
  }
  const address = trim(input.address, 400);
  if (!address || address.length < 8) {
    throw new BadRequestException('آدرس کامل برای فاکتور رسمی لازم است');
  }

  const out: InvoiceBuyer = {
    type,
    name,
    postalCode,
    address,
    phone: digitsOnly(input.phone).slice(0, 15) || undefined,
    province: trim(input.province, 60),
    city: trim(input.city, 60),
  };

  if (type === 'INDIVIDUAL') {
    const nc = digitsOnly(input.nationalCode);
    if (!isValidNationalCode(nc)) throw new BadRequestException('کد ملی معتبر نیست');
    out.nationalCode = nc;
    const eco = digitsOnly(input.economicCode);
    if (eco) {
      if (!isValidEconomicCode(eco)) throw new BadRequestException('کد اقتصادی معتبر نیست');
      out.economicCode = eco;
    }
  } else {
    const nid = digitsOnly(input.nationalId);
    if (!isValidLegalNationalId(nid)) {
      throw new BadRequestException('شناسه‌ی ملی شرکت باید ۱۱ رقم باشد');
    }
    out.nationalId = nid;
    const eco = digitsOnly(input.economicCode);
    if (!isValidEconomicCode(eco)) {
      throw new BadRequestException('کد اقتصادی شرکت معتبر نیست');
    }
    out.economicCode = eco;
    const reg = digitsOnly(input.registrationNumber);
    if (reg) out.registrationNumber = reg.slice(0, 20);
    if (!out.phone) throw new BadRequestException('شماره تلفن شرکت لازم است');
  }
  return out;
}

/** یک ردیف فاکتور (مبالغ تومان) */
export interface InvoiceLine {
  row: number;
  title: string;
  variant?: string | null;
  sku?: string | null;
  quantity: number;
  /** قیمت واحد قبل از هر تخفیف */
  unitPrice: number;
  /** مبلغ کل = unitPrice × quantity */
  gross: number;
  /** تخفیف ردیف (رویداد فروش + سهم کد تخفیف) */
  discount: number;
  /** مبلغ پس از تخفیف */
  net: number;
  /** مالیات و عوارض ارزش افزوده‌ی ردیف */
  tax: number;
  /** جمع کل ردیف */
  total: number;
}

export interface InvoiceTotals {
  gross: number;
  discount: number;
  net: number;
  tax: number;
  taxPercent: number;
  shipping: number;
  shippingName?: string | null;
  /** پس‌کرایه (هزینه‌ی ارسال در فاکتور نیست؛ هنگام تحویل پرداخت می‌شود) */
  shippingOnDelivery?: boolean;
  /** کسر امتیاز باشگاه مشتریان (بعد از مالیات) */
  points: number;
  /** مبلغ قابل پرداخت = net + tax + shipping − points */
  payable: number;
  couponCode?: string | null;
}

/** مشخصات فروشنده در لحظه‌ی صدور (Invoice.seller) */
export interface InvoiceSeller {
  type: 'INDIVIDUAL' | 'COMPANY';
  name: string;
  storeName: string;
  economicCode?: string;
  nationalId?: string;
  registrationNumber?: string;
  address?: string;
  postalCode?: string;
  phone?: string;
  sealImageUrl?: string;
  website?: string;
}
