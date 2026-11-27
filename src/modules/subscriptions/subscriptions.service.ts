import { BadRequestException, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import { createGateway, DEFAULT_GATEWAY } from '../payments/gateways/gateway.factory';
import { PlanAccessService } from '../plans/plan-access.service';
import {
  LEGACY_MONTHLY_PRICE,
  LEGACY_PLAN_SLUG,
  PLAN_FEATURES,
  PLAN_SLUGS,
  PLANS,
  PlanSlug,
  TRIAL_PLAN_SLUG,
  trialExpiry,
  findPlanPackage,
  isPlanSlug,
  planPackages,
  saleInfo,
} from '../plans/plans.config';

interface PurchaseTokenPayload {
  tenantId: string;
  months: number;
  amount: number;
  /** پلن خریداری‌شده؛ توکن‌های قدیمی (قبل از سه‌پلنی) این فیلد را ندارند */
  plan?: PlanSlug;
  typ: 'subscription';
}

const DAY_MS = 86_400_000;



@Injectable()
export class SubscriptionsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SubscriptionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly access: PlanAccessService,
  ) {}

  /** ردیف‌های سه پلن در جدول Plan همیشه وجود داشته باشند (برای پنل ادمین و گزارش‌ها) */
  async onApplicationBootstrap() {
    try {
      for (const slug of PLAN_SLUGS) await this.ensurePlanId(slug);
    } catch (e: any) {
      this.logger.warn(`ensure plans failed: ${e?.message ?? e}`);
    }
  }

  private apiBase() {
    return this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000';
  }

  /** آدرس پنل فروشنده برای بازگشت بعد از پرداخت */
  private panelBase() {
    return this.config.get<string>('FRONTEND_URL') || 'http://localhost:3000';
  }

  /**
   * پلن پیش‌فرض وقتی کلاینت پلن نمی‌فرستد (پنل فروشنده‌ی قدیمی):
   * اشتراک پولیِ فعال روی یکی از سه پلن → همان پلن؛ در غیر این صورت پلن شروع.
   * (تریال روی پلن رشد است ولی خرید بی‌پلن نباید ناگهان قیمت رشد بگیرد.)
   */
  private async defaultPlan(tenantId: string): Promise<PlanSlug> {
    const sub = await this.prisma.subscription.findUnique({
      where: { tenantId },
      select: { isTrial: true, status: true, expiresAt: true, plan: { select: { slug: true } } },
    });
    const slug = sub?.plan?.slug;
    if (sub && !sub.isTrial && sub.status === 'ACTIVE' && sub.expiresAt > new Date() && isPlanSlug(slug)) {
      return slug;
    }
    return 'start';
  }

  /**
   * تا وقتی اشتراکِ پولیِ یکی از سه پلن فعال است، خرید پلن پایین‌تر مجاز نیست
   * (پرو ← شروع ...). قبلاً روزهای باقی‌مانده به نسبت قیمت تبدیل می‌شد و مثلاً
   * ۲۴ روز پرو + ۱ ماه شروع می‌شد ۱۱۲ روز، که برای فروشنده گیج‌کننده است.
   * پلن قدیمی (panel)، تریال و اشتراک منقضی مشمول نیستند. اعطای دستیِ ادمین
   * (grantPlan) هم همچنان تبدیل را انجام می‌دهد.
   */
  private async assertNotDowngrade(tenantId: string, target: PlanSlug) {
    const sub = await this.prisma.subscription.findUnique({
      where: { tenantId },
      select: { isTrial: true, status: true, expiresAt: true, plan: { select: { slug: true } } },
    });
    const current = sub?.plan?.slug;
    if (
      !sub ||
      sub.isTrial ||
      sub.status !== 'ACTIVE' ||
      sub.expiresAt <= new Date() ||
      !isPlanSlug(current)
    ) {
      return;
    }
    if (PLANS[target].rank >= PLANS[current].rank) return;
    const until = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'long' }).format(sub.expiresAt);
    throw new BadRequestException(
      `${PLANS[current].name} تا ${until} فعال است. خرید پلن پایین‌تر (${PLANS[target].name}) بعد از پایان اشتراک ممکن است؛ تا آن موقع می‌توانید همین پلن را تمدید یا به پلن بالاتر ارتقا دهید.`,
    );
  }

  /** بسته‌های یک پلن (پنل قدیمی بدون پارامتر صدا می‌زند → پلن پیش‌فرض) */
  async getPackages(plan?: string) {
    const slug = isPlanSlug(plan) ? plan : await this.defaultPlan(this.cls.get<string>('tenantId'));
    return planPackages(slug);
  }

  /** کاتالوگ پلن‌ها + پلن فعلی فروشگاه (برای صفحه‌ی خرید اشتراک پنل) */
  async getPlans() {
    const tenantId = this.cls.get<string>('tenantId');
    const current = await this.access.get(tenantId);
    return {
      current: current.slug,
      legacy: current.legacy,
      features: PLAN_FEATURES,
      sale: saleInfo(),
      plans: PLAN_SLUGS.map((slug) => {
        const p = PLANS[slug];
        return {
          slug: p.slug,
          name: p.name,
          rank: p.rank,
          features: p.features,
          limits: p.limits,
          highlights: p.highlights,
          packages: planPackages(slug),
        };
      }),
    };
  }

  /**
   * ردیف Plan متناظر با یک پلن را تضمین می‌کند (lazy upsert) و شناسه‌اش را برمی‌گرداند.
   * سقف‌ها و قیمت‌ها از plans.config آینه می‌شوند تا گزارش‌های ادمین درست باشند.
   */
  async ensurePlanId(slug: PlanSlug = 'start'): Promise<string> {
    const p = PLANS[slug];
    const mirror = {
      priceMonthly: p.perMonth[1],
      priceYearly: p.perMonth[12] * 12,
      productLimit: p.limits.products,
      customDomainAllowed: p.features.includes('CUSTOM_DOMAIN'),
      features: p.highlights,
    };
    const plan = await this.prisma.plan.upsert({
      where: { slug },
      update: { name: p.name, isActive: true, ...mirror },
      create: { name: p.name, slug, isActive: true, ...mirror },
      select: { id: true },
    });
    return plan.id;
  }

  /** وضعیت اشتراک فروشگاه فعلی + امکانات و مصرف پلن */
  async getMySubscription() {
    const tenantId = this.cls.get<string>('tenantId');
    const [sub, access, products, members] = await Promise.all([
      this.prisma.subscription.findUnique({
        where: { tenantId },
        include: { plan: { select: { name: true } } },
      }),
      this.access.get(tenantId),
      this.prisma.product.count({ where: { tenantId, deletedAt: null } }),
      this.prisma.tenantMember.count({ where: { tenantId } }),
    ]);
    const plan = {
      planSlug: access.slug,
      planName: access.name,
      legacy: access.legacy,
      features: access.features,
      limits: access.limits,
      usage: { products, users: members + 1 },
    };
    if (!sub) {
      return {
        active: false,
        status: null,
        isTrial: false,
        expiresAt: null,
        daysLeft: 0,
        ...plan,
      };
    }
    const now = new Date();
    const active = sub.status === 'ACTIVE' && sub.expiresAt > now;
    const daysLeft = active
      ? Math.ceil((sub.expiresAt.getTime() - now.getTime()) / DAY_MS)
      : 0;
    return {
      active,
      status: sub.status,
      isTrial: sub.isTrial,
      expiresAt: sub.expiresAt,
      daysLeft,
      ...plan,
      planName: sub.plan?.name ?? access.name,
    };
  }

  /** تنظیمات درگاه پرداختِ پلتفرم (تک‌ردیفه)؛ در نبودِ رکورد پیش‌فرض غیرفعال. */
  private async getPlatformPayment() {
    const s = await this.prisma.platformPaymentSetting.findUnique({
      where: { id: 'platform' },
    });
    return (
      s ?? {
        gateway: DEFAULT_GATEWAY as string,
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
  async purchase(months: number, planInput?: string) {
    const tenantId = this.cls.get<string>('tenantId');
    // پنل قدیمی پلن نمی‌فرستد → همان پلن فعلی، یا پلن شروع
    const plan: PlanSlug = isPlanSlug(planInput)
      ? planInput
      : await this.defaultPlan(tenantId);
    const pkg = findPlanPackage(plan, months);
    if (!pkg) throw new BadRequestException('بسته‌ی اشتراک نامعتبر است');
    await this.assertNotDowngrade(tenantId, plan);

    const setting = await this.getPlatformPayment();
    if (!setting.enabled) {
      throw new BadRequestException('خرید آنلاین اشتراک هنوز فعال نشده است');
    }

    const payload: PurchaseTokenPayload = {
      tenantId,
      months: pkg.months,
      amount: pkg.price,
      plan,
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
    const gateway = createGateway(setting.gateway, setting.merchantId);
    const { paymentUrl } = await gateway.request({
      orderId: tenantId,
      amount: pkg.price,
      description: `خرید ${PLANS[plan].name} — اشتراک ${pkg.months} ماهه`,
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
    const plan = isPlanSlug(payload.plan) ? payload.plan : null;
    const setting = await this.getPlatformPayment();

    // درگاه واقعی: مبلغ باید نزد زرین‌پال هم تأیید شود (جلوگیری از جعل)
    let gatewayName = 'MOCK';
    let refId = 'TEST-' + Date.now();
    if (!setting.testMode) {
      if (!authority || !setting.merchantId) return failed;
      const gateway = createGateway(setting.gateway, setting.merchantId);
      // orderId = tenantId (هنگام request همین فرستاده شد) تا trackId پرداخت
      // یک فروشگاه دیگر با همان مبلغ روی این توکن replay نشود
      const result = await gateway.verify({ authority, amount, orderId: tenantId });
      if (!result.success) return failed;
      gatewayName = setting.gateway;
      refId = result.refId ?? authority;

      // بازگشت تکراری (رفرش/باز کردن دوباره‌ی لینک) → اشتراک دوباره تمدید نشود
      if (result.alreadyVerified) {
        const done = await this.prisma.payment.findFirst({
          where: { gateway: gatewayName, refId, status: 'SUCCESS' },
          select: { id: true },
        });
        if (done) {
          return `${panel}/dashboard/subscription?status=ok&months=${months}${plan ? `&plan=${plan}` : ''}`;
        }
      }
    }

    const sub = await this.grantPlan(tenantId, plan, months);
    await this.prisma.payment.create({
      data: {
        subscriptionId: sub.id,
        amount,
        status: 'SUCCESS',
        gateway: gatewayName,
        refId,
      },
    });

    return `${panel}/dashboard/subscription?status=ok&months=${months}${plan ? `&plan=${plan}` : ''}`;
  }

  /**
   * اشتراک یک فروشگاه را روی یک پلن به‌اندازه‌ی months تمدید/فعال می‌کند (بدون پرداخت).
   * برای جریان پرداخت و اعطای دستی ادمین مشترک است.
   *
   * - plan = null: همان پلن فعلی می‌ماند (پلن شروع اگر اشتراکی نیست).
   * - همان پلن و اشتراک فعال: از تاریخ انقضای فعلی تمدید می‌شود.
   * - پلن متفاوت و اشتراک پولی فعال: باقی‌مانده‌ی دوره‌ی قبلی به نسبت قیمت دو پلن
   *   به روز تبدیل می‌شود (مثلاً ۳۰ روز شروع ≈ ۱۵ روز رشد)، بعد months اضافه می‌شود.
   *   این‌طوری ارتقای ارزان با تمدید طولانی پلن پایین ممکن نیست و پول کسی هم نمی‌سوزد.
   * - تریال یا اشتراک منقضی: از همین لحظه.
   */
  async grantPlan(tenantId: string, plan: PlanSlug | null, months: number) {
    const now = new Date();
    const existing = await this.prisma.subscription.findUnique({
      where: { tenantId },
      include: { plan: { select: { slug: true, priceMonthly: true } } },
    });

    const currentSlug = existing?.plan?.slug ?? null;
    const target: PlanSlug =
      plan ?? (isPlanSlug(currentSlug) ? currentSlug : 'start');
    const planId = await this.ensurePlanId(target);

    const activePaid =
      !!existing &&
      existing.status === 'ACTIVE' &&
      !existing.isTrial &&
      existing.expiresAt > now;

    let base = now;
    if (activePaid && existing) {
      if (currentSlug === target) {
        base = existing.expiresAt;
      } else {
        const oldMonthly = isPlanSlug(currentSlug)
          ? PLANS[currentSlug].perMonth[1]
          : currentSlug === LEGACY_PLAN_SLUG
            ? LEGACY_MONTHLY_PRICE
            : Number(existing.plan?.priceMonthly ?? 0) || LEGACY_MONTHLY_PRICE;
        const newMonthly = PLANS[target].perMonth[1];
        const remaining = existing.expiresAt.getTime() - now.getTime();
        const credit = Math.floor((remaining * oldMonthly) / newMonthly / DAY_MS) * DAY_MS;
        base = new Date(now.getTime() + Math.max(0, credit));
      }
    }
    const expiresAt = new Date(base);
    expiresAt.setMonth(expiresAt.getMonth() + months);

    const sub = await this.prisma.subscription.upsert({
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
    this.access.invalidate(tenantId);
    return sub;
  }

  /** سازگاری با کد قدیمی: تمدید روی همان پلن فعلی */
  grantMonths(tenantId: string, months: number) {
    return this.grantPlan(tenantId, null, months);
  }

  /**
   * فقط پلن را عوض می‌کند، بدون تغییر تاریخ‌ها (تصمیم دستی ادمین).
   * اگر فروشگاه اشتراکی ندارد، خطا می‌دهد (اول باید اشتراک اعطا شود).
   */
  async setPlan(tenantId: string, plan: PlanSlug) {
    const planId = await this.ensurePlanId(plan);
    const sub = await this.prisma.subscription.update({
      where: { tenantId },
      data: { planId },
    });
    this.access.invalidate(tenantId);
    return sub;
  }

  /**
   * اعطای نسخه‌ی آزمایشی رایگان (TRIAL_DAYS = ۱۴ روز) هنگام ساخت اولین فروشگاه.
   * با upsertِ بدون‌بازنویسی؛ اگر فروشگاه از قبل اشتراک دارد دست نمی‌خورد.
   */
  async grantTrial(tenantId: string) {
    const planId = await this.ensurePlanId(TRIAL_PLAN_SLUG);
    const now = new Date();
    const expiresAt = trialExpiry(now);

    const sub = await this.prisma.subscription.upsert({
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
    this.access.invalidate(tenantId);
    return sub;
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
