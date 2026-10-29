/**
 * توابع خالص (بدون DB) برای آمار بازدید: تشخیص ربات/دستگاه، دسته‌بندی منبع ورود،
 * طبقه‌بندی مسیر صفحه، و ساخت بازه‌های زمانی به وقت تهران.
 */

// ───────────── ربات‌ها ─────────────

const BOT_RE =
  /bot|crawl|spider|slurp|facebookexternalhit|bingpreview|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|python-requests|curl\/|wget|httpclient|go-http|axios|node-fetch|java\/|scrapy|phantomjs|puppeteer|playwright/i;

/** UA خالی یا شبیه ربات/ابزار خودکار → بازدید ثبت نمی‌شود */
export function isBotUserAgent(ua?: string | null): boolean {
  if (!ua || ua.length < 10) return true;
  return BOT_RE.test(ua);
}

export type Device = 'mobile' | 'tablet' | 'desktop';

export function detectDevice(ua?: string | null): Device {
  const s = ua ?? '';
  if (/ipad|tablet|(android(?!.*mobile))/i.test(s)) return 'tablet';
  if (/mobi|iphone|ipod|android/i.test(s)) return 'mobile';
  return 'desktop';
}

// ───────────── طبقه‌بندی مسیر ─────────────

export type PageKind = 'HOME' | 'PRODUCT' | 'CATEGORY' | 'BLOG' | 'PAGE' | 'OTHER';

export interface ClassifiedPath {
  path: string;
  kind: PageKind;
  slug?: string;
}

/** مسیرهایی که اصلاً بازدید محسوب نمی‌شوند (بازگشت از درگاه، API داخلی، …) */
const SKIP_PREFIXES = ['/payment', '/torob_api', '/_next', '/api'];

export function classifyPath(raw: string): ClassifiedPath | null {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > 300) return null;
  let path = raw.split('?')[0].split('#')[0].replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  if (SKIP_PREFIXES.some((p) => path === p || path.startsWith(p + '/'))) return null;

  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    /* همان خام */
  }
  const seg = decoded.split('/').filter(Boolean);
  if (seg.length === 0) return { path: '/', kind: 'HOME' };
  if (seg[0] === 'product' && seg[1]) return { path: decoded, kind: 'PRODUCT', slug: seg[1] };
  if (seg[0] === 'category' && seg[1]) return { path: decoded, kind: 'CATEGORY', slug: seg[1] };
  if (seg[0] === 'blog') return { path: decoded, kind: 'BLOG' };
  if (seg[0] === 'page' && seg[1]) return { path: decoded, kind: 'PAGE' };
  return { path: decoded, kind: 'OTHER' };
}

// ───────────── منبع ورود ─────────────

export type TrafficSource = 'direct' | 'search' | 'social' | 'compare' | 'ads' | 'referral';

const SEARCH = ['google.', 'bing.', 'yahoo.', 'duckduckgo.', 'yandex.', 'ecosia.', 'baidu.', 'search.brave', 'googlequicksearchbox'];
const SOCIAL = [
  'instagram', 'facebook', 'fb.com', 'fb.me', 't.co', 'twitter.', 'x.com', 't.me', 'telegram', 'whatsapp', 'wa.me',
  'linkedin', 'lnkd.in', 'pinterest', 'youtube', 'youtu.be', 'aparat', 'rubika', 'eitaa', 'bale.ai', 'ble.ir', 'gap.im', 'sapp.ir', 'tiktok',
];
const COMPARE = ['torob.com', 'emalls.ir', 'pricena', 'zarebin'];
const PAID_MEDIUM = /^(cpc|ppc|paid|paidsocial|paid_social|display|ads?|banner)$/i;

