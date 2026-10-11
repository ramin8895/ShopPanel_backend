import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { ChatStatus } from '@prisma/client';
import { filter, map } from 'rxjs';
import {
  ConversationRow,
  SupportChatRepository,
} from './support-chat.repository';
import { ChatEvent, ChatEventsService } from './chat-events.service';
import {
  toCustomerConversation,
  toCustomerMessage,
  toSellerConversation,
  toSellerMessage,
} from './support-chat.mappers';
import { SseMessage } from './sse';
import { PlanAccessService } from '../plans/plan-access.service';
import { ListConversationsDto, StartChatDto } from './dto/chat.dto';

/** هویت مشتری در یک درخواست استورفرانت */
export interface ChatVisitor {
  /** از توکن حساب مشتری (اگر وارد شده باشد و توکن معتبر باشد) */
  customerId: string | null;
  /** توکن تصادفی مرورگر (هدر x-chat-token) */
  visitorToken: string | null;
}

export interface SellerActor {
  userId: string;
  email: string;
}

const PAGE_SIZE = 30;
const CATCH_UP_MAX = 100;

@Injectable()
export class SupportChatService {
  constructor(
    private readonly repo: SupportChatRepository,
    private readonly events: ChatEventsService,
    private readonly access: PlanAccessService,
  ) {}

  // ═══════════════════════════ سمت مشتری ═══════════════════════════

  async getPublicConfig(tenantId: string) {
    const [settings, tenant] = await Promise.all([
      this.repo.findChatSettings(tenantId),
      this.repo.findTenantName(tenantId),
    ]);
    const allowed = await this.access.has(tenantId, 'LIVE_CHAT');
    return {
      enabled: allowed && (settings?.chatEnabled ?? false),
      greeting: settings?.chatGreeting || null,
      online: this.events.isSellerOnline(tenantId),
      storeName: tenant?.name ?? '',
    };
  }

  /** گفتگوی جاری مشتری + آخرین پیام‌ها؛ اگر هنوز گفتگویی ندارد null */
  async getSession(tenantId: string, visitor: ChatVisitor) {
    const conv = await this.resolveConversation(tenantId, visitor);
    if (!conv) return { conversation: null, messages: [], hasMore: false };
    const page = await this.repo.findMessagesBefore(tenantId, conv.id, PAGE_SIZE);
    return {
      conversation: toCustomerConversation(conv),
      messages: page.items.map(toCustomerMessage),
      hasMore: page.hasMore,
    };
  }

  /**
   * اولین پیام. اگر مشتری از قبل گفتگو دارد (توکن مرورگر یا حساب)، پیام به
   * همان اضافه می‌شود — دو بار زدن «شروع» (دو تب، رفرش وسط ارسال) نباید دو
   * تیکت بسازد.
   */
  async start(tenantId: string, visitor: ChatVisitor, dto: StartChatDto) {
    await this.assertEnabled(tenantId);

    const existing = await this.resolveConversation(tenantId, visitor);
    if (existing) {
      const res = await this.appendCustomerMessage(tenantId, existing, dto.body);
      return { visitorToken: null, ...res };
    }

    const visitorToken = randomBytes(24).toString('base64url');
    const { conversation, message } =
      await this.repo.createConversationWithMessage({
        tenantId,
        customerId: visitor.customerId,
        visitorKeyHash: hashToken(visitorToken),
        // مشتری وارد‌شده نام و شماره‌اش روی حساب است؛ فرم مهمان نادیده گرفته می‌شود
        guestName: visitor.customerId ? null : dto.guestName ?? null,
        guestPhone: visitor.customerId ? null : dto.guestPhone ?? null,
        pagePath: dto.pagePath ?? null,
        body: dto.body,
      });

    this.events.publish({
      type: 'message',
      tenantId,
      conversationId: conversation.id,
      message,
      conversation,
    });

    return {
      visitorToken,
      conversation: toCustomerConversation(conversation),
      message: toCustomerMessage(message),
    };
  }

  async sendAsCustomer(tenantId: string, visitor: ChatVisitor, body: string) {
    await this.assertEnabled(tenantId);
    const conv = await this.requireConversation(tenantId, visitor);
    return this.appendCustomerMessage(tenantId, conv, body);
  }

