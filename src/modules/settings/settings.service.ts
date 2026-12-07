import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DEFAULT_GATEWAY,
  PAYMENT_GATEWAYS,
  isPaymentGateway,
  isSandboxMerchant,
  testGatewayConnection,
} from '../payments/gateways/gateway.factory';
import {
  legacyPaymentRow,
  listPaymentRows,
  paymentRowView,
  savePaymentRow,
} from '../payments/payment-settings';
import { normalizeStoreEmail } from '../../common/utils/store-email';
import { PlanAccessService } from '../plans/plan-access.service';
import { ClsService } from 'nestjs-cls';
import { SmsService } from '../sms/sms.service';
import { normalizeCatalogSettings } from '../../common/utils/catalog-settings';
import { CustomOrdersService } from '../custom-orders/custom-orders.service';
import { resolveStoreBaseUrl } from '../../common/utils/store-url';
import { PageStatsService } from '../analytics/page-stats.service';
import { normalizeStoreBenefits, validateStoreBenefits } from '../../common/utils/store-benefits';

/** ارقام فارسی/عربی → انگلیسی و حذف فاصله/خط تیره؛ +98 و 0098 → 0 */
export function normalizeIranMobile(raw: string): string {
  const en = String(raw ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\s\-()]/g, '');
  if (en.startsWith('+98')) return '0' + en.slice(3);
  if (en.startsWith('0098')) return '0' + en.slice(4);
  if (en.startsWith('98') && en.length === 12) return '0' + en.slice(2);
  if (en.startsWith('9') && en.length === 10) return '0' + en;
  return en;
}

/** فاصله‌ی مجاز بین دو پیامک آزمایشی برای هر فروشگاه */
const TEST_SMS_COOLDOWN_MS = 60_000;

