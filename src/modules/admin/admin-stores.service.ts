import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SmsService } from '../sms/sms.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { PlanAccessService } from '../plans/plan-access.service';
import { TRIAL_DAYS, TRIAL_PLAN_SLUG, PlanSlug, trialExpiry } from '../plans/plans.config';
import { RESERVED_SUBDOMAINS } from '../tenants/tenants.service';
import { normalizeIranMobile } from '../settings/settings.service';
import { normalizeThemeSettings } from '../../common/utils/theme-settings';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  BulkStatusDto,
  BulkTrialDto,
  CreateStoreDto,
  CreateUserDto,
  GrantSubscriptionDto,
  PaymentInputDto,
  ResetPasswordDto,
  ShippingInputDto,
  StoreSettingsInputDto,
  UpdateShippingInputDto,
  UpdateStoreDto,
  UpdateSubscriptionDto,
  UpdateUserDto,
} from './dto/admin-store.dto';

const IRAN_MOBILE = /^09\d{9}$/;
const DAY_MS = 86_400_000;

/** حروف بدون ابهام (بدون 0/O و 1/l/I) برای رمزهای تصادفی قابل‌خواندن */
const PASS_CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** صفحات پایه‌ای که با گزینه‌ی starterPages برای فروشگاه جدید ساخته می‌شوند */
function starterPages(storeName: string, phone?: string, address?: string) {
  const contactLines = [
    phone ? `تلفن: ${phone}` : null,
    address ? `نشانی: ${address}` : null,
  ].filter(Boolean);
  return [
    {
      slug: 'about',
      title: 'درباره ما',
      body: `به فروشگاه ${storeName} خوش آمدید.\n\nاین متن نمونه است؛ از پنل فروشگاه می‌توانید داستان، ارزش‌ها و تفاوت کسب‌وکارتان را این‌جا بنویسید.`,
      sortOrder: 1,
    },
    {
      slug: 'contact',
      title: 'تماس با ما',
      body: [
        `برای ارتباط با ${storeName} از راه‌های زیر استفاده کنید.`,
        ...contactLines,
      ].join('\n\n'),
      sortOrder: 2,
    },
    {
      slug: 'terms',
      title: 'قوانین و مقررات',
      body: 'ثبت سفارش در این فروشگاه به معنی پذیرش قوانین زیر است.\n\n۱. قیمت‌ها به تومان و شامل مالیات بر ارزش افزوده (در صورت اعمال) است.\n۲. سفارش پس از تأیید پرداخت پردازش می‌شود.\n۳. شرایط مرجوعی کالا در صفحه‌ی سوالات متداول آمده است.\n\nاین متن نمونه است و باید توسط فروشنده ویرایش شود.',
      sortOrder: 3,
    },
    {
      slug: 'faq',
      title: 'سوالات متداول',
      body: 'سفارش من چه زمانی ارسال می‌شود؟\nمعمولاً ۱ تا ۳ روز کاری پس از ثبت سفارش.\n\nآیا امکان مرجوع کردن کالا وجود دارد؟\nبله، تا ۷ روز پس از دریافت در صورت سالم بودن کالا.\n\nاین متن نمونه است و باید توسط فروشنده ویرایش شود.',
      sortOrder: 4,
    },
  ];
}

export interface ReadinessItem {
  key: string;
  label: string;
  done: boolean;
  optional?: boolean;
}

/**
 * ساخت و مدیریت کامل فروشگاه‌ها از سمت سوپرادمین.
 *
 * برخلاف سرویس‌های پنل فروشنده، این‌جا tenant از CLS نمی‌آید؛ شناسه‌ی
 * فروشگاه صراحتاً از مسیر گرفته می‌شود و همه‌ی کوئری‌ها با prisma خام و
 * فیلتر tenantId صریح نوشته شده‌اند.
 */
