import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { AuditService } from '../audit/audit.service';
import {
  AdminCustomersService,
  CustomerRow,
  SEGMENTS,
  SegmentKey,
} from '../admin/admin-customers.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

export type Audience =
  | 'ALL'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'PENDING'
  | 'SUBSCRIBED'
  | 'EXPIRED'
  | 'SEGMENT'
  | 'SELECTED'
  | 'MANUAL';

/** فیلترهای دسته‌بندی برای audience = SEGMENT (بین گروه‌ها AND، داخل هر گروه OR) */
export interface SegmentFilter {
  segments?: string[];
  plans?: string[];
  health?: string[];
}

export interface ResolvedRecipient {
  phone: string;
  tenantId: string | null;
  storeName: string | null;
  ownerName: string | null;
  /** فقط در حالت SEGMENT پر می‌شود (برای متغیرهای {plan} و {days}) */
  planName?: string | null;
  daysLeft?: number | null;
}

/** ارقام فارسی/عربی → انگلیسی (فروشنده‌ها شماره را با کیبورد فارسی می‌زنند) */
function toEnDigits(input: string): string {
  const fa = '۰۱۲۳۴۵۶۷۸۹';
  const ar = '٠١٢٣٤٥٦٧٨٩';
  return input.replace(/[۰-۹٠-٩]/g, (d) => {
    const i = fa.indexOf(d);
    return String(i >= 0 ? i : ar.indexOf(d));
  });
}

/**
 * نرمال‌سازی شماره‌ی موبایل ایران به فرمت 09xxxxxxxxx.
 * ورودی‌های پذیرفته‌شده: 09123456789 / +989123456789 / 00989123456789 /
 * 989123456789 / 9123456789 — با فاصله و خط تیره هم کار می‌کند.
 * اگر شماره معتبر نباشد null برمی‌گرداند (نه استثنا — ارسال گروهی نباید
 * به‌خاطر یک شماره‌ی خراب کلاً بخوابد).
 */
export function normalizePhone(raw?: string | null): string | null {
  if (!raw) return null;
  let s = toEnDigits(String(raw)).replace(/[\s\-()]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('0098')) s = s.slice(4);
  else if (s.startsWith('98') && s.length === 12) s = s.slice(2);
  if (s.startsWith('9') && s.length === 10) s = '0' + s;
  return /^09\d{9}$/.test(s) ? s : null;
}

/**
 * تعداد بخش‌های پیامک. متن فارسی UCS-2 است: ۷۰ کاراکتر تک‌بخشی،
 * ۶۷ کاراکتر برای هر بخش در پیام چندبخشی. لاتینِ خالص: ۱۶۰ / ۱۵۳.
 * برای برآورد هزینه لازم است — یک {store} بلند می‌تواند پیام یک‌بخشی را
 * بی‌سروصدا سه‌بخشی کند.
 */
export function smsParts(text: string): number {
  // طول را بر حسب واحد UTF-16 می‌شماریم — دقیقاً همان چیزی که UCS-2 می‌شمارد
  const len = text.length;
  if (len === 0) return 0;
  const latinOnly = /^[\x20-\x7E\r\n]*$/.test(text);
  const [single, multi] = latinOnly ? [160, 153] : [70, 67];
  return len <= single ? 1 : Math.ceil(len / multi);
}

/**
 * جایگذاری متغیرها. اگر فروشنده نام ثبت‌نکرده باشد، جای خالی نمی‌گذاریم —
 * «سلام  عزیز» بدتر از یک عبارت عمومی است.
 */
export function renderText(text: string, r: ResolvedRecipient): string {
  return text
    .replace(/\{store\}/g, r.storeName || 'فروشگاه شما')
    .replace(/\{name\}/g, r.ownerName || r.storeName || 'همکار گرامی')
    .replace(/\{plan\}/g, r.planName || 'پلن شما')
    .replace(/\{days\}/g, r.daysLeft != null ? String(Math.max(0, r.daysLeft)) : '؟')
    .replace(/\{phone\}/g, r.phone);
}

const MAX_TEXT = 1000;
const MAX_RECIPIENTS = 5000;

