/** ابزارهای عمومی فارسی/ایرانی: ارقام، اعتبارسنجی شناسه‌ها، عدد به حروف، تاریخ شمسی */

/** ارقام فارسی/عربی → انگلیسی */
export function toEnDigits(v: unknown): string {
  return String(v ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

/** فقط رقم‌ها (بعد از تبدیل ارقام فارسی) */
export function digitsOnly(v: unknown): string {
  return toEnDigits(v).replace(/\D/g, '');
}

/**
 * کد ملی ۱۰ رقمی اشخاص حقیقی (الگوریتم رقم کنترل سازمان ثبت احوال).
 * کدهایی با همه‌ی ارقام یکسان (مثل ۱۱۱۱۱۱۱۱۱۱) نامعتبرند.
 */
export function isValidNationalCode(raw: unknown): boolean {
  const code = digitsOnly(raw);
  if (!/^\d{10}$/.test(code)) return false;
  if (/^(\d)\1{9}$/.test(code)) return false;
  const check = Number(code[9]);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(code[i]) * (10 - i);
  const r = sum % 11;
  return r < 2 ? check === r : check === 11 - r;
}

/** شناسه‌ی ملی اشخاص حقوقی: فقط ساختار ۱۱ رقمی بررسی می‌شود */
export function isValidLegalNationalId(raw: unknown): boolean {
  return /^\d{11}$/.test(digitsOnly(raw));
}

/** کدپستی ۱۰ رقمی */
export function isValidPostalCode(raw: unknown): boolean {
  return /^\d{10}$/.test(digitsOnly(raw));
}

/** کد اقتصادی: ۱۰ تا ۱۴ رقم (قالب‌های قدیم و جدید) */
export function isValidEconomicCode(raw: unknown): boolean {
  return /^\d{10,14}$/.test(digitsOnly(raw));
}

// ───────────── عدد به حروف فارسی ─────────────

const ONES = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
const TEENS = [
  'ده',
  'یازده',
  'دوازده',
  'سیزده',
  'چهارده',
  'پانزده',
  'شانزده',
  'هفده',
  'هجده',
  'نوزده',
];
const TENS = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
const HUNDREDS = [
  '',
  'یکصد',
  'دویست',
  'سیصد',
  'چهارصد',
  'پانصد',
  'ششصد',
  'هفتصد',
  'هشتصد',
  'نهصد',
];
const SCALES = ['', 'هزار', 'میلیون', 'میلیارد', 'هزار میلیارد'];

function threeDigits(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (rest >= 10 && rest < 20) parts.push(TEENS[rest - 10]);
  else {
    const t = Math.floor(rest / 10);
    const o = rest % 10;
    if (t) parts.push(TENS[t]);
    if (o) parts.push(ONES[o]);
  }
  return parts.join(' و ');
}

/** عدد صحیح نامنفی به حروف فارسی؛ مثلا ۱۲۵۰۰۰ → «یکصد و بیست و پنج هزار» */
export function numberToPersianWords(value: number): string {
  let n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return 'صفر';
  const groups: string[] = [];
  let scale = 0;
  while (n > 0 && scale < SCALES.length) {
    const chunk = n % 1000;
    if (chunk) {
      const words = threeDigits(chunk);
      groups.unshift(SCALES[scale] ? `${words} ${SCALES[scale]}` : words);
    }
    n = Math.floor(n / 1000);
    scale++;
  }
  return groups.join(' و ');
}

// ───────────── تاریخ ─────────────

/** تاریخ شمسی کوتاه، مثلا ۱۴۰۵/۰۷/۰۹ */
export function jalaliDate(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Tehran',
  }).format(date);
}

/** جداکننده‌ی هزارگان با ارقام فارسی */
export function faNumber(n: number | string): string {
  return Math.round(Number(n) || 0).toLocaleString('fa-IR');
}