@Injectable()
export class SettingsService {
  /** آخرین زمان ارسال پیامک آزمایشی به تفکیک فروشگاه (ضد اسپم؛ در حافظه) */
  private readonly lastTestSms = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly sms: SmsService,
    private readonly access: PlanAccessService,
    private readonly customOrders: CustomOrdersService,
    private readonly config: ConfigService,
    private readonly pageStats: PageStatsService,
  ) {}

  /**
   * تنظیمات فروشگاه فعلی به‌همراه نام نمایشی.
   * نام روی Tenant است نه StoreSettings، ولی برای پنل یک‌جا برگردانده می‌شود.
   */
  async getSettings() {
    const tenantId = this.cls.get<string>('tenantId');
    const [tenant, existing] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      }),
      this.prisma.storeSettings.findUnique({ where: { tenantId } }),
    ]);
    return {
      ...(existing ?? { tenantId }),
      // همیشه کامل و نرمال (فروشگاه قدیمی = فقط کالای فیزیکی)
      catalogSettings: normalizeCatalogSettings(existing?.catalogSettings),
      name: tenant?.name ?? '',
    };
  }

  async updateSettings(data: Record<string, any>) {
    const tenantId = this.cls.get<string>('tenantId');
    // نام نمایشی روی Tenant ذخیره می‌شود؛ بقیه روی StoreSettings
    const { name, ...settings } = data;

    // باشگاه مشتریان طبق پلن (خاموش کردن همیشه مجاز است)
    if (settings.loyaltyEnabled === true) {
      await this.access.assert(tenantId, 'LOYALTY');
    }

    // تصویر/گیف نوار اعلان: فقط فایل آپلودشده‌ی پلتفرم یا آدرس https (برای همه‌ی پلن‌ها)
    if (settings.announcementImageUrl !== undefined) {
      const raw = String(settings.announcementImageUrl ?? '').trim();
      if (raw && !(/^\/uploads\/[\w.-]+\.(png|jpe?g|webp|gif)$/i.test(raw) || /^https:\/\/[^\s<>"']+$/i.test(raw))) {
        throw new BadRequestException('تصویر نوار اعلان معتبر نیست؛ آن را دوباره آپلود کنید');
      }
      settings.announcementImageUrl = raw || null;
    }

    // رنگ نوار اعلان: فقط #RRGGBB. مقدار در style درون‌خطی ویترین می‌نشیند، پس هر چیز دیگری
    // (نام رنگ، url(...)، ;) رد می‌شود. خالی = پیش‌فرض قالب. برای همه‌ی پلن‌ها.
    for (const key of ['announcementBgColor', 'announcementTextColor'] as const) {
      if (settings[key] === undefined) continue;
      const raw = String(settings[key] ?? '').trim();
      if (raw && !/^#[0-9a-f]{6}$/i.test(raw)) {
        throw new BadRequestException('رنگ نوار اعلان معتبر نیست؛ از انتخاب‌گر رنگ استفاده کنید');
      }
      settings[key] = raw ? raw.toLowerCase() : null;
    }

    // ایمیل تماس فروشگاه: نرمال‌سازی/اعتبارسنجی؛ خالی = پاک‌کردن
    if (settings.email !== undefined) settings.email = normalizeStoreEmail(settings.email);

    if (settings.returnPolicyText !== undefined) {
      const t = String(settings.returnPolicyText ?? '').replace(/\s+/g, ' ').trim();
      settings.returnPolicyText = t || null;
    }

    if (settings.purchaseTermsText !== undefined) {
      const text = String(settings.purchaseTermsText ?? '').trim();
      if (text.length > 10000) throw new BadRequestException('متن شرایط خرید نباید بیشتر از ۱۰۰۰۰ نویسه باشد');
      settings.purchaseTermsText = text || null;
    }
    if (settings.purchaseTermsEnabled !== undefined || settings.purchaseTermsText !== undefined) {
      const current = await this.prisma.storeSettings.findUnique({
        where: { tenantId },
        select: { purchaseTermsEnabled: true, purchaseTermsText: true },
      });
      const enabled = settings.purchaseTermsEnabled ?? current?.purchaseTermsEnabled ?? false;
      const text = settings.purchaseTermsText !== undefined ? settings.purchaseTermsText : current?.purchaseTermsText;
      if (enabled && !String(text ?? '').trim()) {
        throw new BadRequestException('برای فعال‌بودن شرایط خرید، متن آن را وارد کنید یا نمایش را خاموش کنید');
      }
    }

    // برند فوتر: نرمال‌سازی + فقط پلن‌های دارای FOOTER_BRAND (پاک‌کردن همیشه مجاز است)
    if (
      settings.footerBrandText !== undefined ||
      settings.footerBrandUrl !== undefined ||
      settings.footerBrandImageUrl !== undefined
    ) {
      const text = String(settings.footerBrandText ?? '').replace(/\s+/g, ' ').trim();
      const rawUrl = String(settings.footerBrandUrl ?? '').trim();

      // تصویر/گیف: فقط فایل آپلودشده‌ی خود پلتفرم (/uploads/...) یا آدرس https
      const rawImage = String(settings.footerBrandImageUrl ?? '').trim();
      let image = '';
      if (rawImage) {
        const ok =
          /^\/uploads\/[\w.-]+\.(png|jpe?g|webp|gif)$/i.test(rawImage) ||
          /^https:\/\/[^\s<>"']+$/i.test(rawImage);
        if (!ok) {
          throw new BadRequestException('تصویر برند فوتر معتبر نیست؛ آن را دوباره آپلود کنید');
        }
        image = rawImage;
      }
      let url = '';
      if (rawUrl) {
        const candidate = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
        try {
          const u = new URL(candidate);
          if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) throw new Error();
          url = u.toString();
        } catch {
          throw new BadRequestException('آدرس لینک برند فوتر معتبر نیست (مثال: https://example.ir)');
        }
      }
      if (url && !text && !image) {
        throw new BadRequestException('برای لینک برند فوتر، متن یا تصویر برند را هم وارد کنید');
      }
      if (text || url || image) await this.access.assert(tenantId, 'FOOTER_BRAND');
      if (settings.footerBrandText !== undefined) settings.footerBrandText = text || null;
      if (settings.footerBrandUrl !== undefined) settings.footerBrandUrl = url || null;
      if (settings.footerBrandImageUrl !== undefined) settings.footerBrandImageUrl = image || null;
    }

    if (settings.catalogSettings !== undefined) {
      const current = await this.prisma.storeSettings.findUnique({
        where: { tenantId },
        select: { catalogSettings: true },
      });
      settings.catalogSettings = normalizeCatalogSettings({
        ...((current?.catalogSettings as object) ?? {}),
        ...(settings.catalogSettings ?? {}),
      });
    }

    if (settings.orderSmsPhones !== undefined) {
      settings.orderSmsPhones = this.cleanPhones(settings.orderSmsPhones);
    }
    if (settings.orderSmsEnabled === true) {
      // روشن‌کردن بدون شماره بی‌معناست؛ شماره‌های فعلی را هم در نظر بگیر
      const phones =
        settings.orderSmsPhones ??
        (
          await this.prisma.storeSettings.findUnique({
            where: { tenantId },
            select: { orderSmsPhones: true },
          })
        )?.orderSmsPhones ??
        [];
      if (!phones.length) {
        throw new BadRequestException(
          'برای فعال‌سازی اعلان سفارش حداقل یک شماره موبایل وارد کنید',
        );
      }
    }

    const { tenant, saved } = await this.prisma.$transaction(async (tx) => {
      // هم‌قفل با StorefrontService.createOrder: ویرایش شرایط خرید نمی‌تواند
      // وسط ثبت سفارش از قفل عبور کند و snapshot قدیمی ایجاد کند.
      await tx.$queryRaw<Array<{ id: string }>>`SELECT "id"
        FROM "Tenant"
        WHERE "id" = ${tenantId}
        FOR UPDATE`;

      const tenant = name !== undefined
        ? await tx.tenant.update({
            where: { id: tenantId },
            data: { name: String(name).trim() },
            select: { name: true },
          })
        : await tx.tenant.findUnique({
            where: { id: tenantId },
            select: { name: true },
          });
      const saved = await tx.storeSettings.upsert({
        where: { tenantId },
        create: { tenantId, ...settings },
        update: settings,
      });
      return { tenant, saved };
    });

    this.customOrders.invalidateCatalog(tenantId);
    this.pageStats.invalidate(tenantId);
    return {
      ...saved,
      catalogSettings: normalizeCatalogSettings(saved.catalogSettings),
      name: tenant?.name ?? '',
    };
  }

  /** نرمال‌سازی، اعتبارسنجی و حذف تکراری شماره‌های اعلان سفارش */
  private cleanPhones(input: unknown): string[] {
    if (!Array.isArray(input)) return [];
    const out: string[] = [];
    for (const raw of input) {
      const p = normalizeIranMobile(String(raw));
      if (!p) continue;
      if (!/^09\d{9}$/.test(p)) {
        throw new BadRequestException(
          `شماره «${raw}» معتبر نیست (مثال: 09123456789)`,
        );
      }
      if (!out.includes(p)) out.push(p);
    }
    if (out.length > 3) {
      throw new BadRequestException('حداکثر ۳ شماره برای اعلان سفارش مجاز است');
    }
    return out;
  }

  /** مزیت‌های صفحه اصلی؛ تنظیمات کاملاً مستقل برای هر tenant */
  async getStoreBenefits() {
    const tenantId = this.cls.get<string>('tenantId');
    const row = await this.prisma.storeSettings.findUnique({
      where: { tenantId }, select: { featuresBarItems: true, featuresBarPosition: true },
    });
    return {
      items: normalizeStoreBenefits(row?.featuresBarItems),
      position: row?.featuresBarPosition ?? 'top',
    };
  }

  async updateStoreBenefits(data: { items: unknown; position?: string }) {
    const tenantId = this.cls.get<string>('tenantId');
    let items;
    try { items = validateStoreBenefits(data.items); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'مزیت‌ها نامعتبر هستند'); }
    const position = data.position ?? (await this.prisma.storeSettings.findUnique({
      where: { tenantId }, select: { featuresBarPosition: true },
    }))?.featuresBarPosition ?? 'top';
    if (!['top', 'bottom', 'hidden'].includes(position)) {
      throw new BadRequestException('جایگاه نمایش مزیت‌ها نامعتبر است');
    }
    const saved = await this.prisma.storeSettings.upsert({
      where: { tenantId },
      create: { tenantId, featuresBarItems: items as any, featuresBarPosition: position },
      update: { featuresBarItems: items as any, featuresBarPosition: position },
      select: { featuresBarItems: true, featuresBarPosition: true },
    });
    return { items: normalizeStoreBenefits(saved.featuresBarItems), position: saved.featuresBarPosition };
  }

  /** پیامک آزمایشی به شماره‌های ذخیره‌شده‌ی اعلان سفارش */
  async testOrderSms() {
    const tenantId = this.cls.get<string>('tenantId');
    const last = this.lastTestSms.get(tenantId) ?? 0;
    if (Date.now() - last < TEST_SMS_COOLDOWN_MS) {
      throw new HttpException(
        'لطفاً یک دقیقه بعد دوباره امتحان کنید',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const [tenant, st] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      }),
      this.prisma.storeSettings.findUnique({
        where: { tenantId },
        select: { orderSmsPhones: true },
      }),
    ]);
    const phones = st?.orderSmsPhones ?? [];
    if (!phones.length) {
      throw new BadRequestException('ابتدا شماره‌ها را ذخیره کنید');
    }
    this.lastTestSms.set(tenantId, Date.now());

    const text = `پیامک آزمایشی نکس‌کارت: از این پس سفارش‌های جدید «${
      tenant?.name ?? 'فروشگاه'
    }» به این شماره اطلاع داده می‌شود.`;
    const results = await Promise.all(
      phones.map(async (phone) => ({
        phone,
        ...(await this.sms.sendResult(phone, text)),
      })),
    );
    return { results };
  }

  /**
   * تنظیمات درگاه‌های پرداخت آنلاین فروشگاه. فروشگاه می‌تواند چند درگاه هم‌زمان فعال داشته باشد؛
   *  - `methods`: همه‌ی ردیف‌ها (هر درگاه یک ردیف، با sandbox/isDefault/sortOrder)
   *  - فیلدهای بالایی (gateway/merchantId/enabled/testMode): درگاه اصلی، برای فرم‌های قبلی
   */
  async getPayment() {
    const tenantId = this.cls.get<string>('tenantId');
    const rows = await listPaymentRows(this.prisma, tenantId);
    const main = legacyPaymentRow(rows) ?? {
      gateway: DEFAULT_GATEWAY as string,
      merchantId: null as string | null,
      enabled: false,
      testMode: true,
      sortOrder: 0,
      isDefault: false,
    };
    return {
      tenantId,
      ...paymentRowView(main),
      methods: rows.map(paymentRowView),
      // درگاه‌های قابل انتخاب برای فرم تنظیمات
      gateways: PAYMENT_GATEWAYS,
    };
  }

  /** ذخیره‌ی تنظیمات «یک» درگاه (upsert بر اساس gateway؛ بدون gateway = درگاه اصلی) */
  async updatePayment(data: {
    gateway?: string;
    merchantId?: string;
    enabled?: boolean;
    testMode?: boolean;
    isDefault?: boolean;
    sortOrder?: number;
  }) {
    const tenantId = this.cls.get<string>('tenantId');
    const rows = await savePaymentRow(this.prisma, tenantId, data);
    const saved = rows.find((r) => r.gateway === (data.gateway ?? legacyPaymentRow(rows)?.gateway)) ?? rows[0];
    return {
      ...paymentRowView(saved),
      methods: rows.map(paymentRowView),
      gateways: PAYMENT_GATEWAYS,
    };
  }

  /** تست اتصال درگاه فروشگاه — فقط یک درخواست پرداخت ثبت و رها می‌شود، پولی گرفته نمی‌شود */
  async testPayment(data: { gateway?: string; merchantId?: string }) {
    const tenantId = this.cls.get<string>('tenantId');
    const rows = await listPaymentRows(this.prisma, tenantId);
    const gateway = data.gateway ?? legacyPaymentRow(rows)?.gateway ?? DEFAULT_GATEWAY;
    if (!isPaymentGateway(gateway)) throw new BadRequestException('درگاه نامعتبر است');
    const s = rows.find((r) => r.gateway === gateway);
    const merchantId = data.merchantId?.trim() || s?.merchantId;
    // callback باید دقیقاً مثل پرداخت واقعی (PaymentsService.createForOrder) ساخته شود؛
    // زرین‌پال دامنه‌ی callback را با دامنه‌ی ثبت‌شده‌ی ترمینال تطبیق می‌دهد، پس برای
    // فروشگاه با دامنه‌ی اختصاصی باید همان دامنه‌ی فروشگاه باشد، نه api.nexcart.ir.
    // (زرین‌پال و زیبال، هر دو: {دامنه‌ی فروشگاه}/payment/verify)
    const callbackUrl = `${await resolveStoreBaseUrl(this.prisma, this.config, tenantId)}/payment/verify`;
    return {
      gateway,
      sandbox: isSandboxMerchant(gateway, merchantId),
      callbackUrl,
      ...(await testGatewayConnection(gateway, merchantId, callbackUrl)),
    };
  }

  /** پروفایل کاربر، همراه با وضعیت اتصال حساب گوگل */
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        role: true,
        googleSubject: true,
      },
    });

    if (!user) return null;

    const { googleSubject, ...profile } = user;

    return {
      ...profile,
      googleLinked: Boolean(googleSubject),
    };
  }

  updateProfile(userId: string, data: { fullName?: string; phone?: string }) {
    // شماره = شناسه‌ی ورود؛ فقط با تأیید کد عوض می‌شود (POST /auth/phone/change/*)
    return this.prisma.user.update({
      where: { id: userId },
      data: { fullName: data.fullName },
      select: { id: true, email: true, fullName: true, phone: true },
    });
  }
}