const hostOf = (referrer?: string | null): string => {
  if (!referrer) return '';
  try {
    return new URL(referrer).host.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

/**
 * منبع «ورود» یک نشست.
 * @param referrer document.referrer (فقط برای صفحه‌ی ورود)
 * @param qs  پارامترهای کوئری مهم (utm_*، gclid) به‌صورت رشته‌ی کوئری
 * @param storeHost  دامنه‌ی خود فروشگاه (ارجاع از خودِ سایت = مستقیم)
 */
export function classifySource(
  referrer: string | null | undefined,
  qs: string | null | undefined,
  storeHost: string,
): { source: TrafficSource; referrerHost: string | null } {
  const q = new URLSearchParams(qs ?? '');
  const host = hostOf(referrer);
  const store = storeHost.toLowerCase().split(':')[0].replace(/^www\./, '');

  if (q.get('gclid') || PAID_MEDIUM.test(q.get('utm_medium') ?? '')) {
    return { source: 'ads', referrerHost: host || null };
  }
  const utmSource = (q.get('utm_source') ?? '').toLowerCase();
  const probe = `${host} ${utmSource}`;
  if (!host && !utmSource) return { source: 'direct', referrerHost: null };
  if (host && (host === store || host.endsWith('.' + store))) return { source: 'direct', referrerHost: null };

  if (COMPARE.some((k) => probe.includes(k))) return { source: 'compare', referrerHost: host || utmSource };
  if (SEARCH.some((k) => probe.includes(k))) return { source: 'search', referrerHost: host || utmSource };
  if (SOCIAL.some((k) => probe.includes(k))) return { source: 'social', referrerHost: host || utmSource };
  return { source: 'referral', referrerHost: host || utmSource || null };
}

// ───────────── بازه‌ی زمانی به وقت تهران ─────────────
// ایران از ۱۴۰۱ ساعت تابستانی ندارد؛ آفست ثابت +۳:۳۰.

const TEHRAN_OFFSET_MS = (3 * 60 + 30) * 60_000;
const DAY_MS = 86_400_000;

export const RANGE_DAYS = { today: 1, '7d': 7, '30d': 30, '90d': 90, '365d': 365 } as const;
export type RangeKey = keyof typeof RANGE_DAYS;

export function parseRange(v?: string): RangeKey {
  return v && v in RANGE_DAYS ? (v as RangeKey) : '30d';
}

/** نیمه‌شب تهرانِ روز «now» به‌صورت لحظه‌ی UTC */
export function tehranMidnight(now = new Date()): Date {
  const local = now.getTime() + TEHRAN_OFFSET_MS;
  return new Date(local - (((local % DAY_MS) + DAY_MS) % DAY_MS) - TEHRAN_OFFSET_MS);
}

export interface Period {
  days: number;
  from: Date; // شروع (شامل)
  to: Date; // پایان (غیرشامل) = فردا ۰۰:۰۰ تهران
  prevFrom: Date;
  prevTo: Date; // = from
}

export function buildPeriod(range: RangeKey, now = new Date()): Period {
  const days = RANGE_DAYS[range];
  const today = tehranMidnight(now);
  const to = new Date(today.getTime() + DAY_MS);
  const from = new Date(to.getTime() - days * DAY_MS);
  return { days, from, to, prevFrom: new Date(from.getTime() - days * DAY_MS), prevTo: from };
}

/** کلید روزِ تهرانی (YYYY-MM-DD) برای روز i‌ام بازه */
export function dayKey(from: Date, i: number): string {
  return new Date(from.getTime() + i * DAY_MS + TEHRAN_OFFSET_MS).toISOString().slice(0, 10);
}

/** سری پیوسته‌ی روزانه؛ روزهای بدون بازدید = صفر */
export function fillDays<T extends { views: number; visitors: number }>(
  rows: ({ day: string } & T)[],
  period: Pick<Period, 'from' | 'days'>,
): { day: string; views: number; visitors: number }[] {
  const map = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: period.days }, (_, i) => {
    const day = dayKey(period.from, i);
    const r = map.get(day);
    return { day, views: r?.views ?? 0, visitors: r?.visitors ?? 0 };
  });
}

/** درصد تغییر نسبت به دوره‌ی قبل؛ null وقتی مبنا صفر است (تغییر قابل‌تعریف نیست) */
export function pctChange(cur: number, prev: number): number | null {
  if (!prev) return cur ? null : 0;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}