  async customerMessages(
    tenantId: string,
    visitor: ChatVisitor,
    q: { before?: string; after?: string },
  ) {
    const conv = await this.requireConversation(tenantId, visitor);
    const res = await this.pageMessages(tenantId, conv.id, q);
    return {
      ...res,
      items: res.items.map(toCustomerMessage),
      conversation: toCustomerConversation(conv),
    };
  }

  async customerRead(tenantId: string, visitor: ChatVisitor) {
    const conv = await this.requireConversation(tenantId, visitor);
    if (conv.unreadByCustomer === 0 && conv.customerLastReadAt) {
      return { ok: true };
    }
    const at = new Date();
    await this.repo.markReadByCustomer(tenantId, conv.id, at);
    this.events.publish({
      type: 'read',
      tenantId,
      conversationId: conv.id,
      by: 'CUSTOMER',
      at,
    });
    return { ok: true };
  }

  async customerTyping(tenantId: string, visitor: ChatVisitor) {
    const conv = await this.requireConversation(tenantId, visitor);
    this.events.publish({
      type: 'typing',
      tenantId,
      conversationId: conv.id,
      by: 'CUSTOMER',
    });
    return { ok: true };
  }

  /** استریم رویدادهای یک گفتگو، به شکل مخصوص مشتری */
  async customerStream(tenantId: string, visitor: ChatVisitor) {
    const conv = await this.requireConversation(tenantId, visitor);
    const initial: SseMessage[] = [
      {
        event: 'ready',
        data: {
          conversation: toCustomerConversation(conv),
          online: this.events.isSellerOnline(tenantId),
        },
      },
    ];
    // رویدادهایی که برای مشتری معنا ندارند (تایپ یا خواندنِ خودش) null می‌شوند
    const source = this.events.forConversation(tenantId, conv.id).pipe(
      map(toCustomerEvent),
      filter((m): m is SseMessage => m !== null),
    );
    return { initial, source };
  }

  // ═══════════════════════════ سمت فروشنده ═══════════════════════════

  async getSettings(tenantId: string) {
    const s = await this.repo.findChatSettings(tenantId);
    return {
      chatEnabled: s?.chatEnabled ?? false,
      chatGreeting: s?.chatGreeting ?? null,
    };
  }

  async updateSettings(
    tenantId: string,
    dto: { chatEnabled?: boolean; chatGreeting?: string | null },
  ) {
    // روشن کردن چت طبق پلن (خاموش کردن همیشه مجاز است)
    if (dto.chatEnabled === true) await this.access.assert(tenantId, 'LIVE_CHAT');
    const data: { chatEnabled?: boolean; chatGreeting?: string | null } = {};
    if (dto.chatEnabled !== undefined) data.chatEnabled = dto.chatEnabled;
    if (dto.chatGreeting !== undefined) {
      data.chatGreeting = dto.chatGreeting?.trim() || null;
    }
    return this.repo.upsertChatSettings(tenantId, data);
  }

