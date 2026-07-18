import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import {
  SUBSCRIPTION_PACKAGES,
  findPackage,
} from './subscription-packages';
import { ZarinpalGateway } from '../payments/gateways/zarinpal.gateway';

interface PurchaseTokenPayload {
  tenantId: string;
  months: number;
  amount: number;
  typ: 'subscription';
}

/** مدت نسخه‌ی آزمایشی رایگان (ماه) که به اولین فروشگاه هر کاربر داده می‌شود */
const TRIAL_MONTHS = 1;

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private apiBase() {
    return this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000';
  }

  /** آدرس پنل فروشنده برای بازگشت بعد از پرداخت */
  private panelBase() {
    return this.config.get<string>('FRONTEND_URL') || 'http://localhost:3000';
  }

  getPackages() {
    return SUBSCRIPTION_PACKAGES;
  }

  /** پلن پلتفرم برای اشتراک پنل را تضمین می‌کند (lazy upsert) */
  private async ensurePlanId(): Promise<string> {
    const plan = await this.prisma.plan.upsert({
      where: { slug: 'panel' },
      update: {},
      create: {
        name: 'اشتراک پنل فروشنده',
        slug: 'panel',
        priceMonthly: 800000,
        isActive: true,
      },
      select: { id: true },
    });
    return plan.id;
  }

  /** وضعیت اشتراک فروشگاه فعلی */
  async getMySubscription() {
    const tenantId = this.cls.get<string>('tenantId');
    const sub = await this.prisma.subscription.findUnique({
      where: { tenantId },
      include: { plan: { select: { name: true } } },
    });
    if (!sub) {
      return {
        active: false,
        status: null,
        isTrial: false,
        expiresAt: null,
        daysLeft: 0,
      };
    }
    const now = new Date();
    const active = sub.status === 'ACTIVE' && sub.expiresAt > now;
    const daysLeft = active
      ? Math.ceil((sub.expiresAt.getTime() - now.getTime()) / 86_400_000)
      : 0;
    return {
      active,
      status: sub.status,
      isTrial: sub.isTrial,
      expiresAt: sub.expiresAt,
      daysLeft,
      planName: sub.plan?.name ?? null,
    };
  }

  /** تنظیمات درگاه پرداختِ پلتفرم (تک‌ردیفه)؛ در نبودِ رکورد پیش‌فرض غیرفعال. */
  private async getPlatformPayment() {
    const s = await this.prisma.platformPaymentSetting.findUnique({
      where: { id: 'platform' },
    });
    return (
      s ?? {
        gateway: 'ZARINPAL',
        merchantId: null as string | null,
        enabled: false,
        testMode: true,
      }
    );
  }

  /**
   * شروع خرید: یک توکن امضاشده می‌سازد (دستکاری‌ناپذیر) و آدرس پرداخت برمی‌گرداند.
   * هیچ رکوردی تا تأیید پرداخت ساخته نمی‌شود.
   * بسته به تنظیمات پلتفرم، درگاه واقعی (زرین‌پال) یا صفحه‌ی تست را برمی‌گرداند.
   */
  async purchase(months: number) {
    const tenantId = this.cls.get<string>('tenantId');
    const pkg = findPackage(months);
    if (!pkg) throw new BadRequestException('بسته‌ی اشتراک نامعتبر است');

    const setting = await this.getPlatformPayment();
    if (!setting.enabled) {
      throw new BadRequestException('خرید آنلاین اشتراک هنوز فعال نشده است');
    }

    const payload: PurchaseTokenPayload = {
      tenantId,
      months: pkg.months,
      amount: pkg.price,
      typ: 'subscription',
    };
    const token = this.jwt.sign(payload, { expiresIn: '1h' });

    // حالت تست → صفحه‌ی شبیه‌سازی روی خودِ بک‌اند
    if (setting.testMode) {
      const paymentUrl = `${this.apiBase()}/api/subscriptions/payment/mock?token=${token}`;
      return { paymentUrl };
    }

    // درگاه واقعی — مرچنت‌کد لازم است
    if (!setting.merchantId) {
      throw new BadRequestException('مرچنت‌کد درگاه پرداخت تنظیم نشده است');
    }
    // توکن در «مسیر» می‌آید نه کوئری، تا زرین‌پال بتواند بی‌ابهام
    // ?Authority=..&Status=.. را به انتهای آدرس بازگشت اضافه کند.
    const callbackUrl = `${this.apiBase()}/api/subscriptions/payment/verify/${token}`;
    const gateway = new ZarinpalGateway(setting.merchantId);
    const { paymentUrl } = await gateway.request({
      orderId: tenantId,
      amount: pkg.price,
      description: `خرید اشتراک ${pkg.months} ماهه‌ی پنل`,
      callbackUrl,
    });
    return { paymentUrl };
  }

  /**
   * تأیید پرداخت (بازگشت از درگاه). توکن را اعتبارسنجی می‌کند و در صورت موفقیت
   * اشتراک را تمدید/فعال و یک رکورد پرداخت ثبت می‌کند.
   * آدرس بازگشت به پنل را برمی‌گرداند.
   */
  async verifyAndRedirect(
    token: string,
    status?: string,
    authority?: string,
  ): Promise<string> {
    const panel = this.panelBase();
    const failed = `${panel}/dashboard/subscription?status=failed`;

    let payload: PurchaseTokenPayload;
    try {
      payload = this.jwt.verify<PurchaseTokenPayload>(token);
    } catch {
      return failed;
    }
    if (payload.typ !== 'subscription') {
      return failed;
    }

    // کاربر پرداخت را لغو کرد یا ناموفق بود
    if ((status ?? '').toUpperCase() !== 'OK') {
      return failed;
    }

    const { tenantId, months, amount } = payload;
    const setting = await this.getPlatformPayment();

    // درگاه واقعی: مبلغ باید نزد زرین‌پال هم تأیید شود (جلوگیری از جعل)
    let gatewayName = 'MOCK';
    let refId = 'TEST-' + Date.now();
    if (!setting.testMode) {
      if (!authority || !setting.merchantId) return failed;
      const gateway = new ZarinpalGateway(setting.merchantId);
      const result = await gateway.verify({ authority, amount });
      if (!result.success) return failed;
      gatewayName = 'ZARINPAL';
      refId = result.refId ?? authority;
    }

    const sub = await this.grantMonths(tenantId, months);
    await this.prisma.payment.create({
      data: {
        subscriptionId: sub.id,
        amount,
        status: 'SUCCESS',
        gateway: gatewayName,
        refId,
      },
    });

    return `${panel}/dashboard/subscription?status=ok&months=${months}`;
  }

  /**
   * اشتراک یک فروشگاه را به‌اندازه‌ی months تمدید/فعال می‌کند (بدون پرداخت).
   * اگر اشتراک هنوز فعال باشد از تاریخ انقضای فعلی، وگرنه از الان حساب می‌شود.
   * برای استفاده‌ی ادمین (اعطای دستی) و جریان پرداخت مشترک است.
   */
  async grantMonths(tenantId: string, months: number) {
    const planId = await this.ensurePlanId();
    const now = new Date();
    const existing = await this.prisma.subscription.findUnique({
      where: { tenantId },
    });
    const base =
      existing && existing.expiresAt > now ? existing.expiresAt : now;
    const expiresAt = new Date(base);
    expiresAt.setMonth(expiresAt.getMonth() + months);

    return this.prisma.subscription.upsert({
      where: { tenantId },
      create: {
        tenantId,
        planId,
        status: 'ACTIVE',
        isTrial: false,
        startedAt: now,
        expiresAt,
      },
      // خرید واقعی، تریال را به اشتراک پولی تبدیل می‌کند
      update: { planId, status: 'ACTIVE', isTrial: false, expiresAt },
    });
  }

  /**
   * اعطای نسخه‌ی آزمایشی رایگان (یک ماه) هنگام ساخت اولین فروشگاه.
   * با upsertِ بدون‌بازنویسی؛ اگر فروشگاه از قبل اشتراک دارد دست نمی‌خورد.
   */
  async grantTrial(tenantId: string) {
    const planId = await this.ensurePlanId();
    const now = new Date();
    const expiresAt = new Date(now);
    expiresAt.setMonth(expiresAt.getMonth() + TRIAL_MONTHS);

    return this.prisma.subscription.upsert({
      where: { tenantId },
      create: {
        tenantId,
        planId,
        status: 'ACTIVE',
        isTrial: true,
        startedAt: now,
        expiresAt,
      },
      update: {}, // هرگز اشتراک موجود را بازنویسی نکن
    });
  }

  /** صفحه‌ی شبیه‌سازی پرداخت اشتراک (حالت تست) */
  mockPageHtml(token: string): string {
    const base = this.apiBase();
    const ok = `${base}/api/subscriptions/payment/verify/${token}?Status=OK`;
    const fail = `${base}/api/subscriptions/payment/verify/${token}?Status=NOK`;
    return `<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>درگاه تست — خرید اشتراک</title>
<style>body{font-family:Tahoma,sans-serif;background:#f4f4f5;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.card{background:#fff;border:1px solid #e5e5e5;border-radius:16px;padding:28px;max-width:360px;width:90%;text-align:center;box-shadow:0 4px 20px rgba(0,0,0,.05)}
h1{font-size:18px;margin:0 0 6px}p{color:#777;font-size:13px;margin:0 0 20px}
a{display:block;padding:12px;border-radius:10px;text-decoration:none;font-weight:bold;margin-top:10px}
.ok{background:#16a34a;color:#fff}.no{background:#f1f1f1;color:#444}</style></head>
<body><div class="card"><h1>پرداخت اشتراک (حالت تست)</h1>
<p>این یک درگاه شبیه‌سازی‌شده است؛ پول واقعی جابه‌جا نمی‌شود.</p>
<a class="ok" href="${ok}">پرداخت موفق ✓</a>
<a class="no" href="${fail}">انصراف / ناموفق</a></div></body></html>`;
  }
}
