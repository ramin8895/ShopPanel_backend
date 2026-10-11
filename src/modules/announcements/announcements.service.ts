import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AdminSmsService } from '../admin-sms/admin-sms.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AnnouncementSmsDto, CreateAnnouncementDto, UpdateAnnouncementDto } from './announcements.dto';

const sellerSelect = {
  id: true,
  title: true,
  body: true,
  level: true,
  pinned: true,
  linkUrl: true,
  linkLabel: true,
  publishedAt: true,
} satisfies Prisma.AnnouncementSelect;

/**
 * اطلاعیه‌ها و اخبار پلتفرم برای فروشنده‌ها.
 * ادمین می‌نویسد/منتشر می‌کند؛ فروشنده در پنل می‌بیند (با وضعیت خوانده‌شده برای
 * هر کاربر). پیامک فقط با دکمه‌ی جداگانه‌ی ادمین و از مسیر AdminSms ارسال می‌شود
 * تا سقف روزانه، تاریخچه و امکان لغو یکسان باشد.
 */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly adminSms: AdminSmsService,
    private readonly config: ConfigService,
  ) {}

  private dashboardUrl() {
    return (this.config.get<string>('FRONTEND_URL') ?? 'https://dash.nexcart.ir').replace(/\/+$/, '');
  }

  private clean(v: string | null | undefined) {
    if (v === undefined) return undefined;
    const t = (v ?? '').trim();
    return t ? t : null;
  }

  // ═══════════════════════════ فروشنده ═══════════════════════════

  async sellerList(userId: string) {
    const items = await this.prisma.announcement.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }],
      take: 50,
      select: { ...sellerSelect, reads: { where: { userId }, select: { readAt: true } } },
    });
    return items.map(({ reads, ...a }) => ({ ...a, read: reads.length > 0 }));
  }

  async sellerUnreadCount(userId: string) {
    const count = await this.prisma.announcement.count({
      where: { status: 'PUBLISHED', reads: { none: { userId } } },
    });
    // مهم‌ترین اطلاعیه‌ی خوانده‌نشده (برای بنر بالای پنل)
    const latest = count
      ? await this.prisma.announcement.findFirst({
          where: { status: 'PUBLISHED', reads: { none: { userId } } },
          orderBy: [{ pinned: 'desc' }, { publishedAt: 'desc' }],
          select: sellerSelect,
        })
      : null;
    return { count, latest };
  }

  async markRead(userId: string, id: string) {
    const a = await this.prisma.announcement.findFirst({
      where: { id, status: 'PUBLISHED' },
      select: { id: true },
    });
    if (!a) throw new NotFoundException('اطلاعیه پیدا نشد');
    await this.prisma.announcementRead.upsert({
      where: { announcementId_userId: { announcementId: id, userId } },
      create: { announcementId: id, userId },
      update: {},
    });
    return { ok: true };
  }

  async markAllRead(userId: string) {
    const unread = await this.prisma.announcement.findMany({
      where: { status: 'PUBLISHED', reads: { none: { userId } } },
      select: { id: true },
    });
    if (unread.length) {
      await this.prisma.announcementRead.createMany({
        data: unread.map((a) => ({ announcementId: a.id, userId })),
        skipDuplicates: true,
      });
    }
    return { ok: true, marked: unread.length };
  }

  // ═══════════════════════════ ادمین ═══════════════════════════

  async adminList() {
    const [items, sellers] = await Promise.all([
      this.prisma.announcement.findMany({
        orderBy: [{ status: 'asc' }, { pinned: 'desc' }, { createdAt: 'desc' }],
        take: 200,
        include: { _count: { select: { reads: true } } },
      }),
      // مخاطب بالقوه: مالکان و کارمندان فروشگاه‌ها
      this.prisma.user.count({ where: { role: 'OWNER' } }),
    ]);
    return {
      items: items.map(({ _count, ...a }) => ({ ...a, readCount: _count.reads })),
      sellerCount: sellers,
    };
  }

  private async getOr404(id: string) {
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('اطلاعیه پیدا نشد');
    return a;
  }

  async create(dto: CreateAnnouncementDto, actor: AuthUser) {
    const a = await this.prisma.announcement.create({
      data: {
        title: dto.title.trim(),
        body: dto.body.trim(),
        level: dto.level ?? 'INFO',
        pinned: dto.pinned ?? false,
        linkUrl: this.clean(dto.linkUrl) ?? null,
        linkLabel: this.clean(dto.linkLabel) ?? null,
        status: dto.publish ? 'PUBLISHED' : 'DRAFT',
        publishedAt: dto.publish ? new Date() : null,
        createdById: actor.userId,
      },
    });
    await this.log(actor, 'announcement.create', a.id, { title: a.title, published: !!dto.publish });
    return a;
  }

  async update(id: string, dto: UpdateAnnouncementDto, actor: AuthUser) {
    const cur = await this.getOr404(id);
    const data: Prisma.AnnouncementUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.body !== undefined) data.body = dto.body.trim();
    if (dto.level !== undefined) data.level = dto.level;
    if (dto.pinned !== undefined) data.pinned = dto.pinned;
    if (dto.linkUrl !== undefined) data.linkUrl = this.clean(dto.linkUrl);
    if (dto.linkLabel !== undefined) data.linkLabel = this.clean(dto.linkLabel);
    if (dto.published !== undefined) {
      data.status = dto.published ? 'PUBLISHED' : 'DRAFT';
      // تاریخ انتشار اول حفظ می‌شود (برای ترتیب)؛ انتشار دوباره‌ی پیش‌نویس جدید تاریخ می‌گیرد
      if (dto.published && !cur.publishedAt) data.publishedAt = new Date();
    }
    const a = await this.prisma.announcement.update({ where: { id }, data });
    await this.log(actor, 'announcement.update', id, { title: a.title, ...dto, body: undefined });
    return a;
  }

  async remove(id: string, actor: AuthUser) {
    const a = await this.getOr404(id);
    await this.prisma.announcement.delete({ where: { id } });
    await this.log(actor, 'announcement.delete', id, { title: a.title });
    return { ok: true };
  }

  defaultSmsText(title: string) {
    return `نکس‌کارت | ${title}\nجزئیات در پنل: ${this.dashboardUrl()}/dashboard/announcements`;
  }

  /** پیامک اطلاعیه (فقط با درخواست صریح ادمین) */
  async sendSms(id: string, dto: AnnouncementSmsDto, actor: AuthUser) {
    const a = await this.getOr404(id);
    if (a.status !== 'PUBLISHED') {
      throw new BadRequestException('اول اطلاعیه را منتشر کنید، بعد پیامک بفرستید');
    }
    const text = dto.text?.trim() || this.defaultSmsText(a.title);

    if (dto.dryRun) {
      const preview = await this.adminSms.preview({ text, audience: dto.audience });
      return { dryRun: true, text, ...preview };
    }
    if (a.smsSentAt && !dto.force) {
      throw new BadRequestException('برای این اطلاعیه قبلاً پیامک ارسال شده است');
    }
    const res = await this.adminSms.send({ text, audience: dto.audience }, actor);
    await this.prisma.announcement.update({
      where: { id },
      data: { smsSentAt: new Date(), smsBroadcastId: res.id, smsCount: res.total },
    });
    await this.log(actor, 'announcement.sms', id, { title: a.title, audience: dto.audience, total: res.total });
    return { dryRun: false, text, broadcastId: res.id, total: res.total, parts: res.parts };
  }

  private log(actor: AuthUser, action: string, id: string, meta: Record<string, any>) {
    return this.audit.log({
      actorId: actor.userId,
      actorEmail: actor.email,
      role: actor.role,
      action,
      targetType: 'Announcement',
      targetId: id,
      meta,
    });
  }
}