  async listConversations(tenantId: string, dto: ListConversationsDto) {
    const take = dto.take ?? 20;
    const rows = await this.repo.listConversations(tenantId, {
      status: dto.status,
      unreadOnly: dto.unread,
      search: dto.q,
      cursor: dto.cursor,
      take,
    });
    const hasMore = rows.length > take;
    const items = rows.slice(0, take);
    return {
      items: items.map(toSellerConversation),
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }

  async unreadCount(tenantId: string) {
    return {
      conversations: await this.repo.countUnreadConversations(tenantId),
    };
  }

  async getConversationForSeller(tenantId: string, id: string) {
    const conv = await this.requireSellerConversation(tenantId, id);
    const [page, ordersCount] = await Promise.all([
      this.repo.findMessagesBefore(tenantId, id, PAGE_SIZE),
      conv.customerId
        ? this.repo.countOrdersOfCustomer(tenantId, conv.customerId)
        : Promise.resolve(0),
    ]);
    return {
      conversation: toSellerConversation(conv),
      customer: conv.customer ? { ...conv.customer, ordersCount } : null,
      messages: page.items.map(toSellerMessage),
      hasMore: page.hasMore,
    };
  }

  async sellerMessages(
    tenantId: string,
    id: string,
    q: { before?: string; after?: string },
  ) {
    await this.requireSellerConversation(tenantId, id);
    const res = await this.pageMessages(tenantId, id, q);
    return { ...res, items: res.items.map(toSellerMessage) };
  }

  async sendAsSeller(
    tenantId: string,
    actor: SellerActor,
    id: string,
    body: string,
  ) {
    const conv = await this.requireSellerConversation(tenantId, id);
    const user = await this.repo.findUserName(actor.userId);
    const { conversation, message } = await this.repo.appendMessage({
      tenantId,
      conversationId: conv.id,
      sender: 'SELLER',
      senderUserId: actor.userId,
      senderName: user?.fullName || user?.email || actor.email,
      body,
      // پاسخ فروشنده به تیکت بسته هم آن را باز می‌کند؛ گفتگو دوباره جریان دارد
      reopen: conv.status === 'CLOSED',
    });
    this.events.publish({
      type: 'message',
      tenantId,
      conversationId: conv.id,
      message,
      conversation,
    });
    return {
      conversation: toSellerConversation(conversation),
      message: toSellerMessage(message),
    };
  }

  async sellerRead(tenantId: string, id: string) {
    const conv = await this.requireSellerConversation(tenantId, id);
    if (conv.unreadBySeller === 0 && conv.sellerLastReadAt) {
      return toSellerConversation(conv);
    }
    const at = new Date();
    const updated = await this.repo.markReadBySeller(tenantId, id, at);
    this.events.publish({
      type: 'read',
      tenantId,
      conversationId: id,
      by: 'SELLER',
      at,
    });
    // بقیه‌ی تب‌ها/کارمندان هم شمارنده‌ی نخوانده را به‌روز کنند
    this.events.publish({
      type: 'conversation',
      tenantId,
      conversationId: id,
      conversation: updated,
    });
    return toSellerConversation(updated);
  }

  async setStatus(tenantId: string, id: string, status: ChatStatus) {
    const conv = await this.requireSellerConversation(tenantId, id);
    if (conv.status === status) return toSellerConversation(conv);
    const updated = await this.repo.setStatus(tenantId, id, status);
    this.events.publish({
      type: 'conversation',
      tenantId,
      conversationId: id,
      conversation: updated,
    });
    return toSellerConversation(updated);
  }

  async sellerTyping(tenantId: string, id: string) {
    await this.requireSellerConversation(tenantId, id);
    this.events.publish({
      type: 'typing',
      tenantId,
      conversationId: id,
      by: 'SELLER',
    });
    return { ok: true };
  }

  /** استریم همه‌ی گفتگوهای فروشگاه برای پنل؛ اتصال = «فروشنده آنلاین است» */
  async sellerStream(tenantId: string) {
    const { conversations } = await this.unreadCount(tenantId);
    return {
      initial: [
        { event: 'ready', data: { unreadConversations: conversations } },
      ],
      source: this.events.forTenant(tenantId).pipe(map(toSellerEvent)),
      onOpen: () => this.events.sellerConnected(tenantId),
      onClose: () => this.events.sellerDisconnected(tenantId),
    };
  }

  // ═══════════════════════════ داخلی ═══════════════════════════

  /**
   * قاعده‌ی دسترسی مشتری به گفتگو:
   *  1) گفتگوی مهمان (بدون customerId) با توکن مرورگر در دسترس است؛ اگر
   *     همان لحظه مشتری وارد حساب شده باشد، گفتگو به حسابش متصل می‌شود.
   *  2) گفتگوی متصل به حساب فقط با توکن حساب همان مشتری — توکن مرورگر به
   *     تنهایی کافی نیست، تا روی کامپیوتر مشترک بعد از خروج از حساب،
   *     نفر بعدی گفتگو را نبیند.
   *  3) مشتری وارد‌شده بدون توکن مرورگر (دستگاه دیگر) آخرین گفتگوی
   *     حسابش را می‌گیرد.
   */
  private async resolveConversation(
    tenantId: string,
    visitor: ChatVisitor,
  ): Promise<ConversationRow | null> {
    if (visitor.visitorToken) {
      const conv = await this.repo.findConversationByVisitorHash(
        tenantId,
        hashToken(visitor.visitorToken),
      );
      if (conv) {
        if (!conv.customerId) {
          return visitor.customerId
            ? this.repo.attachCustomer(tenantId, conv.id, visitor.customerId)
            : conv;
        }
        if (conv.customerId === visitor.customerId) return conv;
      }
    }
    if (visitor.customerId) {
      return this.repo.findLatestConversationOfCustomer(
        tenantId,
        visitor.customerId,
      );
    }
    return null;
  }

  private async requireConversation(tenantId: string, visitor: ChatVisitor) {
    const conv = await this.resolveConversation(tenantId, visitor);
    if (!conv) throw new NotFoundException('گفتگویی پیدا نشد');
    return conv;
  }

  private async requireSellerConversation(tenantId: string, id: string) {
    const conv = await this.repo.findConversationById(tenantId, id);
    if (!conv) throw new NotFoundException('گفتگو پیدا نشد');
    return conv;
  }

  private async assertEnabled(tenantId: string) {
    const s = await this.repo.findChatSettings(tenantId);
    if (!s?.chatEnabled || !(await this.access.has(tenantId, 'LIVE_CHAT'))) {
      throw new ForbiddenException('چت پشتیبانی این فروشگاه فعال نیست');
    }
  }

  private async appendCustomerMessage(
    tenantId: string,
    conv: ConversationRow,
    body: string,
  ) {
    const { conversation, message } = await this.repo.appendMessage({
      tenantId,
      conversationId: conv.id,
      sender: 'CUSTOMER',
      body,
      reopen: conv.status === 'CLOSED',
    });
    this.events.publish({
      type: 'message',
      tenantId,
      conversationId: conv.id,
      message,
      conversation,
    });
    return {
      conversation: toCustomerConversation(conversation),
      message: toCustomerMessage(message),
    };
  }

  /**
   * before → صفحه‌ی قدیمی‌تر (اسکرول به بالا)
   * after  → پیام‌های جا‌مانده بعد از قطع استریم. اگر cursor در این گفتگو
   *          نباشد (cursor خراب/مال گفتگوی دیگر)، آخرین صفحه با reset=true
   *          برمی‌گردد تا کلاینت کل لیست را جایگزین کند نه این‌که ساکت خالی بماند.
   */
  private async pageMessages(
    tenantId: string,
    conversationId: string,
    q: { before?: string; after?: string },
  ) {
    if (q.after) {
      const ok = await this.repo.messageExists(tenantId, conversationId, q.after);
      if (ok) {
        const items = await this.repo.findMessagesAfter(
          tenantId,
          conversationId,
          q.after,
          CATCH_UP_MAX,
        );
        return { items, hasMore: false, reset: false };
      }
      const page = await this.repo.findMessagesBefore(
        tenantId,
        conversationId,
        PAGE_SIZE,
      );
      return { ...page, reset: true };
    }
    const page = await this.repo.findMessagesBefore(
      tenantId,
      conversationId,
      PAGE_SIZE,
      q.before,
    );
    return { ...page, reset: false };
  }
}

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function toCustomerEvent(e: ChatEvent): SseMessage | null {
  switch (e.type) {
    case 'message':
      return {
        event: 'message',
        data: {
          message: toCustomerMessage(e.message),
          conversation: toCustomerConversation(e.conversation),
        },
      };
    case 'conversation':
      return {
        event: 'conversation',
        data: { conversation: toCustomerConversation(e.conversation) },
      };
    case 'read':
      // فقط «فروشنده خواند» برای مشتری معنا دارد (تیک دوم)
      return e.by === 'SELLER' ? { event: 'read', data: { at: e.at } } : null;
    case 'typing':
      return e.by === 'SELLER' ? { event: 'typing', data: {} } : null;
    case 'presence':
      return { event: 'presence', data: { online: e.online } };
  }
}

function toSellerEvent(e: ChatEvent): SseMessage {
  switch (e.type) {
    case 'message':
      return {
        event: 'message',
        data: {
          message: toSellerMessage(e.message),
          conversation: toSellerConversation(e.conversation),
        },
      };
    case 'conversation':
      return {
        event: 'conversation',
        data: { conversation: toSellerConversation(e.conversation) },
      };
    case 'read':
      return {
        event: 'read',
        data: { conversationId: e.conversationId, by: e.by, at: e.at },
      };
    case 'typing':
      return {
        event: 'typing',
        data: { conversationId: e.conversationId, by: e.by },
      };
    case 'presence':
      return { event: 'presence', data: { online: e.online } };
  }
}