@Injectable()
export class AdminSmsService implements OnModuleInit {
  private readonly logger = new Logger('AdminSmsService');
  /** فاصله بین ارسال‌ها — سرویس‌دهنده را خفه نکنیم */
  private readonly delayMs: number;
  /** برای جلوگیری از اجرای همزمانِ یک broadcast در همین پروسه */
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly customers: AdminCustomersService,
  ) {
    this.delayMs = Number(config.get('SMS_BROADCAST_DELAY_MS') ?? 250);
  }

  /**
   * اگر سرور وسط یک ارسال ری‌استارت شده باشد، رکورد در SENDING گیر می‌کند.
   * از سر گرفتنِ خودکار خطرناک است (ممکن است چند نفر دو بار پیام بگیرند)،
   * پس علامت‌گذاری می‌کنیم و تصمیم را به ادمین می‌سپاریم.
   */
  async onModuleInit() {
    try {
      const stuck = await this.prisma.smsBroadcast.findMany({
        where: { status: { in: ['QUEUED', 'SENDING'] } },
        select: { id: true },
      });
      if (!stuck.length) return;
      const ids = stuck.map((b) => b.id);
      await this.prisma.smsRecipient.updateMany({
        where: { broadcastId: { in: ids }, status: 'PENDING' },
        data: { status: 'SKIPPED', error: 'ری‌استارت سرور' },
      });
      await this.prisma.smsBroadcast.updateMany({
        where: { id: { in: ids } },
        data: {
          status: 'FAILED',
          error: 'ارسال با ری‌استارت سرور نیمه‌کاره ماند',
          finishedAt: new Date(),
        },
      });
      this.logger.warn(`${ids.length} ارسال پیامکِ نیمه‌کاره علامت‌گذاری شد`);
    } catch (e) {
      this.logger.warn(`بازیابی وضعیت ارسال‌ها ناموفق: ${(e as Error).message}`);
    }
  }

  /** وضعیت سرویس پیامک (سرویس‌دهنده، سقف روزانه، مصرف امروز) */
  status() {
    return this.sms.info();
  }

  // ───────────── مخاطبان ─────────────

  /**
   * فهرست فروشنده‌ها با شماره‌ی نرمال‌شده.
   * فروشنده = مالک فروشگاه (Tenant.owner). فروشگاه‌های بدون شماره‌ی معتبر
   * جدا برگردانده می‌شوند تا در پنل دیده شوند، نه این‌که بی‌صدا حذف شوند.
   */
  async listSellers(params: { audience?: Audience; search?: string } = {}) {
    // فیلترِ EXPIRED خودش OR دارد؛ اگر جستجو را هم روی OR بنویسیم، یکی
    // دیگری را خاموش می‌کند. پس با AND ترکیبشان می‌کنیم.
    const conditions: any[] = [this.audienceWhere(params.audience ?? 'ALL')];
    if (params.search) {
      conditions.push({
        OR: [
          { name: { contains: params.search, mode: 'insensitive' } },
          { subdomain: { contains: params.search, mode: 'insensitive' } },
          {
            owner: {
              fullName: { contains: params.search, mode: 'insensitive' },
            },
          },
          { owner: { phone: { contains: params.search } } },
        ],
      });
    }
    const where = { AND: conditions };

    const tenants = await this.prisma.tenant.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
        owner: { select: { fullName: true, email: true, phone: true } },
        subscription: { select: { status: true, expiresAt: true } },
      },
    });

    const now = new Date();
    const seen = new Set<string>();
    const sellers: any[] = [];
    const missingPhone: any[] = [];

    for (const t of tenants) {
      const phone = normalizePhone(t.owner?.phone);
      const row = {
        tenantId: t.id,
        name: t.name,
        subdomain: t.subdomain,
        status: t.status,
        ownerName: t.owner?.fullName ?? null,
        ownerEmail: t.owner?.email ?? null,
        phone,
        rawPhone: t.owner?.phone ?? null,
        subscriptionActive: t.subscription
          ? t.subscription.status === 'ACTIVE' &&
            new Date(t.subscription.expiresAt) > now
          : false,
        /** شماره تکراری است (چند فروشگاه با یک مالک) — فقط یک‌بار پیام می‌گیرد */
        duplicate: false,
      };
      if (!phone) {
        missingPhone.push(row);
        continue;
      }
      row.duplicate = seen.has(phone);
      seen.add(phone);
      sellers.push(row);
    }

    return { sellers, missingPhone, uniquePhones: seen.size };
  }

  private audienceWhere(audience: Audience): any {
    const now = new Date();
    switch (audience) {
      case 'ACTIVE':
      case 'SUSPENDED':
      case 'PENDING':
        return { status: audience };
      case 'SUBSCRIBED':
        return {
          subscription: { is: { status: 'ACTIVE', expiresAt: { gt: now } } },
        };
      case 'EXPIRED':
        return {
          OR: [
            { subscription: { is: null } },
            { subscription: { is: { status: { not: 'ACTIVE' } } } },
            { subscription: { is: { expiresAt: { lte: now } } } },
          ],
        };
      default:
        return {};
    }
  }

  /** ردیف‌های CRM که با فیلتر دسته‌بندی می‌خوانند (فیلتر خالی = هیچ‌کس، نه همه) */
  private async matchSegment(f: SegmentFilter): Promise<CustomerRow[]> {
    const seg = new Set((f.segments ?? []).filter((k) => k in SEGMENTS));
    const plans = new Set(f.plans ?? []);
    const health = new Set(f.health ?? []);
    // انتخاب نکردنِ هیچ فیلتری به «ارسال به همه» تعبیر نشود
    if (!seg.size && !plans.size && !health.size) return [];
    const rows = await this.customers.rows();
    return rows.filter(
      (r) =>
        (!seg.size || seg.has(r.segment)) &&
        (!plans.size || (r.planSlug != null && plans.has(r.planSlug))) &&
        (!health.size || health.has(r.health)),
    );
  }

  /**
   * خلاصه‌ی دسته‌بندی‌ها برای صفحه‌ی ارسال: هر سگمنت/پلن/سطح سلامت چند
   * فروشگاه دارد و از این میان چند شماره‌ی یکتا و معتبر قابل پیامک است.
   */
  async segmentOverview() {
    const rows = await this.customers.rows();
    const stat = (list: CustomerRow[]) => {
      const phones = new Set<string>();
      for (const r of list) {
        const p = normalizePhone(r.ownerPhone);
        if (p) phones.add(p);
      }
      return { stores: list.length, reachable: phones.size };
    };

    const segments = (Object.keys(SEGMENTS) as SegmentKey[]).map((k) => ({
      key: k,
      label: SEGMENTS[k].label,
      hint: SEGMENTS[k].hint,
      ...stat(rows.filter((r) => r.segment === k)),
    }));

    const planMap = new Map<string, { slug: string; name: string; rows: CustomerRow[] }>();
    for (const r of rows) {
      if (!r.planSlug) continue;
      const e = planMap.get(r.planSlug) ?? { slug: r.planSlug, name: r.plan ?? r.planSlug, rows: [] };
      e.rows.push(r);
      planMap.set(r.planSlug, e);
    }
    const plans = [...planMap.values()].map((e) => ({
      slug: e.slug,
      name: e.name,
      ...stat(e.rows),
    }));

    const healthLabels = { good: 'سالم (۷۰+)', mid: 'متوسط (۴۰ تا ۶۹)', bad: 'ضعیف (زیر ۴۰)' } as const;
    const health = (Object.keys(healthLabels) as (keyof typeof healthLabels)[]).map((k) => ({
      key: k,
      label: healthLabels[k],
      ...stat(rows.filter((r) => r.health === k)),
    }));

    return { total: stat(rows), segments, plans, health };
  }

  /**
   * تبدیل «مخاطب» به فهرست نهایی شماره‌ها. شماره‌های تکراری حذف می‌شوند
   * (یک مالک با سه فروشگاه نباید سه پیامک بگیرد).
   */
  async resolveRecipients(params: {
    audience: Audience;
    tenantIds?: string[];
    phones?: string[];
    segments?: string[];
    plans?: string[];
    health?: string[];
  }): Promise<ResolvedRecipient[]> {
    const out: ResolvedRecipient[] = [];
    const seen = new Set<string>();

    const push = (r: ResolvedRecipient) => {
      if (seen.has(r.phone)) return;
      seen.add(r.phone);
      out.push(r);
    };

    if (params.audience === 'MANUAL') {
      for (const raw of params.phones ?? []) {
        const phone = normalizePhone(raw);
        if (phone) push({ phone, tenantId: null, storeName: null, ownerName: null });
      }
      return out;
    }

    if (params.audience === 'SEGMENT') {
      const rows = await this.matchSegment(params);
      for (const r of rows) {
        const phone = normalizePhone(r.ownerPhone);
        if (!phone) continue;
        push({
          phone,
          tenantId: r.id,
          storeName: r.name,
          ownerName: r.ownerName,
          planName: r.plan,
          daysLeft: r.daysLeft,
        });
      }
      return out;
    }

    const where =
      params.audience === 'SELECTED'
        ? { id: { in: params.tenantIds ?? [] } }
        : this.audienceWhere(params.audience);

    if (params.audience === 'SELECTED' && !params.tenantIds?.length) return out;

    const tenants = await this.prisma.tenant.findMany({
      where,
      select: {
        id: true,
        name: true,
        owner: { select: { fullName: true, phone: true } },
      },
    });

    for (const t of tenants) {
      const phone = normalizePhone(t.owner?.phone);
      if (!phone) continue;
      push({
        phone,
        tenantId: t.id,
        storeName: t.name,
        ownerName: t.owner?.fullName ?? null,
      });
    }
    return out;
  }

  /** اگر متن {plan} یا {days} دارد، اطلاعات اشتراک را از CRM به گیرنده‌ها اضافه می‌کند */
  private async enrich(recipients: ResolvedRecipient[], text: string) {
    if (!/\{(plan|days)\}/.test(text)) return recipients;
    const crm = new Map<string, CustomerRow>();
    for (const row of await this.customers.rows()) crm.set(row.id, row);
    return recipients.map((r) => {
      const row = r.tenantId ? crm.get(r.tenantId) : undefined;
      return row ? { ...r, planName: row.plan, daysLeft: row.daysLeft } : r;
    });
  }

  /** پیش‌نمایش قبل از ارسال: چند نفر، چند بخش، برآورد تعداد پیامک */
  async preview(params: {
    text: string;
    audience: Audience;
    tenantIds?: string[];
    phones?: string[];
    segments?: string[];
    plans?: string[];
    health?: string[];
  }) {
    const recipients = await this.enrich(await this.resolveRecipients(params), params.text);
    const parts = recipients.length
      ? Math.max(...recipients.map((r) => smsParts(renderText(params.text, r))))
      : smsParts(params.text);
    const totalParts = recipients.reduce(
      (s, r) => s + smsParts(renderText(params.text, r)),
      0,
    );
    return {
      count: recipients.length,
      parts,
      totalParts,
      sample: recipients.slice(0, 3).map((r) => ({
        phone: r.phone,
        storeName: r.storeName,
        text: renderText(params.text, r),
      })),
    };
  }

  // ───────────── ارسال ─────────────

  /**
   * ثبت ارسال و شروع پردازش در پس‌زمینه. بلافاصله برمی‌گردد تا request
   * ادمین پشت ۵۰۰ تا پیامک قفل نشود؛ پنل با polling پیشرفت را می‌گیرد.
   */
  async send(
    dto: {
      text: string;
      audience: Audience;
      tenantIds?: string[];
      phones?: string[];
      segments?: string[];
      plans?: string[];
      health?: string[];
    },
    actor?: AuthUser,
  ) {
    const text = dto.text?.trim();
    if (!text) throw new BadRequestException('متن پیام خالی است');
    if (text.length > MAX_TEXT) {
      throw new BadRequestException(`متن پیام نباید از ${MAX_TEXT} کاراکتر بیشتر باشد`);
    }

    const recipients = await this.enrich(await this.resolveRecipients(dto), text);
    if (!recipients.length) {
      throw new BadRequestException('هیچ گیرنده‌ی معتبری پیدا نشد');
    }
    if (recipients.length > MAX_RECIPIENTS) {
      throw new BadRequestException(
        `تعداد گیرنده‌ها بیش از حد مجاز است (${MAX_RECIPIENTS})`,
      );
    }

    const parts = Math.max(
      ...recipients.map((r) => smsParts(renderText(text, r))),
    );

    const broadcast = await this.prisma.smsBroadcast.create({
      data: {
        text,
        audience: dto.audience,
        status: 'QUEUED',
        total: recipients.length,
        parts,
        provider: this.sms.info().provider,
        actorId: actor?.userId,
        actorEmail: actor?.email,
        recipients: {
          create: recipients.map((r) => ({
            phone: r.phone,
            tenantId: r.tenantId,
            storeName: r.storeName,
            ownerName: r.ownerName,
          })),
        },
      },
      select: { id: true, total: true },
    });

    await this.audit.log({
      actorId: actor?.userId,
      actorEmail: actor?.email,
      role: actor?.role,
      action: 'sms.broadcast',
      targetType: 'SmsBroadcast',
      targetId: broadcast.id,
      meta: { audience: dto.audience, total: broadcast.total, parts },
    });

    // بدون await — پردازش در پس‌زمینه ادامه پیدا می‌کند
    void this.run(broadcast.id);

    return { id: broadcast.id, total: broadcast.total, parts };
  }

  /** لغو یک ارسالِ در جریان. گیرنده‌های ارسال‌نشده SKIPPED می‌شوند. */
  async cancel(id: string, actor?: AuthUser) {
    const b = await this.prisma.smsBroadcast.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('ارسال پیدا نشد');
    if (b.status !== 'QUEUED' && b.status !== 'SENDING') {
      throw new BadRequestException('این ارسال دیگر در جریان نیست');
    }
    await this.prisma.smsBroadcast.update({
      where: { id },
      data: { status: 'CANCELLED', finishedAt: new Date() },
    });
    await this.audit.log({
      actorId: actor?.userId,
      actorEmail: actor?.email,
      role: actor?.role,
      action: 'sms.broadcast.cancel',
      targetType: 'SmsBroadcast',
      targetId: id,
    });
    return { ok: true };
  }

  /**
   * حلقه‌ی ارسال. هر گیرنده جداگانه ارسال و ثبت می‌شود تا با قطع شدن وسط کار
   * بشود فهمید تا کجا رفته. وضعیت broadcast هر بار از دیتابیس خوانده می‌شود
   * تا دکمه‌ی «لغو» واقعاً کار کند.
   */
  private async run(id: string) {
    if (this.running.has(id)) return;
    this.running.add(id);
    try {
      await this.prisma.smsBroadcast.update({
        where: { id },
        data: { status: 'SENDING' },
      });

      const pending = await this.prisma.smsRecipient.findMany({
        where: { broadcastId: id, status: 'PENDING' },
        select: {
          id: true,
          phone: true,
          storeName: true,
          ownerName: true,
          tenantId: true,
        },
      });

      const broadcast = await this.prisma.smsBroadcast.findUnique({
        where: { id },
        select: { text: true },
      });
      if (!broadcast) return;

      // {plan} و {days} در جدول گیرنده ذخیره نمی‌شوند؛ فقط اگر متن لازم دارد
      // از CRM (کش ۶۰ ثانیه‌ای) بخوانیم
      const needsCrm = /\{(plan|days)\}/.test(broadcast.text);
      const crm = new Map<string, CustomerRow>();
      if (needsCrm) {
        for (const row of await this.customers.rows()) crm.set(row.id, row);
      }

      let sent = 0;
      let failed = 0;
      let cancelled = false;

      for (const r of pending) {
        const current = await this.prisma.smsBroadcast.findUnique({
          where: { id },
          select: { status: true },
        });
        if (current?.status === 'CANCELLED') {
          cancelled = true;
          break;
        }

        const crmRow = r.tenantId ? crm.get(r.tenantId) : undefined;
        const text = renderText(broadcast.text, {
          phone: r.phone,
          tenantId: r.tenantId,
          storeName: r.storeName,
          ownerName: r.ownerName,
          planName: crmRow?.plan ?? null,
          daysLeft: crmRow?.daysLeft ?? null,
        });

        const res = await this.sms.sendResult(r.phone, text);
        if (res.ok) sent++;
        else failed++;

        await this.prisma.smsRecipient.update({
          where: { id: r.id },
          data: {
            status: res.ok ? 'SENT' : 'FAILED',
            error: res.error?.slice(0, 300) ?? null,
            sentAt: new Date(),
          },
        });
        await this.prisma.smsBroadcast.update({
          where: { id },
          data: { sent, failed },
        });

        if (this.delayMs > 0) await new Promise((s) => setTimeout(s, this.delayMs));
      }

      if (cancelled) {
        await this.prisma.smsRecipient.updateMany({
          where: { broadcastId: id, status: 'PENDING' },
          data: { status: 'SKIPPED', error: 'لغو شد' },
        });
      }

      await this.prisma.smsBroadcast.update({
        where: { id },
        data: {
          status: cancelled ? 'CANCELLED' : 'DONE',
          sent,
          failed,
          finishedAt: new Date(),
        },
      });
    } catch (e) {
      this.logger.error(`ارسال ${id} شکست خورد: ${(e as Error).message}`);
      await this.prisma.smsBroadcast
        .update({
          where: { id },
          data: {
            status: 'FAILED',
            error: (e as Error).message.slice(0, 300),
            finishedAt: new Date(),
          },
        })
        .catch(() => undefined);
    } finally {
      this.running.delete(id);
    }
  }

  // ───────────── تاریخچه ─────────────

  listBroadcasts(limit = 50) {
    return this.prisma.smsBroadcast.findMany({
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 200),
      select: {
        id: true,
        text: true,
        audience: true,
        status: true,
        total: true,
        sent: true,
        failed: true,
        parts: true,
        provider: true,
        actorEmail: true,
        error: true,
        createdAt: true,
        finishedAt: true,
      },
    });
  }

  async getBroadcast(id: string) {
    const b = await this.prisma.smsBroadcast.findUnique({
      where: { id },
      include: {
        recipients: {
          orderBy: [{ status: 'asc' }, { phone: 'asc' }],
          take: 1000,
        },
      },
    });
    if (!b) throw new NotFoundException('ارسال پیدا نشد');
    return b;
  }
}
