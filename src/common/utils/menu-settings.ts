/**
 * منوی سفارشی فروشگاه (Tenant.menuSettings).
 *
 * ساختار ذخیره‌شده (JSON):
 *   { header: MenuItem[], footer: { columns: FooterColumn[] }, options: {...} }
 *
 * هر آیتم می‌تواند به دسته/صفحه/محصول/لینک آزاد اشاره کند و تا ۳ سطح زیرمنو (پنل دوبخشی: اصلی ← ستون ← لینک)
 * داشته باشد. ورودی کاربر هیچ‌وقت مستقیم ذخیره نمی‌شود: همه‌چیز اینجا
 * پاک‌سازی (نوع، طول، لینک امن، عمق و تعداد) می‌شود.
 */
import { randomUUID } from 'crypto';
import { safeLink } from './slider-settings';

export const MENU_ITEM_TYPES = [
  'link', // لینک آزاد (url)
  'category', // یک دسته (ref = slug)
  'page', // صفحه‌ی ثابت (ref = slug)
  'product', // یک محصول (ref = slug)
  'products', // همه‌ی محصولات
  'categories', // همه‌ی دسته‌ها (خودکار، با زیردسته‌ها)
  'blog', // مجله
  'home', // صفحه‌ی اصلی
  'wishlist', // علاقه‌مندی‌ها
  'account', // حساب کاربری
  'cart', // سبد خرید
] as const;
export type MenuItemType = (typeof MENU_ITEM_TYPES)[number];

export const MENU_BADGE_TONES = ['brand', 'sale', 'success', 'neutral'] as const;
export type MenuBadgeTone = (typeof MENU_BADGE_TONES)[number];

/** آیکن‌های مجاز (نام lucide) — storefront فقط همین‌ها را می‌شناسد */
export const MENU_ICONS = [
  'home', 'tag', 'percent', 'flame', 'sparkles', 'star', 'heart', 'gift', 'truck', 'phone',
  'info', 'help-circle', 'shopping-bag', 'store', 'newspaper', 'map-pin', 'shield-check', 'zap',
  'crown', 'baby', 'shirt', 'watch', 'gem', 'laptop', 'smartphone', 'book-open', 'coffee', 'leaf',
] as const;

/**
 * شکل بازشدن زیرمنوی یک آیتم:
 *  auto = طبق گزینه‌ی کلی «mega» | dropdown = لیست ساده | mega = ستون‌های عنوان‌دار
 *  panel = پنل دوبخشی (فهرست عمودی اصلی‌ها + ستون‌های زیردسته در کنارش)
 */
export const MENU_DISPLAYS = ['auto', 'dropdown', 'mega', 'panel'] as const;
export type MenuDisplay = (typeof MENU_DISPLAYS)[number];

/**
 * شکل منوی دسکتاپ:
 *  auto = طبق قالب (کاتالوگ ← عمودی، بقیه ← نوار افقی)
 *  bar = نوار افقی | vertical = دکمه‌ی «دسته‌بندی کالاها» با فهرست عمودی و زیرمنوی کناری
 */
export const MENU_STYLES = ['auto', 'bar', 'vertical'] as const;
export type MenuStyle = (typeof MENU_STYLES)[number];

export const MENU_LIMITS = { maxDepth: 4, maxItems: 100, maxColumns: 4, maxFooterItems: 12, label: 40 } as const;

export interface MenuItem {
  id: string;
  type: MenuItemType;
  label: string;
  ref: string | null;
  url: string | null;
  icon: string | null;
  badge: string | null;
  badgeTone: MenuBadgeTone;
  newTab: boolean;
  highlight: boolean;
  hidden: boolean;
  display: MenuDisplay;
  children: MenuItem[];
}

export interface FooterColumn {
  id: string;
  title: string;
  items: MenuItem[];
}

export interface MenuSettings {
  header: MenuItem[];
  footer: { columns: FooterColumn[] };
  options: {
    /** منوی کشویی بزرگ (mega) برای آیتم‌هایی که زیرمنو دارند */
    mega: boolean;
    /** نمایش «همه محصولات» به‌عنوان اولین آیتم هدر (فقط وقتی منو خالی نباشد) */
    showAllProducts: boolean;
    style: MenuStyle;
    /** متن دکمه‌ی منوی عمودی؛ خالی = «دسته‌بندی کالاها» */
    verticalTitle: string;
  };
}

export const DEFAULT_MENU_SETTINGS: MenuSettings = {
  header: [],
  footer: { columns: [] },
  options: { mega: false, showAllProducts: true, style: 'auto', verticalTitle: '' },
};

