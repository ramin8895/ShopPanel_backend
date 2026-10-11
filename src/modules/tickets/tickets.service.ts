import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  AdminReplyTicketDto,
  AdminUpdateTicketDto,
  CreateTicketDto,
  ListTicketsQuery,
  ReplyTicketDto,
} from './dto/ticket.dto';

/** حداکثر تیکت جدید هر فروشگاه در ۲۴ ساعت (جلوی اسپم) */
const MAX_NEW_PER_DAY = 10;
const DAY_MS = 86_400_000;

export const CATEGORY_LABEL: Record<string, string> = {
  BUG: 'مشکل سیستم',
  BILLING: 'اشتراک و پرداخت',
  QUESTION: 'سؤال و راهنمایی',
  FEATURE: 'پیشنهاد قابلیت',
  OTHER: 'سایر',
};

const ticketListSelect = {
  id: true,
  tenantId: true,
  storeName: true,
  contactName: true,
  contactPhone: true,
  summary: true,
  status: true,
  source: true,
  category: true,
  priority: true,
  lastMessageAt: true,
  unreadBySeller: true,
  unreadByAdmin: true,
  resolvedAt: true,
  createdAt: true,
  _count: { select: { messages: true } },
} satisfies Prisma.SupportTicketSelect;

/**
 * تیکت پشتیبانی فروشنده ↔ تیم نکس‌کارت (رشته‌ای).
 *
 * همان جدول SupportTicket که دستیار هوشمند هم در آن تیکت می‌سازد؛
 * source = SELLER برای تیکت‌های پنل و ASSISTANT برای دستیار.
 * فروشنده فقط تیکت‌های فروشگاه خودش را می‌بیند (tenantId صریح در هر کوئری).
 */
