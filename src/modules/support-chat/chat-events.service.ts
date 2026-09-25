import { Injectable } from '@nestjs/common';
import { Observable, Subject, filter } from 'rxjs';
import { ChatSender } from '@prisma/client';
import { ConversationRow, MessageRow } from './support-chat.repository';

/**
 * رویدادهای داخلی چت. شکل «کامل» داده را حمل می‌کنند؛ هر استریم (فروشنده
 * یا مشتری) پیش از ارسال، آن را به شکل مخصوص مخاطب خودش درمی‌آورد تا
 * چیزی مثل senderUserId به مرورگر مشتری نرسد.
 */
export type ChatEvent =
  | {
      type: 'message';
      tenantId: string;
      conversationId: string;
      message: MessageRow;
      conversation: ConversationRow;
    }
  | {
      type: 'conversation';
      tenantId: string;
      conversationId: string;
      conversation: ConversationRow;
    }
  | {
      type: 'read';
      tenantId: string;
      conversationId: string;
      by: ChatSender;
      at: Date;
    }
  | {
      type: 'typing';
      tenantId: string;
      conversationId: string;
      by: ChatSender;
    }
  | { type: 'presence'; tenantId: string; online: boolean };

/**
 * باس رویداد درون‌پردازه‌ای + حضور فروشنده.
 *
 * ⚠️ فقط با یک پردازه درست کار می‌کند (PM2 فعلاً ۱ instance). اگر روزی
 * instance ها بیشتر شد، publish باید از Redis pub/sub عبور کند وگرنه پیامی
 * که روی پردازه‌ی A ثبت شده به استریمی که روی پردازه‌ی B باز است نمی‌رسد.
 * رابط همین کلاس ثابت می‌ماند و فقط پیاده‌سازی داخلش عوض می‌شود.
 */
@Injectable()
export class ChatEventsService {
  private readonly bus = new Subject<ChatEvent>();
  /** tenantId → تعداد استریم‌های باز پنل فروشنده (چند تب/چند کارمند) */
  private readonly sellerConnections = new Map<string, number>();
  /** تأخیر اعلام «آفلاین» تا رفرش صفحه‌ی پنل، وضعیت را برای مشتری چشمک‌زن نکند */
  private readonly offlineTimers = new Map<string, NodeJS.Timeout>();
  private static readonly OFFLINE_GRACE_MS = 20_000;

  publish(event: ChatEvent) {
    this.bus.next(event);
  }

  forTenant(tenantId: string): Observable<ChatEvent> {
    return this.bus.pipe(filter((e) => e.tenantId === tenantId));
  }

  forConversation(
    tenantId: string,
    conversationId: string,
  ): Observable<ChatEvent> {
    return this.bus.pipe(
      filter(
        (e) =>
          e.tenantId === tenantId &&
          (e.type === 'presence' || e.conversationId === conversationId),
      ),
    );
  }

  // ───────────── حضور ─────────────

  isSellerOnline(tenantId: string): boolean {
    return (
      (this.sellerConnections.get(tenantId) ?? 0) > 0 ||
      this.offlineTimers.has(tenantId)
    );
  }

  sellerConnected(tenantId: string) {
    const pendingOffline = this.offlineTimers.get(tenantId);
    if (pendingOffline) {
      // در بازه‌ی مهلت برگشت؛ از دید مشتری هیچ‌وقت آفلاین نشده بود
      clearTimeout(pendingOffline);
      this.offlineTimers.delete(tenantId);
    }
    const wasOnline =
      (this.sellerConnections.get(tenantId) ?? 0) > 0 || !!pendingOffline;
    this.sellerConnections.set(
      tenantId,
      (this.sellerConnections.get(tenantId) ?? 0) + 1,
    );
    if (!wasOnline) this.publish({ type: 'presence', tenantId, online: true });
  }

  sellerDisconnected(tenantId: string) {
    const n = (this.sellerConnections.get(tenantId) ?? 1) - 1;
    if (n > 0) {
      this.sellerConnections.set(tenantId, n);
      return;
    }
    this.sellerConnections.delete(tenantId);
    const timer = setTimeout(() => {
      this.offlineTimers.delete(tenantId);
      if (!this.isSellerOnline(tenantId)) {
        this.publish({ type: 'presence', tenantId, online: false });
      }
    }, ChatEventsService.OFFLINE_GRACE_MS);
    timer.unref();
    this.offlineTimers.set(tenantId, timer);
  }
}