const NEEDS_REF: MenuItemType[] = ['category', 'page', 'product'];
const SLUG_RE = /^[^\s/\\?#]{1,200}$/;

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function pick<T extends string>(v: unknown, list: readonly T[], fallback: T): T {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

interface Budget {
  left: number;
}

function normalizeItem(raw: unknown, depth: number, budget: Budget): MenuItem | null {
  if (!raw || typeof raw !== 'object' || budget.left <= 0) return null;
  const o = raw as Record<string, unknown>;
  const type = pick(o.type, MENU_ITEM_TYPES, 'link');
  const label = str(o.label, MENU_LIMITS.label);

  let ref: string | null = null;
  let url: string | null = null;
  if (NEEDS_REF.includes(type)) {
    const r = str(o.ref, 200);
    if (!SLUG_RE.test(r)) return null;
    ref = r;
  } else if (type === 'link') {
    url = safeLink(o.url);
    if (!url || !label) return null; // لینک آزاد بدون عنوان/آدرس بی‌معنی است
  }

  budget.left -= 1;
  const children: MenuItem[] = [];
  if (depth < MENU_LIMITS.maxDepth && Array.isArray(o.children)) {
    for (const c of o.children) {
      const n = normalizeItem(c, depth + 1, budget);
      if (n) children.push(n);
    }
  }

  const icon = typeof o.icon === 'string' && (MENU_ICONS as readonly string[]).includes(o.icon) ? o.icon : null;
  const badge = str(o.badge, 14) || null;
  const id = typeof o.id === 'string' && /^[\w-]{6,64}$/.test(o.id) ? o.id : randomUUID();

  return {
    id,
    type,
    label,
    ref,
    url,
    icon,
    badge,
    badgeTone: pick(o.badgeTone, MENU_BADGE_TONES, 'brand'),
    newTab: !!o.newTab,
    highlight: !!o.highlight,
    hidden: !!o.hidden,
    display: pick(o.display, MENU_DISPLAYS, 'auto'),
    children,
  };
}

function normalizeList(raw: unknown, depth: number, budget: Budget): MenuItem[] {
  if (!Array.isArray(raw)) return [];
  const out: MenuItem[] = [];
  for (const r of raw) {
    const n = normalizeItem(r, depth, budget);
    if (n) out.push(n);
  }
  return out;
}

export function normalizeMenuSettings(raw: unknown): MenuSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const budget: Budget = { left: MENU_LIMITS.maxItems };
  const header = normalizeList(v.header, 1, budget);

  const columns: FooterColumn[] = [];
  const cols = Array.isArray(v.footer?.columns) ? v.footer.columns : [];
  for (const c of cols.slice(0, MENU_LIMITS.maxColumns)) {
    if (!c || typeof c !== 'object') continue;
    // فوتر تخت است: فقط یک سطح
    const items = normalizeList(
      (Array.isArray(c.items) ? c.items : []).slice(0, MENU_LIMITS.maxFooterItems).map((i: any) => ({ ...i, children: [] })),
      MENU_LIMITS.maxDepth,
      budget,
    );
    columns.push({
      id: typeof c.id === 'string' && /^[\w-]{6,64}$/.test(c.id) ? c.id : randomUUID(),
      title: str(c.title, MENU_LIMITS.label),
      items,
    });
  }

  const o = (v.options && typeof v.options === 'object' ? v.options : {}) as Record<string, unknown>;
  const d = DEFAULT_MENU_SETTINGS.options;
  return {
    header,
    footer: { columns },
    options: {
      mega: o.mega === undefined ? d.mega : !!o.mega,
      showAllProducts: o.showAllProducts === undefined ? d.showAllProducts : !!o.showAllProducts,
      style: pick(o.style, MENU_STYLES, d.style),
      verticalTitle: str(o.verticalTitle, MENU_LIMITS.label),
    },
  };
}

/** همه‌ی slugهایی که منو به آن‌ها ارجاع می‌دهد (برای یک‌جا کوئری زدن) */
export function collectRefs(s: MenuSettings): Record<'category' | 'page' | 'product', Set<string>> {
  const out = { category: new Set<string>(), page: new Set<string>(), product: new Set<string>() };
  const walk = (items: MenuItem[]) => {
    for (const i of items) {
      if (i.ref && (i.type === 'category' || i.type === 'page' || i.type === 'product')) out[i.type].add(i.ref);
      walk(i.children);
    }
  };
  walk(s.header);
  s.footer.columns.forEach((c) => walk(c.items));
  return out;
}

/* ───────── نسخه‌ی عمومی (برای storefront) ───────── */

export interface PublicMenuItem {
  id: string;
  label: string;
  href: string;
  icon: string | null;
  badge: string | null;
  badgeTone: MenuBadgeTone;
  newTab: boolean;
  highlight: boolean;
  display: MenuDisplay;
  /** برای type=categories: زیرمنوی خودکار از دسته‌ها */
  children: PublicMenuItem[];
}

export interface PublicMenu {
  header: PublicMenuItem[];
  footer: { columns: { id: string; title: string; items: PublicMenuItem[] }[] };
  options: MenuSettings['options'];
}

export interface MenuLookup {
  categories: Map<string, { name: string; slug: string; parentId: string | null; id: string }>;
  allCategories: { id: string; name: string; slug: string; parentId: string | null }[];
  pages: Map<string, { title: string }>;
  products: Map<string, { title: string }>;
  hasBlog: boolean;
}

const STATIC_HREF: Partial<Record<MenuItemType, [string, string]>> = {
  products: ['/products', 'همه محصولات'],
  home: ['/', 'صفحه اصلی'],
  wishlist: ['/wishlist', 'علاقه‌مندی‌ها'],
  account: ['/account', 'حساب من'],
  cart: ['/cart', 'سبد خرید'],
  blog: ['/blog', 'مجله'],
};

/**
 * آیتم‌های پنهان، ارجاع‌های حذف‌شده (دسته/صفحه/محصول ناموجود یا غیرفعال) و
 * «مجله»ی بدون مطلب حذف می‌شوند تا لینک مرده نمایش داده نشود.
 */
export function resolveMenu(s: MenuSettings, lk: MenuLookup): PublicMenu {
  const resolveItems = (items: MenuItem[], autoDepth = 2): PublicMenuItem[] => {
    const out: PublicMenuItem[] = [];
    for (const i of items) {
      if (i.hidden) continue;
      const base = {
        id: i.id,
        icon: i.icon,
        badge: i.badge,
        badgeTone: i.badgeTone,
        newTab: i.newTab,
        highlight: i.highlight,
        display: i.display,
      };
      const kids = resolveItems(i.children, autoDepth);

      if (i.type === 'categories') {
        // همه‌ی دسته‌ها به‌صورت درخت دوسطحی، زیر یک آیتم (برچسب پیش‌فرض: «دسته‌بندی‌ها»)
        const roots = lk.allCategories.filter((c) => !c.parentId);
        const node = (c: { id: string; name: string; slug: string }, depth: number): PublicMenuItem => ({
          id: `auto-${c.id}`,
          label: c.name,
          href: `/category/${c.slug}`,
          icon: null,
          badge: null,
          badgeTone: 'brand',
          newTab: false,
          highlight: false,
          display: 'auto',
          // تا سه سطح زیر آیتم (اصلی ← زیردسته ← زیردسته‌ی آن)؛ پنل دوبخشی به هر سه نیاز دارد
          children:
            depth < 3
              ? lk.allCategories.filter((x) => x.parentId === c.id).map((x) => node(x, depth + 1))
              : [],
        });
        const auto: PublicMenuItem[] = roots.map((r) => node(r, 1));
        if (auto.length === 0 && kids.length === 0) continue;
        out.push({ ...base, label: i.label || 'دسته‌بندی‌ها', href: '/categories', children: [...kids, ...auto] });
        continue;
      }

      let href: string | null = null;
      let label = i.label;
      if (i.type === 'link') href = i.url;
      else if (i.type === 'category') {
        const c = i.ref ? lk.categories.get(i.ref) : undefined;
        if (c) (href = `/category/${c.slug}`), (label ||= c.name);
      } else if (i.type === 'page') {
        const p = i.ref ? lk.pages.get(i.ref) : undefined;
        if (p) (href = `/page/${i.ref}`), (label ||= p.title);
      } else if (i.type === 'product') {
        const p = i.ref ? lk.products.get(i.ref) : undefined;
        if (p) (href = `/product/${i.ref}`), (label ||= p.title);
      } else {
        const st = STATIC_HREF[i.type];
        if (st && (i.type !== 'blog' || lk.hasBlog)) (href = st[0]), (label ||= st[1]);
      }
      if (!href) continue;
      out.push({ ...base, label, href, children: kids });
    }
    return out;
  };

  return {
    header: resolveItems(s.header),
    footer: {
      columns: s.footer.columns
        .map((c) => ({ id: c.id, title: c.title, items: resolveItems(c.items) }))
        .filter((c) => c.items.length > 0),
    },
    options: s.options,
  };
}