@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private dashboardUrl() {
    return (this.config.get<string>('FRONTEND_URL') ?? 'https://dash.nexcart.ir').replace(/\/+$/, '');
  }

  private async authorName(userId: string) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true, email: true },
    });
    return u?.fullName || u?.email || null;
  }

  // ═══════════════════════════ فروشنده ═══════════════════════════

  async sellerList(tenantId: string) {
    return this.prisma.supportTicket.findMany({
      where: { tenantId, source: 'SELLER' },
      orderBy: [{ lastMessageAt: 'desc' }],
      take: 100,
      select: {
        id: true,
        summary: true,
        status: true,
        category: true,
        priority: true,
        lastMessageAt: true,
        unreadBySeller: true,
        createdAt: true,
        _count: { select: { messages: true } },
      },
    });
  }

  async sellerUnreadCount(tenantId: string) {
    const count = await this.prisma.supportTicket.count({
      where: { tenantId, source: 'SELLER', unreadBySeller: true },
    });
    return { count };
  }

  private async sellerTicketOr404(tenantId: string, id: string) {
    const t = await this.prisma.supportTicket.findFirst({
      where: { id, tenantId, source: 'SELLER' },
      select: { id: true, status: true, summary: true },
    });
    if (!t) throw new NotFoundException('تیکت پیدا نشد');
    return t;
  }

  async sellerGet(tenantId: string, id: string) {
    await this.sellerTicketOr404(tenantId, id);
    const [ticket] = await this.prisma.$transaction([
      this.prisma.supportTicket.update({
        where: { id },
        data: { unreadBySeller: false },
        select: {
          id: true,
          summary: true,
          status: true,
          category: true,
          priority: true,
          lastMessageAt: true,
          resolvedAt: true,
          createdAt: true,
          messages: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              authorType: true,
              authorName: true,
              body: true,
              attachments: true,
              createdAt: true,
            },
          },
        },
      }),
    ]);
    // نام کارمند پشتیبانی به فروشنده نشان داده نمی‌شود
    return {
      ...ticket,
      messages: ticket.messages.map((m) => ({
        ...m,
        authorName: m.authorType === 'ADMIN' ? 'پشتیبانی نکس‌کارت' : m.authorName,
      })),
    };
  }

  async sellerCreate(tenantId: string, user: AuthUser, dto: CreateTicketDto) {
    const recent = await this.prisma.supportTicket.count({
      where: { tenantId, source: 'SELLER', createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    });
    if (recent >= MAX_NEW_PER_DAY) {
      throw new BadRequestException(
        'تعداد تیکت‌های امروز زیاد است؛ لطفاً در تیکت‌های باز قبلی پیام بگذارید.',
      );
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, owner: { select: { fullName: true, phone: true } } },
    });
    const name = await this.authorName(user.userId);
    const subject = dto.subject.trim();

    const ticket = await this.prisma.supportTicket.create({
      data: {
        tenantId,
        storeName: tenant?.name ?? null,
        contactName: tenant?.owner?.fullName ?? name,
        contactPhone: tenant?.owner?.phone ?? null,
        summary: subject,
        source: 'SELLER',
        category: dto.category,
        priority: dto.priority ?? 'NORMAL',
        createdById: user.userId,
        status: 'OPEN',
        unreadByAdmin: true,
        unreadBySeller: false,
        lastMessageAt: new Date(),
        messages: {
          create: {
            authorType: 'SELLER',
            authorId: user.userId,
            authorName: name,
            body: dto.body.trim(),
            attachments: dto.attachments?.length ? dto.attachments : undefined,
          },
        },
      },
      select: { id: true },
    });

    void this.alertAdmin(
      `تیکت جدید${dto.priority === 'URGENT' ? ' (فوری)' : ''} از ${tenant?.name ?? 'فروشنده'}: ${subject}`,
    );
    return this.sellerGet(tenantId, ticket.id);
  }

  async sellerReply(tenantId: string, user: AuthUser, id: string, dto: ReplyTicketDto) {
    const t = await this.sellerTicketOr404(tenantId, id);
    const name = await this.authorName(user.userId);
    const reopened = t.status === 'RESOLVED';
    await this.prisma.supportTicket.update({
      where: { id },
      data: {
        // پیام فروشنده روی تیکت حل‌شده، آن را دوباره باز می‌کند
        status: 'OPEN',
        resolvedAt: null,
        unreadByAdmin: true,
        lastMessageAt: new Date(),
        messages: {
          create: {
            authorType: 'SELLER',
            authorId: user.userId,
            authorName: name,
            body: dto.body.trim(),
            attachments: dto.attachments?.length ? dto.attachments : undefined,
          },
        },
      },
    });
    if (reopened) void this.alertAdmin(`تیکت «${t.summary}» دوباره باز شد`);
    return this.sellerGet(tenantId, id);
  }

  /** فروشنده خودش تیکت را «حل شد» می‌زند */
  async sellerResolve(tenantId: string, id: string) {
    await this.sellerTicketOr404(tenantId, id);
    await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status: 'RESOLVED',
        resolvedAt: new Date(),
        messages: {
          create: { authorType: 'SYSTEM', body: 'فروشنده تیکت را بست.' },
        },
      },
    });
    return this.sellerGet(tenantId, id);
  }

  // ═══════════════════════════ ادمین ═══════════════════════════

  async adminList(q: ListTicketsQuery) {
    const where: Prisma.SupportTicketWhereInput = {};
    if (q.status === 'ACTIVE') where.status = { in: ['OPEN', 'IN_PROGRESS'] };
    else if (q.status) where.status = q.status as any;
    if (q.source) where.source = q.source as any;
    if (q.tenantId) where.tenantId = q.tenantId;
    if (q.search?.trim()) {
      const s = q.search.trim();
      where.OR = [
        { summary: { contains: s, mode: 'insensitive' } },
        { storeName: { contains: s, mode: 'insensitive' } },
        { contactName: { contains: s, mode: 'insensitive' } },
        { contactPhone: { contains: s } },
      ];
    }
    const [items, counts] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        // اول فوری‌ها و خوانده‌نشده‌ها
        orderBy: [{ unreadByAdmin: 'desc' }, { priority: 'desc' }, { lastMessageAt: 'desc' }],
        take: q.limit ?? 100,
        select: ticketListSelect,
      }),
      this.prisma.supportTicket.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const unread = await this.prisma.supportTicket.count({ where: { unreadByAdmin: true, status: { not: 'RESOLVED' } } });
    return {
      items,
      counts: {
        OPEN: counts.find((c) => c.status === 'OPEN')?._count._all ?? 0,
        IN_PROGRESS: counts.find((c) => c.status === 'IN_PROGRESS')?._count._all ?? 0,
        RESOLVED: counts.find((c) => c.status === 'RESOLVED')?._count._all ?? 0,
        unread,
      },
    };
  }

  async adminUnreadCount() {
    const count = await this.prisma.supportTicket.count({
      where: { unreadByAdmin: true, status: { not: 'RESOLVED' } },
    });
    return { count };
  }

  async adminGet(id: string) {
    const exists = await this.prisma.supportTicket.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException('تیکت پیدا نشد');
    const ticket = await this.prisma.supportTicket.update({
      where: { id },
      data: { unreadByAdmin: false },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    let store: { id: string; name: string; subdomain: string; planName: string | null; subscriptionActive: boolean } | null = null;
    if (ticket.tenantId) {
      const t = await this.prisma.tenant.findUnique({
        where: { id: ticket.tenantId },
        select: {
          id: true,
          name: true,
          subdomain: true,
          subscription: { select: { status: true, expiresAt: true, plan: { select: { name: true } } } },
        },
      });
      if (t) {
        store = {
          id: t.id,
          name: t.name,
          subdomain: t.subdomain,
          planName: t.subscription?.plan?.name ?? null,
          subscriptionActive:
            !!t.subscription && t.subscription.status === 'ACTIVE' && t.subscription.expiresAt > new Date(),
        };
      }
    }
    return { ...ticket, store };
  }

  async adminReply(id: string, actor: AuthUser, dto: AdminReplyTicketDto) {
    const t = await this.prisma.supportTicket.findUnique({
      where: { id },
      select: { id: true, tenantId: true, source: true, summary: true, contactPhone: true },
    });
    if (!t) throw new NotFoundException('تیکت پیدا نشد');
    const status = dto.status ?? 'IN_PROGRESS';
    await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status,
        resolvedAt: status === 'RESOLVED' ? new Date() : null,
        unreadBySeller: t.source === 'SELLER',
        unreadByAdmin: false,
        lastMessageAt: new Date(),
        messages: {
          create: {
            authorType: 'ADMIN',
            authorId: actor.userId,
            authorName: (await this.authorName(actor.userId)) ?? actor.email,
            body: dto.body.trim(),
            attachments: dto.attachments?.length ? dto.attachments : undefined,
          },
        },
      },
    });

    let sms: { sent: boolean; error?: string } | null = null;
    if (dto.notifySms) {
      sms = await this.notifySeller(t.tenantId, t.contactPhone, t.summary);
    }
    await this.audit.log({
      actorId: actor.userId,
      actorEmail: actor.email,
      role: actor.role,
      action: 'ticket.reply',
      targetType: 'SupportTicket',
      targetId: id,
      tenantId: t.tenantId ?? undefined,
      meta: { status, sms: sms?.sent ?? false },
    });
    return { ...(await this.adminGet(id)), sms };
  }

  async adminUpdate(id: string, actor: AuthUser, dto: AdminUpdateTicketDto) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id }, select: { status: true, tenantId: true } });
    if (!t) throw new NotFoundException('تیکت پیدا نشد');
    const data: Prisma.SupportTicketUpdateInput = {};
    if (dto.priority) data.priority = dto.priority;
    if (dto.category) data.category = dto.category;
    if (dto.status && dto.status !== t.status) {
      data.status = dto.status;
      data.resolvedAt = dto.status === 'RESOLVED' ? new Date() : null;
      if (dto.status === 'RESOLVED') {
        data.messages = { create: { authorType: 'SYSTEM', body: 'پشتیبانی تیکت را بست.' } };
      }
    }
    await this.prisma.supportTicket.update({ where: { id }, data });
    await this.audit.log({
      actorId: actor.userId,
      actorEmail: actor.email,
      role: actor.role,
      action: 'ticket.update',
      targetType: 'SupportTicket',
      targetId: id,
      tenantId: t.tenantId ?? undefined,
      meta: { ...dto },
    });
    return this.adminGet(id);
  }

  // ═══════════════════════════ پیامک ═══════════════════════════

  /** پیامک «پاسخ داده شد» به مالک فروشگاه (یا شماره‌ی تماس تیکت) */
  private async notifySeller(tenantId: string | null, fallbackPhone: string | null, subject: string) {
    let phone = fallbackPhone;
    if (tenantId) {
      const t = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { owner: { select: { phone: true } } },
      });
      phone = t?.owner?.phone ?? phone;
    }
    if (!phone) return { sent: false, error: 'شماره‌ی موبایل فروشنده ثبت نشده است' };
    const short = subject.length > 40 ? `${subject.slice(0, 40)}…` : subject;
    const text = `نکس‌کارت: به تیکت «${short}» پاسخ داده شد.\n${this.dashboardUrl()}/dashboard/tickets`;
    const r = await this.sms.sendResult(phone, text);
    return r.ok ? { sent: true } : { sent: false, error: r.error };
  }

  /** هشدار تیکت جدید به ادمین (اگر SUPPORT_ALERT_PHONE تنظیم شده باشد) */
  private async alertAdmin(text: string) {
    const phone = this.config.get<string>('SUPPORT_ALERT_PHONE');
    if (!phone) return;
    try {
      await this.sms.send(phone, text.slice(0, 160));
    } catch (e: any) {
      this.logger.warn(`support alert failed: ${e?.message ?? e}`);
    }
  }
}

