export type StoreBenefit = {
  id: string;
  icon: 'truck' | 'shield-check' | 'refresh-cw' | 'headphones' | 'package-check' | 'badge-check' | 'heart-handshake' | 'clock' | 'gift' | 'award';
  title: string;
  description: string;
  enabled: boolean;
  sortOrder: number;
};

export const DEFAULT_STORE_BENEFITS: StoreBenefit[] = [
  { id: 'shipping', icon: 'truck', title: 'ارسال سریع', description: 'تحویل در کوتاه‌ترین زمان', enabled: true, sortOrder: 0 },
  { id: 'authenticity', icon: 'shield-check', title: 'ضمانت اصالت', description: 'تضمین کالای اصل', enabled: true, sortOrder: 1 },
  { id: 'returns', icon: 'refresh-cw', title: 'بازگشت کالا', description: '۷ روز ضمانت بازگشت', enabled: true, sortOrder: 2 },
  { id: 'support', icon: 'headphones', title: 'پشتیبانی', description: 'پاسخگویی همه‌روزه', enabled: true, sortOrder: 3 },
];
const ALLOWED_ICONS = new Set(['truck','shield-check','refresh-cw','headphones','package-check','badge-check','heart-handshake','clock','gift','award']);

export function normalizeStoreBenefits(raw: unknown): StoreBenefit[] {
  const source = Array.isArray(raw) ? raw : DEFAULT_STORE_BENEFITS;
  return source.slice(0, 12).map((item: any, index) => ({
    id: typeof item?.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(item.id) ? item.id : `benefit-${index + 1}`,
    icon: ALLOWED_ICONS.has(item?.icon) ? item.icon : 'shield-check',
    title: String(item?.title ?? '').replace(/<[^>]*>/g, '').trim().slice(0, 40),
    description: String(item?.description ?? '').replace(/<[^>]*>/g, '').trim().slice(0, 90),
    enabled: item?.enabled !== false,
    sortOrder: index,
  })).filter((item) => item.title.length > 0);
}

export function validateStoreBenefits(raw: unknown): StoreBenefit[] {
  if (!Array.isArray(raw) || raw.length > 12) throw new Error('حداکثر ۱۲ مزیت قابل تعریف است');
  const ids = new Set<string>();
  return raw.map((item: any, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('ساختار مزیت نامعتبر است');
    const id = String(item.id ?? '');
    const title = String(item.title ?? '').trim();
    const description = String(item.description ?? '').trim();
    const icon = String(item.icon ?? '');
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || ids.has(id)) throw new Error('شناسه مزیت نامعتبر یا تکراری است');
    ids.add(id);
    if (!title || title.length > 40) throw new Error('عنوان مزیت باید بین ۱ تا ۴۰ نویسه باشد');
    if (description.length > 90) throw new Error('توضیحات هر مزیت حداکثر ۹۰ نویسه است');
    if (!ALLOWED_ICONS.has(icon)) throw new Error('آیکون انتخاب‌شده معتبر نیست');
    if (typeof item.enabled !== 'boolean') throw new Error('وضعیت فعال بودن مزیت معتبر نیست');
    return { id, icon: icon as StoreBenefit['icon'], title, description, enabled: item.enabled, sortOrder: index };
  });
}