@Injectable()
export class AdminStoresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sms: SmsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly config: ConfigService,
    private readonly access: PlanAccessService,
  ) {}

  // ───────────── کمکی‌ها ─────────────

  private platformDomain() {
    return (
      this.config.get<string>('PLATFORM_DOMAIN') ??
      this.config.get<string>('platformDomain') ??
      'nexcart.ir'
    );
  }

  private dashboardUrl() {
    return (
      this.config.get<string>('FRONTEND_URL') ?? 'https://dash.nexcart.ir'
    ).replace(/\/+$/, '');
  }

  private storeUrl(subdomain: string) {
    return `https://${subdomain}.${this.platformDomain()}`;
  }

  private log(
    actor: AuthUser | undefined,
    action: string,
    tenantId: string | undefined,
    meta?: Record<string, any>,
    targetType = 'Tenant',
    targetId?: string,
  ) {
    return this.audit.log({
      actorId: actor?.userId,
      actorEmail: actor?.email,
      role: actor?.role,
      action,
      targetType,
      targetId: targetId ?? tenantId,
      tenantId,
      meta,
    });
  }

  private generatePassword(len = 10) {
    let out = '';
    for (let i = 0; i < len; i++) out += PASS_CHARS[randomInt(PASS_CHARS.length)];
    return out;
  }

  private cleanMobile(raw: string, field = 'شماره موبایل') {
    const p = normalizeIranMobile(raw);
    if (!IRAN_MOBILE.test(p)) {
      throw new BadRequestException(`${field} معتبر نیست (مثال: 09123456789)`);
    }
    return p;
  }

  /** ایمیل جایگزین برای فروشنده‌ای که ایمیل ندارد (User.email یکتا و اجباری است) */
  private placeholderEmail(phone: string) {
    return `${phone}@sellers.${this.platformDomain()}`;
  }

  private cleanSmsPhones(input?: string[]) {
    if (!input) return undefined;
    const out: string[] = [];
    for (const raw of input) {
      if (!String(raw ?? '').trim()) continue;
      const p = this.cleanMobile(String(raw), `شماره «${raw}»`);
      if (!out.includes(p)) out.push(p);
    }
    if (out.length > 3) {
      throw new BadRequestException('حداکثر ۳ شماره برای اعلان سفارش مجاز است');
    }
    return out;
  }

  /** اعتبارسنجی ساب‌دامین؛ excludeTenantId برای ویرایش همان فروشگاه */
  private async assertSubdomainFree(subdomain: string, excludeTenantId?: string) {
    if (RESERVED_SUBDOMAINS.has(subdomain)) {
      throw new BadRequestException('این ساب‌دامین رزرو شده است');
    }
    const existing = await this.prisma.tenant.findUnique({
      where: { subdomain },
      select: { id: true },
    });
    if (existing && existing.id !== excludeTenantId) {
      throw new ConflictException('این ساب‌دامین قبلاً گرفته شده است');
    }
  }

  private async getTenantOr404(id: string) {
    const t = await this.prisma.tenant.findUnique({
      where: { id },
      select: { id: true, name: true, subdomain: true, ownerId: true },
    });
    if (!t) throw new NotFoundException('فروشگاه پیدا نشد');
    return t;
  }

  /** فیلدهای StoreSettings را از DTO جدا می‌کند (فقط کلیدهای تعریف‌شده) */
  private settingsData(dto?: StoreSettingsInputDto) {
    if (!dto) return {};
    const data: Record<string, any> = {};
    for (const [k, v] of Object.entries(dto)) {
      if (v === undefined) continue;
      data[k] = typeof v === 'string' ? v.trim() || null : v;
    }
    if (dto.orderSmsPhones !== undefined) {
      data.orderSmsPhones = this.cleanSmsPhones(dto.orderSmsPhones);
    }
    return data;
  }

  // ───────────── بررسی ساب‌دامین (برای فرم) ─────────────

  async checkSubdomain(raw: string) {
    const subdomain = String(raw ?? '').trim().toLowerCase();
    if (subdomain.length < 3 || subdomain.length > 40) {
      return { subdomain, available: false, reason: 'طول ساب‌دامین باید ۳ تا ۴۰ کاراکتر باشد' };
    }
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(subdomain)) {
      return {
        subdomain,
        available: false,
        reason: 'فقط حروف کوچک انگلیسی، عدد و خط تیره (نه در ابتدا/انتها)',
      };
    }
    if (RESERVED_SUBDOMAINS.has(subdomain)) {
      return { subdomain, available: false, reason: 'این ساب‌دامین رزرو شده است' };
    }
    const taken = await this.prisma.tenant.findUnique({
      where: { subdomain },
      select: { id: true },
    });
    return {
      subdomain,
      available: !taken,
      reason: taken ? 'این ساب‌دامین قبلاً گرفته شده است' : null,
      url: this.storeUrl(subdomain),
    };
  }

  // ───────────── ساخت فروشگاه ─────────────

  async createStore(dto: CreateStoreDto, actor: AuthUser) {
    const subdomain = dto.store.subdomain.trim().toLowerCase();
    await this.assertSubdomainFree(subdomain);

    // ── مالک ──
    let ownerPlan:
      | { kind: 'existing'; id: string }
      | {
          kind: 'new';
          fullName: string;
          phone: string;
          email: string;
          password: string;
          passwordHash: string;
          generated: boolean;
        };

    if (dto.owner.mode === 'existing') {
      const user = await this.prisma.user.findUnique({
        where: { id: dto.owner.userId! },
        select: { id: true, role: true },
      });
      if (!user) throw new NotFoundException('کاربر مالک پیدا نشد');
      if (user.role === 'SUPER_ADMIN') {
        throw new BadRequestException('حساب سوپرادمین نمی‌تواند مالک فروشگاه باشد');
      }
      ownerPlan = { kind: 'existing', id: user.id };
    } else {
      const phone = this.cleanMobile(dto.owner.phone!);
      const email = (dto.owner.email?.trim().toLowerCase() || this.placeholderEmail(phone));
      const [byPhone, byEmail] = await Promise.all([
        this.prisma.user.findUnique({ where: { phone }, select: { id: true } }),
        this.prisma.user.findUnique({ where: { email }, select: { id: true } }),
      ]);
      if (byPhone) {
        throw new ConflictException(
          'کاربری با این شماره وجود دارد؛ گزینه‌ی «کاربر موجود» را انتخاب کنید',
        );
      }
      if (byEmail) throw new ConflictException('این ایمیل قبلاً ثبت شده است');
      const generated = !dto.owner.password;
      const password = dto.owner.password || this.generatePassword();
      ownerPlan = {
        kind: 'new',
        fullName: dto.owner.fullName!.trim(),
        phone,
        email,
        password,
        passwordHash: await bcrypt.hash(password, 10),
        generated,
      };
    }

    // ── پرداخت آنلاین واقعی بدون مرچنت‌کد معنی ندارد ──
    if (dto.payment?.enabled && dto.payment.testMode === false && !dto.payment.merchantId?.trim()) {
      throw new BadRequestException('برای درگاه واقعی، مرچنت‌کد زرین‌پال را وارد کنید');
    }

    const settings = this.settingsData(dto.settings);
    if (settings.orderSmsEnabled && !(settings.orderSmsPhones?.length)) {
      throw new BadRequestException('برای فعال‌سازی اعلان سفارش حداقل یک شماره وارد کنید');
    }

    // پلن پایه‌ی اشتراک (idempotent) — بیرون از تراکنش
    const planSlug: PlanSlug =
      dto.subscription.plan ?? (dto.subscription.mode === 'trial' ? TRIAL_PLAN_SLUG : 'start');
    const planId =
      dto.subscription.mode === 'none' ? null : await this.subscriptions.ensurePlanId(planSlug);

    const result = await this.prisma.$transaction(async (tx) => {
      // ۱) مالک
      let owner: { id: string; email: string; phone: string | null; fullName: string | null };
      if (ownerPlan.kind === 'existing') {
        owner = await tx.user.findUniqueOrThrow({
          where: { id: ownerPlan.id },
          select: { id: true, email: true, phone: true, fullName: true },
        });
      } else {
        owner = await tx.user.create({
          data: {
            email: ownerPlan.email,
            phone: ownerPlan.phone,
            fullName: ownerPlan.fullName,
            passwordHash: ownerPlan.passwordHash,
            role: 'OWNER',
          },
          select: { id: true, email: true, phone: true, fullName: true },
        });
      }

      // ۲) فروشگاه
      const tenant = await tx.tenant.create({
        data: {
          ownerId: owner.id,
          name: dto.store.name.trim(),
          subdomain,
          status: dto.store.status ?? 'ACTIVE',
          logoUrl: dto.store.logoUrl?.trim() || null,
          themeSettings: normalizeThemeSettings(dto.store.themeSettings ?? {}) as any,
        },
        select: { id: true, name: true, subdomain: true, status: true },
      });

      // ۳) تنظیمات فروشگاه (همیشه ساخته می‌شود تا پنل رکورد خالی نبیند)
      await tx.storeSettings.create({ data: { tenantId: tenant.id, ...settings } });

      // ۴) روش‌های ارسال
      if (dto.shipping?.length) {
        await tx.shippingMethod.createMany({
          data: dto.shipping.map((s, i) => ({
            tenantId: tenant.id,
            name: s.name.trim(),
            type: s.type ?? 'FLAT',
            cost: s.cost ?? 0,
            freeAbove: s.type === 'FREE_ABOVE' ? (s.freeAbove ?? null) : null,
            isActive: s.isActive ?? true,
            sortOrder: s.sortOrder ?? i,
          })),
        });
      }

      // ۵) درگاه پرداخت فروشگاه
      if (dto.payment) {
        await tx.paymentSetting.create({
          data: {
            tenantId: tenant.id,
            gateway: dto.payment.gateway || 'ZARINPAL',
            merchantId: dto.payment.merchantId?.trim() || null,
            enabled: dto.payment.enabled ?? false,
            testMode: dto.payment.testMode ?? true,
          },
        });
      }

      // ۶) صفحات پایه
      if (dto.starterPages) {
        await tx.page.createMany({
          data: starterPages(tenant.name, settings.phone, settings.address).map((p) => ({
            tenantId: tenant.id,
            ...p,
          })),
        });
      }

      // ۷) اشتراک
      let subscription: { expiresAt: Date; isTrial: boolean } | null = null;
      if (planId && dto.subscription.mode !== 'none') {
        const now = new Date();
        let expiresAt = new Date(now);
        if (dto.subscription.mode === 'trial') expiresAt = trialExpiry(now);
        else expiresAt.setMonth(expiresAt.getMonth() + dto.subscription.months!);
        const sub = await tx.subscription.create({
          data: {
            tenantId: tenant.id,
            planId,
            status: 'ACTIVE',
            isTrial: dto.subscription.mode === 'trial',
            startedAt: now,
            expiresAt,
          },
        });
        subscription = { expiresAt: sub.expiresAt, isTrial: sub.isTrial };

        const paid = Math.round(dto.subscription.paidAmount ?? 0);
        if (dto.subscription.mode === 'months' && paid > 0) {
          await tx.payment.create({
            data: {
              subscriptionId: sub.id,
              amount: paid,
              status: 'SUCCESS',
              gateway: 'MANUAL',
              refId: `ADMIN-${Date.now()}`,
            },
          });
        }
      }

      return { owner, tenant, subscription };
    });

    const { owner, tenant, subscription } = result;

    await this.log(actor, 'store.create', tenant.id, {
      name: tenant.name,
      subdomain: tenant.subdomain,
      ownerEmail: owner.email,
      newOwner: ownerPlan.kind === 'new',
      subscription: dto.subscription.mode,
      plan: dto.subscription.mode === 'none' ? null : planSlug,
      months: dto.subscription.months ?? null,
      paidAmount: dto.subscription.paidAmount ?? 0,
    });
    if (dto.note?.trim()) {
      await this.log(actor, 'store.note', tenant.id, { text: dto.note.trim() });
    }

    // ── پیامک خوش‌آمد ──
    let sms: { ok: boolean; error?: string } | null = null;
    if (dto.notify?.welcomeSms && owner.phone) {
      const lines = [
        `سلام ${owner.fullName ?? ''}`.trim() + '،',
        `فروشگاه «${tenant.name}» در نکس‌کارت ساخته شد.`,
        `آدرس فروشگاه: ${this.storeUrl(tenant.subdomain)}`,
        `ورود به پنل: ${this.dashboardUrl().replace(/^https?:\/\//, '')} با همین شماره موبایل`,
      ];
      if (dto.notify.includePassword && ownerPlan.kind === 'new') {
        lines.push(`رمز عبور: ${ownerPlan.password}`);
      }
      sms = await this.sms.sendResult(owner.phone, lines.join('\n'));
    }

    return {
      store: {
        ...tenant,
        url: this.storeUrl(tenant.subdomain),
      },
      owner: {
        ...owner,
        isNew: ownerPlan.kind === 'new',
        placeholderEmail:
          ownerPlan.kind === 'new' && owner.email === this.placeholderEmail(owner.phone ?? ''),
      },
      // رمز فقط یک‌بار و فقط برای کاربر تازه برگردانده می‌شود
      password: ownerPlan.kind === 'new' ? ownerPlan.password : null,
      passwordGenerated: ownerPlan.kind === 'new' ? ownerPlan.generated : false,
      subscription,
      sms,
      dashboardUrl: this.dashboardUrl(),
    };
  }

  // ───────────── پیکربندی کامل یک فروشگاه ─────────────

  async getConfig(id: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
        logoUrl: true,
        themeSettings: true,
        createdAt: true,
        owner: { select: { id: true, email: true, fullName: true, phone: true } },
        settings: true,
        paymentSetting: true,
        shippingMethods: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
        subscription: {
          select: {
            status: true,
            isTrial: true,
            startedAt: true,
            expiresAt: true,
            plan: { select: { slug: true, name: true, productLimit: true, customDomainAllowed: true } },
          },
        },
        domains: { select: { domain: true, status: true, sslStatus: true } },
        _count: { select: { products: true, pages: true, categories: true } },
      },
    });
    if (!tenant) throw new NotFoundException('فروشگاه پیدا نشد');

    const activeProducts = await this.prisma.product.count({
      where: { tenantId: id, status: 'ACTIVE', deletedAt: null },
    });

    const s = tenant.settings;
    const sub = tenant.subscription;
    const subActive = !!sub && sub.status === 'ACTIVE' && sub.expiresAt > new Date();
    const pay = tenant.paymentSetting;

    const readiness: ReadinessItem[] = [
      { key: 'status', label: 'فروشگاه فعال است', done: tenant.status === 'ACTIVE' },
      { key: 'subscription', label: 'اشتراک فعال دارد', done: subActive },
      { key: 'logo', label: 'لوگو بارگذاری شده', done: !!tenant.logoUrl },
      { key: 'contact', label: 'تلفن تماس فروشگاه ثبت شده', done: !!s?.phone },
      {
        key: 'shipping',
        label: 'حداقل یک روش ارسال فعال',
        done: tenant.shippingMethods.some((m) => m.isActive),
      },
      {
        key: 'payment',
        label: 'پرداخت آنلاین واقعی فعال',
        done: !!pay?.enabled && !pay.testMode && !!pay.merchantId,
      },
      { key: 'products', label: 'حداقل یک محصول فعال', done: activeProducts > 0 },
      {
        key: 'seo',
        label: 'توضیحات و عنوان سئو',
        done: !!(s?.description || s?.metaDescription),
        optional: true,
      },
      { key: 'pages', label: 'صفحات درباره/تماس', done: tenant._count.pages > 0, optional: true },
      { key: 'enamad', label: 'نماد اعتماد (اینماد)', done: !!s?.enamadCode, optional: true },
    ];
    const required = readiness.filter((r) => !r.optional);
    const score = Math.round(
      (required.filter((r) => r.done).length / required.length) * 100,
    );

    return {
      tenant: {
        id: tenant.id,
        name: tenant.name,
        subdomain: tenant.subdomain,
        status: tenant.status,
        logoUrl: tenant.logoUrl,
        themeSettings: normalizeThemeSettings(tenant.themeSettings ?? {}),
        createdAt: tenant.createdAt,
        url: this.storeUrl(tenant.subdomain),
      },
      owner: tenant.owner,
      settings: s ?? null,
      payment: pay ?? {
        gateway: 'ZARINPAL',
        merchantId: null,
        enabled: false,
        testMode: true,
      },
      shipping: tenant.shippingMethods.map((m) => ({
        ...m,
        cost: Number(m.cost),
        freeAbove: m.freeAbove == null ? null : Number(m.freeAbove),
      })),
      subscription: sub
        ? {
            status: sub.status,
            isTrial: sub.isTrial,
            startedAt: sub.startedAt,
            expiresAt: sub.expiresAt,
            active: subActive,
            planSlug: sub.plan?.slug ?? null,
            planName: sub.plan?.name ?? null,
          }
        : null,
      // امکانات و سقف‌های پلن فعلی (برای نمایش در پنل ادمین)
      plan: await this.planSummary(id, sub?.plan ?? null, tenant._count.products),
      domains: tenant.domains,
      counts: { ...tenant._count, activeProducts },
      readiness: { score, items: readiness },
    };
  }

  // ───────────── ویرایش اطلاعات و ظاهر ─────────────

  async updateStore(id: string, dto: UpdateStoreDto, actor: AuthUser) {
    const current = await this.prisma.tenant.findUnique({
      where: { id },
      select: { id: true, name: true, subdomain: true, ownerId: true, themeSettings: true },
    });
    if (!current) throw new NotFoundException('فروشگاه پیدا نشد');

    const data: Prisma.TenantUncheckedUpdateInput = {};
    const changes: Record<string, any> = {};

    if (dto.name !== undefined && dto.name.trim() !== current.name) {
      data.name = dto.name.trim();
      changes.name = { from: current.name, to: data.name };
    }
    if (dto.subdomain !== undefined) {
      const sub = dto.subdomain.trim().toLowerCase();
      if (sub !== current.subdomain) {
        await this.assertSubdomainFree(sub, id);
        data.subdomain = sub;
        changes.subdomain = { from: current.subdomain, to: sub };
      }
    }
    if (dto.logoUrl !== undefined) {
      data.logoUrl = dto.logoUrl.trim() || null;
      changes.logo = true;
    }
    if (dto.themeSettings !== undefined) {
      data.themeSettings = normalizeThemeSettings({
        ...((current.themeSettings as object) ?? {}),
        ...dto.themeSettings,
      }) as any;
      changes.theme = true;
    }
    if (dto.ownerId !== undefined && dto.ownerId !== current.ownerId) {
      const next = await this.prisma.user.findUnique({
        where: { id: dto.ownerId },
        select: { id: true, role: true, email: true },
      });
      if (!next) throw new NotFoundException('کاربر مقصد پیدا نشد');
      if (next.role === 'SUPER_ADMIN') {
        throw new BadRequestException('حساب سوپرادمین نمی‌تواند مالک فروشگاه باشد');
      }
      data.ownerId = next.id;
      changes.owner = { to: next.email };
    }

    if (!Object.keys(data).length) return this.getConfig(id);

    await this.prisma.tenant.update({ where: { id }, data });
    await this.log(actor, changes.owner ? 'store.transfer' : 'store.update', id, changes);
    return this.getConfig(id);
  }

  async updateSettings(id: string, dto: StoreSettingsInputDto, actor: AuthUser) {
    await this.getTenantOr404(id);
    const data = this.settingsData(dto);

    if (data.orderSmsEnabled === true) {
      const phones =
        data.orderSmsPhones ??
        (
          await this.prisma.storeSettings.findUnique({
            where: { tenantId: id },
            select: { orderSmsPhones: true },
          })
        )?.orderSmsPhones ??
        [];
      if (!phones.length) {
        throw new BadRequestException('برای فعال‌سازی اعلان سفارش حداقل یک شماره وارد کنید');
      }
    }

    const saved = await this.prisma.storeSettings.upsert({
      where: { tenantId: id },
      create: { tenantId: id, ...data },
      update: data,
    });
    await this.log(actor, 'store.settings.update', id, { fields: Object.keys(data) });
    return saved;
  }

  async updatePayment(id: string, dto: PaymentInputDto, actor: AuthUser) {
    await this.getTenantOr404(id);
    const current = await this.prisma.paymentSetting.findUnique({ where: { tenantId: id } });
    const next = {
      gateway: dto.gateway ?? current?.gateway ?? 'ZARINPAL',
      merchantId:
        dto.merchantId !== undefined ? dto.merchantId.trim() || null : current?.merchantId ?? null,
      enabled: dto.enabled ?? current?.enabled ?? false,
      testMode: dto.testMode ?? current?.testMode ?? true,
    };
    if (next.enabled && !next.testMode && !next.merchantId) {
      throw new BadRequestException('برای درگاه واقعی، مرچنت‌کد زرین‌پال را وارد کنید');
    }
    const saved = await this.prisma.paymentSetting.upsert({
      where: { tenantId: id },
      create: { tenantId: id, ...next },
      update: next,
    });
    await this.log(actor, 'store.payment.update', id, {
      enabled: saved.enabled,
      testMode: saved.testMode,
      hasMerchant: !!saved.merchantId,
    });
    return saved;
  }

  // ───────────── روش‌های ارسال ─────────────

  async addShipping(id: string, dto: ShippingInputDto, actor: AuthUser) {
    await this.getTenantOr404(id);
    const count = await this.prisma.shippingMethod.count({ where: { tenantId: id } });
    const m = await this.prisma.shippingMethod.create({
      data: {
        tenantId: id,
        name: dto.name.trim(),
        type: dto.type ?? 'FLAT',
        cost: dto.cost ?? 0,
        freeAbove: dto.type === 'FREE_ABOVE' ? (dto.freeAbove ?? null) : null,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? count,
      },
    });
    await this.log(actor, 'store.shipping.create', id, { name: m.name });
    return m;
  }

  private async getShippingOr404(id: string, methodId: string) {
    const m = await this.prisma.shippingMethod.findFirst({
      where: { id: methodId, tenantId: id },
    });
    if (!m) throw new NotFoundException('روش ارسال پیدا نشد');
    return m;
  }

  async updateShipping(id: string, methodId: string, dto: UpdateShippingInputDto, actor: AuthUser) {
    const current = await this.getShippingOr404(id, methodId);
    const type = dto.type ?? current.type;
    const m = await this.prisma.shippingMethod.update({
      where: { id: methodId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.type !== undefined ? { type: dto.type } : {}),
        ...(dto.cost !== undefined ? { cost: dto.cost } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        freeAbove:
          type === 'FREE_ABOVE'
            ? dto.freeAbove !== undefined
              ? dto.freeAbove
              : current.freeAbove
            : null,
      },
    });
    await this.log(actor, 'store.shipping.update', id, { name: m.name });
    return m;
  }

  async removeShipping(id: string, methodId: string, actor: AuthUser) {
    const m = await this.getShippingOr404(id, methodId);
    await this.prisma.shippingMethod.delete({ where: { id: methodId } });
    await this.log(actor, 'store.shipping.delete', id, { name: m.name });
    return { ok: true };
  }

  /** خلاصه‌ی پلن برای پنل ادمین: امکانات، سقف‌ها و مصرف */
  private async planSummary(
    tenantId: string,
    plan: { slug: string; name: string; productLimit: number | null; customDomainAllowed: boolean } | null,
    productCount: number,
  ) {
    const a = this.access.resolve(plan);
    const [products, members] = await Promise.all([
      this.prisma.product.count({ where: { tenantId, deletedAt: null } }),
      this.prisma.tenantMember.count({ where: { tenantId } }),
    ]);
    return {
      slug: a.slug,
      name: a.name,
      legacy: a.legacy,
      features: a.features,
      limits: a.limits,
      usage: { products, users: members + 1, productsIncludingDeleted: productCount },
    };
  }

  // ───────────── اشتراک ─────────────

  /** تمدید n ماهه + ثبت اختیاری پرداخت دستی (خارج از درگاه) */
  async grantSubscription(id: string, dto: GrantSubscriptionDto, actor: AuthUser) {
    const tenant = await this.getTenantOr404(id);
    const before = await this.prisma.subscription.findUnique({
      where: { tenantId: id },
      select: { expiresAt: true, plan: { select: { slug: true } } },
    });
    const sub = await this.subscriptions.grantPlan(id, dto.plan ?? null, dto.months);
    const paid = Math.round(dto.paidAmount ?? 0);
    if (paid > 0) {
      await this.prisma.payment.create({
        data: {
          subscriptionId: sub.id,
          amount: paid,
          status: 'SUCCESS',
          gateway: 'MANUAL',
          refId: `ADMIN-${Date.now()}`,
        },
      });
    }
    await this.log(actor, 'subscription.grant', id, {
      name: tenant.name,
      months: dto.months,
      plan: dto.plan ?? before?.plan?.slug ?? null,
      fromPlan: before?.plan?.slug ?? null,
      fromExpiresAt: before?.expiresAt ?? null,
      toExpiresAt: sub.expiresAt,
      paidAmount: paid,
      note: dto.note?.trim() || undefined,
    });
    return { expiresAt: sub.expiresAt, status: sub.status, plan: dto.plan ?? before?.plan?.slug ?? null };
  }

  /** تنظیم دقیق تاریخ انقضا / وضعیت اشتراک */
  async updateSubscription(id: string, dto: UpdateSubscriptionDto, actor: AuthUser) {
    const tenant = await this.getTenantOr404(id);
    const existing = await this.prisma.subscription.findUnique({
      where: { tenantId: id },
      include: { plan: { select: { slug: true } } },
    });
    const planId = dto.plan ? await this.subscriptions.ensurePlanId(dto.plan) : undefined;

    if (!existing) {
      if (!dto.expiresAt) {
        throw new BadRequestException('این فروشگاه اشتراک ندارد؛ تاریخ انقضا را مشخص کنید');
      }
      const created = await this.prisma.subscription.create({
        data: {
          tenantId: id,
          planId: planId ?? (await this.subscriptions.ensurePlanId('start')),
          status: dto.status ?? 'ACTIVE',
          isTrial: false,
          expiresAt: new Date(dto.expiresAt),
        },
      });
      this.access.invalidate(id);
      await this.log(actor, 'subscription.set', id, {
        name: tenant.name,
        expiresAt: created.expiresAt,
        status: created.status,
        plan: dto.plan ?? 'start',
      });
      return created;
    }
    const updated = await this.prisma.subscription.update({
      where: { tenantId: id },
      data: {
        ...(dto.expiresAt ? { expiresAt: new Date(dto.expiresAt) } : {}),
        ...(dto.status ? { status: dto.status } : {}),
        ...(planId ? { planId } : {}),
      },
    });
    this.access.invalidate(id);
    await this.log(actor, 'subscription.set', id, {
      name: tenant.name,
      from: { expiresAt: existing.expiresAt, status: existing.status, plan: existing.plan?.slug ?? null },
      to: { expiresAt: updated.expiresAt, status: updated.status, plan: dto.plan ?? existing.plan?.slug ?? null },
    });
    return updated;
  }

  // ───────────── یادداشت‌ها و تاریخچه ─────────────

  timeline(id: string) {
    return this.prisma.auditLog.findMany({
      where: { tenantId: id },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });
  }

  async addNote(id: string, text: string, actor: AuthUser) {
    await this.getTenantOr404(id);
    await this.log(actor, 'store.note', id, { text: text.trim() });
    return { ok: true };
  }

  // ───────────── کاربران (فروشنده‌ها) ─────────────

  async listUsers(params: { search?: string; page?: number; limit?: number; role?: string }) {
    const take = Math.min(Math.max(params.limit ?? 30, 1), 100);
    const page = Math.max(params.page ?? 1, 1);
    const where: Prisma.UserWhereInput = {};
    if (params.role === 'OWNER' || params.role === 'SUPER_ADMIN') where.role = params.role;
    const q = params.search?.trim();
    if (q) {
      const phoneQ = normalizeIranMobile(q);
      where.OR = [
        { fullName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: phoneQ || q } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take,
        take,
        select: {
          id: true,
          email: true,
          fullName: true,
          phone: true,
          role: true,
          createdAt: true,
          tenants: {
            select: { id: true, name: true, subdomain: true, status: true },
            orderBy: { createdAt: 'desc' },
          },
          _count: { select: { memberships: true } },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    const domain = this.platformDomain();
    return {
      total,
      page,
      pages: Math.max(1, Math.ceil(total / take)),
      items: items.map((u) => ({
        ...u,
        placeholderEmail: u.email.endsWith(`@sellers.${domain}`),
      })),
    };
  }

  async createUser(dto: CreateUserDto, actor: AuthUser) {
    const phone = this.cleanMobile(dto.phone);
    const email = dto.email?.trim().toLowerCase() || this.placeholderEmail(phone);
    const [byPhone, byEmail] = await Promise.all([
      this.prisma.user.findUnique({ where: { phone }, select: { id: true } }),
      this.prisma.user.findUnique({ where: { email }, select: { id: true } }),
    ]);
    if (byPhone) throw new ConflictException('این شماره قبلاً ثبت شده است');
    if (byEmail) throw new ConflictException('این ایمیل قبلاً ثبت شده است');

    const password = dto.password || this.generatePassword();
    const user = await this.prisma.user.create({
      data: {
        fullName: dto.fullName.trim(),
        phone,
        email,
        passwordHash: await bcrypt.hash(password, 10),
        role: 'OWNER',
      },
      select: { id: true, email: true, fullName: true, phone: true, role: true },
    });
    await this.log(actor, 'user.create', undefined, { email: user.email, phone }, 'User', user.id);
    return { user, password, passwordGenerated: !dto.password };
  }

  async updateUser(userId: string, dto: UpdateUserDto, actor: AuthUser) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('کاربر پیدا نشد');
    if (user.role === 'SUPER_ADMIN' && user.id !== actor.userId) {
      throw new BadRequestException('ویرایش حساب سوپرادمین دیگر مجاز نیست');
    }
    const data: Prisma.UserUpdateInput = {};
    if (dto.fullName !== undefined) data.fullName = dto.fullName.trim() || null;
    if (dto.phone !== undefined) {
      const phone = this.cleanMobile(dto.phone);
      if (phone !== user.phone) {
        const taken = await this.prisma.user.findUnique({ where: { phone }, select: { id: true } });
        if (taken) throw new ConflictException('این شماره متعلق به کاربر دیگری است');
        data.phone = phone;
      }
    }
    if (dto.email) {
      const email = dto.email.trim().toLowerCase();
      if (email !== user.email) {
        const taken = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
        if (taken) throw new ConflictException('این ایمیل متعلق به کاربر دیگری است');
        data.email = email;
      }
    }
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data,
      select: { id: true, email: true, fullName: true, phone: true, role: true },
    });
    await this.log(actor, 'user.update', undefined, { fields: Object.keys(data) }, 'User', userId);
    return updated;
  }

  async resetPassword(userId: string, dto: ResetPasswordDto, actor: AuthUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, phone: true, email: true },
    });
    if (!user) throw new NotFoundException('کاربر پیدا نشد');
    if (user.role === 'SUPER_ADMIN') {
      throw new BadRequestException('تغییر رمز سوپرادمین از این بخش مجاز نیست');
    }
    const password = dto.password || this.generatePassword();
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: await bcrypt.hash(password, 10) },
    });

    let sms: { ok: boolean; error?: string } | null = null;
    if (dto.sendSms) {
      if (!user.phone) throw new BadRequestException('این کاربر شماره موبایل ندارد');
      sms = await this.sms.sendResult(
        user.phone,
        `رمز جدید پنل نکس‌کارت شما: ${password}\nورود: ${this.dashboardUrl().replace(/^https?:\/\//, '')}`,
      );
    }
    await this.log(actor, 'user.password.reset', undefined, { email: user.email, sms: !!dto.sendSms }, 'User', userId);
    return { password, sms };
  }

  // ───────────── «نیاز به توجه» برای داشبورد ادمین ─────────────

  // ───────────── اقدام گروهی ─────────────

  /**
   * دوره‌ی آزمایشی TRIAL_DAYS روزه از همین لحظه برای فروشگاه‌های انتخابی.
   * - اشتراک پولیِ فعال هرگز بازنویسی نمی‌شود (رد با دلیل).
   * - اشتراک قبلی (آزمایشی/منقضی) با پلن رشد و تاریخ تازه جایگزین می‌شود.
   * - فروشگاه «در انتظار» در صورت درخواست فعال می‌شود؛ «معلق» دست نمی‌خورد.
   */
  async bulkTrial(dto: BulkTrialDto, actor: AuthUser) {
    const ids = [...new Set(dto.ids)];
    const now = new Date();
    const expiresAt = trialExpiry(now);
    const planId = await this.subscriptions.ensurePlanId(TRIAL_PLAN_SLUG);
    const tenants = await this.prisma.tenant.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        name: true,
        status: true,
        owner: { select: { phone: true } },
        subscription: { select: { status: true, isTrial: true, expiresAt: true } },
      },
    });

    const done: { id: string; name: string; expiresAt: Date; activated: boolean; notified: boolean }[] = [];
    const skipped: { id: string; name: string; reason: string }[] = [];
    for (const id of ids.filter((i) => !tenants.some((t) => t.id === i))) {
      skipped.push({ id, name: '—', reason: 'فروشگاه پیدا نشد' });
    }

    for (const t of tenants) {
      const s = t.subscription;
      if (s && s.status === 'ACTIVE' && !s.isTrial && s.expiresAt > now) {
        skipped.push({ id: t.id, name: t.name, reason: 'اشتراک پولی فعال دارد' });
        continue;
      }
      const activate = !!dto.activatePending && t.status === 'PENDING';
      await this.prisma.$transaction([
        this.prisma.subscription.upsert({
          where: { tenantId: t.id },
          create: { tenantId: t.id, planId, status: 'ACTIVE', isTrial: true, startedAt: now, expiresAt },
          update: { planId, status: 'ACTIVE', isTrial: true, startedAt: now, expiresAt },
        }),
        ...(activate
          ? [this.prisma.tenant.update({ where: { id: t.id }, data: { status: 'ACTIVE' } })]
          : []),
      ]);
      this.access.invalidate(t.id);

      // پیامک فقط وقتی فروشگاه واقعاً بالاست (در انتظار/معلق نه)
      const live = activate || t.status === 'ACTIVE';
      let notified = false;
      if (dto.notify && t.owner.phone && live) {
        const text =
          `${t.name}: فروشگاه شما در نکس‌کارت فعال است و ${TRIAL_DAYS.toLocaleString('fa-IR')} روز رایگان ` +
          `همه‌ی امکانات پلن رشد را دارید.\nورود به پنل: ${this.dashboardUrl().replace(/^https?:\/\//, '')}`;
        notified = (await this.sms.sendResult(t.owner.phone, text)).ok;
      }

      await this.log(actor, 'subscription.trial', t.id, {
        name: t.name,
        days: TRIAL_DAYS,
        fromExpiresAt: s?.expiresAt ?? null,
        fromTrial: s?.isTrial ?? null,
        toExpiresAt: expiresAt,
        activated: activate,
        notified,
      });
      done.push({ id: t.id, name: t.name, expiresAt, activated: activate, notified });
    }
    return { days: TRIAL_DAYS, done, skipped };
  }

  async bulkStatus(dto: BulkStatusDto, actor: AuthUser) {
    const ids = [...new Set(dto.ids)];
    const tenants = await this.prisma.tenant.findMany({
      where: { id: { in: ids }, status: { not: dto.status } },
      select: { id: true, name: true },
    });
    if (tenants.length) {
      await this.prisma.tenant.updateMany({
        where: { id: { in: tenants.map((t) => t.id) } },
        data: { status: dto.status },
      });
      for (const t of tenants) {
        await this.log(actor, `store.status.${dto.status.toLowerCase()}`, t.id, { name: t.name, bulk: true });
      }
    }
    return { changed: tenants.length, unchanged: ids.length - tenants.length };
  }

  async attention() {
    const now = new Date();
    const in7 = new Date(now.getTime() + 7 * DAY_MS);
    const ago30 = new Date(now.getTime() - 30 * DAY_MS);
    const ago24h = new Date(now.getTime() - DAY_MS);

    const tenantSel = {
      id: true,
      name: true,
      subdomain: true,
      owner: { select: { fullName: true, phone: true, email: true } },
    } as const;

    const ago2d = new Date(now.getTime() - 2 * DAY_MS);
    const [pending, expiring, expired, openTickets, errors24h, idleTrials] = await Promise.all([
      this.prisma.tenant.findMany({
        where: { status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { ...tenantSel, createdAt: true },
      }),
      this.prisma.subscription.findMany({
        where: { status: 'ACTIVE', expiresAt: { gt: now, lte: in7 } },
        orderBy: { expiresAt: 'asc' },
        take: 20,
        select: { expiresAt: true, isTrial: true, tenant: { select: tenantSel } },
      }),
      this.prisma.subscription.findMany({
        where: { expiresAt: { lte: now, gte: ago30 }, status: { in: ['ACTIVE', 'EXPIRED'] } },
        orderBy: { expiresAt: 'desc' },
        take: 20,
        select: { expiresAt: true, isTrial: true, tenant: { select: tenantSel } },
      }),
      this.prisma.supportTicket.count({ where: { status: 'OPEN' } }),
      this.prisma.errorLog.count({ where: { createdAt: { gte: ago24h } } }),
      // آزمایشی‌هایی که ۲ روز گذشته و هنوز هیچ محصولی نگذاشته‌اند → تماس و کمک به راه‌اندازی
      this.prisma.tenant.findMany({
        where: {
          createdAt: { lt: ago2d },
          subscription: { isTrial: true, status: 'ACTIVE', expiresAt: { gt: now } },
          products: { none: { deletedAt: null } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { ...tenantSel, createdAt: true, subscription: { select: { expiresAt: true } } },
      }),
    ]);

    const flat = (rows: typeof expiring) =>
      rows.map((r) => ({
        ...r.tenant,
        expiresAt: r.expiresAt,
        isTrial: r.isTrial,
        daysLeft: Math.ceil((r.expiresAt.getTime() - now.getTime()) / DAY_MS),
      }));

    return {
      pending,
      expiring: flat(expiring),
      expired: flat(expired),
      openTickets,
      errors24h,
      idleTrials: idleTrials.map(({ subscription, ...t }) => ({
        ...t,
        expiresAt: subscription?.expiresAt,
        daysLeft: subscription ? Math.ceil((subscription.expiresAt.getTime() - now.getTime()) / DAY_MS) : 0,
      })),
    };
  }
}
