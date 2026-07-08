import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { MailerService } from '../notifications/mailer.service';
import { SmsService } from '../sms/sms.service';

/**
 * هر ۵ دقیقه پست‌های زمان‌بندی‌شده‌ای که موعدشان نزدیک است را پیدا می‌کند و
 * به مالک فروشگاه یادآوری (ایمیل/پیامک) می‌فرستد تا آن را دستی منتشر کند.
 * `reminderSentAt` مانع ارسال دوباره می‌شود.
 */
@Injectable()
export class SocialScheduler {
  private readonly logger = new Logger(SocialScheduler.name);
  // تا این مدت قبل از زمان انتشار، یادآوری فرستاده می‌شود
  private readonly LEAD_MS = 30 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
    private readonly sms: SmsService,
  ) {}

  @Interval(5 * 60 * 1000)
  async sendDueReminders() {
    const threshold = new Date(Date.now() + this.LEAD_MS);
    const due = await this.prisma.socialPost.findMany({
      where: {
        status: 'SCHEDULED',
        reminderSentAt: null,
        scheduledAt: { not: null, lte: threshold },
      },
      include: { tenant: { include: { owner: true } } },
    });
    if (due.length === 0) return;
    this.logger.log(`Sending ${due.length} social reminder(s)`);

    for (const post of due) {
      try {
        await this.notify(post);
        await this.prisma.socialPost.update({
          where: { id: post.id },
          data: { reminderSentAt: new Date() },
        });
      } catch (e) {
        this.logger.error(`reminder failed for ${post.id}: ${e.message}`);
      }
    }
  }

  private async notify(post: {
    caption: string;
    scheduledAt: Date | null;
    tenant: { name: string; owner: { email: string; phone: string | null } };
  }) {
    const when = post.scheduledAt
      ? new Intl.DateTimeFormat('fa-IR', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(post.scheduledAt)
      : '';
    const preview =
      (post.caption || '').trim().slice(0, 60) || 'پست جدید';
    const text =
      `⏰ زمان انتشار پست اینستاگرام «${post.tenant.name}» رسید: «${preview}» (${when}). ` +
      `وارد پنل شوید، تصویر و کپشن آماده را بردارید و منتشر کنید.`;

    const owner = post.tenant.owner;
    if (owner.email) {
      await this.mailer.send({
        to: owner.email,
        subject: 'یادآوری انتشار پست اینستاگرام',
        text,
        html: `<p style="font-family:Tahoma,sans-serif;direction:rtl">${text}</p>`,
      });
    }
    if (owner.phone) {
      await this.sms.send(owner.phone, text);
    }
  }
}
