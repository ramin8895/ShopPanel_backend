import { Injectable } from '@nestjs/common';
import { ChatSender, ChatStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * دسترسی به داده‌ی چت — بدون منطق کسب‌وکار.
 *
 * هر متد tenantId را صریحاً می‌گیرد و در where می‌گذارد. از prisma.scoped
 * استفاده نمی‌کنیم چون سمت استورفرانت CLS tenantId ندارد (فروشگاه از هدر
 * x-store-host می‌آید)؛ صریح‌بودن این‌جا یعنی هیچ کوئری‌ای بی‌فیلتر نمی‌ماند.
 */

export const conversationSelect = {
  id: true,
  tenantId: true,
  customerId: true,
  guestName: true,
  guestPhone: true,
  status: true,
  pagePath: true,
  lastMessageAt: true,
  lastMessagePreview: true,
  lastMessageSender: true,
  unreadBySeller: true,
  unreadByCustomer: true,
  sellerLastReadAt: true,
  customerLastReadAt: true,
  closedAt: true,
  createdAt: true,
  customer: { select: { id: true, fullName: true, phone: true } },
} satisfies Prisma.ChatConversationSelect;

export type ConversationRow = Prisma.ChatConversationGetPayload<{
  select: typeof conversationSelect;
}>;

export const messageSelect = {
  id: true,
  conversationId: true,
  sender: true,
  senderUserId: true,
  senderName: true,
  body: true,
  createdAt: true,
} satisfies Prisma.ChatMessageSelect;

export type MessageRow = Prisma.ChatMessageGetPayload<{
  select: typeof messageSelect;
}>;

export interface ListConversationsQuery {
  status?: ChatStatus;
  unreadOnly?: boolean;
  search?: string;
  cursor?: string;
  take: number;
}

@Injectable()
export class SupportChatRepository {
  constructor(private readonly prisma: PrismaService) {}

  // ───────────── تنظیمات ─────────────

  findChatSettings(tenantId: string) {
    return this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { chatEnabled: true, chatGreeting: true },
    });
  }

  upsertChatSettings(
    tenantId: string,
    data: { chatEnabled?: boolean; chatGreeting?: string | null },
  ) {
    return this.prisma.storeSettings.upsert({
      where: { tenantId },
      create: { tenantId, ...data },
      update: data,
      select: { chatEnabled: true, chatGreeting: true },
    });
  }

  findTenantName(tenantId: string) {
    return this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { name: true, logoUrl: true },
    });
  }

  findUserName(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true, email: true },
    });
  }

  // ───────────── گفتگو ─────────────

  findConversationById(tenantId: string, id: string) {
    return this.prisma.chatConversation.findFirst({
      where: { id, tenantId },
      select: conversationSelect,
    });
  }

  findConversationByVisitorHash(tenantId: string, visitorKeyHash: string) {
    return this.prisma.chatConversation.findFirst({
      where: { tenantId, visitorKeyHash },
      select: conversationSelect,
    });
  }

  findLatestConversationOfCustomer(tenantId: string, customerId: string) {
    return this.prisma.chatConversation.findFirst({
      where: { tenantId, customerId },
      orderBy: { lastMessageAt: 'desc' },
      select: conversationSelect,
    });
  }

  attachCustomer(tenantId: string, id: string, customerId: string) {
    return this.prisma.chatConversation.update({
      where: { id, tenantId },
      data: { customerId },
      select: conversationSelect,
    });
  }

  /** گفتگو + اولین پیام، اتمیک */
  async createConversationWithMessage(input: {
    tenantId: string;
    customerId: string | null;
    visitorKeyHash: string;
    guestName: string | null;
    guestPhone: string | null;
    pagePath: string | null;
    body: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const conv = await tx.chatConversation.create({
        data: {
          tenantId: input.tenantId,
          customerId: input.customerId,
          visitorKeyHash: input.visitorKeyHash,
          guestName: input.guestName,
          guestPhone: input.guestPhone,
          pagePath: input.pagePath,
          lastMessagePreview: preview(input.body),
          lastMessageSender: 'CUSTOMER',
          unreadBySeller: 1,
          customerLastReadAt: new Date(),
        },
        select: { id: true },
      });
      const message = await tx.chatMessage.create({
        data: {
          tenantId: input.tenantId,
          conversationId: conv.id,
          sender: 'CUSTOMER',
          body: input.body,
        },
        select: messageSelect,
      });
      const conversation = await tx.chatConversation.update({
        where: { id: conv.id },
        data: { lastMessageAt: message.createdAt },
        select: conversationSelect,
      });
      return { conversation, message };
    });
  }

  /**
   * افزودن پیام و به‌روزرسانی خلاصه‌ی گفتگو در یک تراکنش.
   * پیام گفتگوی بسته را دوباره باز می‌کند (رفتار تیکت) وقتی reopen=true.
   */
  async appendMessage(input: {
    tenantId: string;
    conversationId: string;
    sender: ChatSender;
    senderUserId?: string | null;
    senderName?: string | null;
    body: string;
    reopen: boolean;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const message = await tx.chatMessage.create({
        data: {
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          sender: input.sender,
          senderUserId: input.senderUserId ?? null,
          senderName: input.senderName ?? null,
          body: input.body,
        },
        select: messageSelect,
      });

      const now = message.createdAt;
      const data: Prisma.ChatConversationUpdateInput = {
        lastMessageAt: now,
        lastMessagePreview: preview(input.body),
        lastMessageSender: input.sender,
      };
      if (input.sender === 'CUSTOMER') {
        data.unreadBySeller = { increment: 1 };
        // مشتری با نوشتن، هرچه تا این لحظه آمده را دیده است
        data.unreadByCustomer = 0;
        data.customerLastReadAt = now;
      } else if (input.sender === 'SELLER') {
        data.unreadByCustomer = { increment: 1 };
        data.unreadBySeller = 0;
        data.sellerLastReadAt = now;
      }
      if (input.reopen) {
        data.status = 'OPEN';
        data.closedAt = null;
      }

      const conversation = await tx.chatConversation.update({
        where: { id: input.conversationId, tenantId: input.tenantId },
        data,
        select: conversationSelect,
      });
      return { conversation, message };
    });
  }

  markReadBySeller(tenantId: string, id: string, at: Date) {
    return this.prisma.chatConversation.update({
      where: { id, tenantId },
      data: { unreadBySeller: 0, sellerLastReadAt: at },
      select: conversationSelect,
    });
  }

  markReadByCustomer(tenantId: string, id: string, at: Date) {
    return this.prisma.chatConversation.update({
      where: { id, tenantId },
      data: { unreadByCustomer: 0, customerLastReadAt: at },
      select: conversationSelect,
    });
  }

  setStatus(tenantId: string, id: string, status: ChatStatus) {
    return this.prisma.chatConversation.update({
      where: { id, tenantId },
      data: { status, closedAt: status === 'CLOSED' ? new Date() : null },
      select: conversationSelect,
    });
  }

  listConversations(tenantId: string, q: ListConversationsQuery) {
    const where: Prisma.ChatConversationWhereInput = { tenantId };
    if (q.status) where.status = q.status;
    if (q.unreadOnly) where.unreadBySeller = { gt: 0 };
    if (q.search) {
      const s = q.search;
      where.OR = [
        { guestName: { contains: s, mode: 'insensitive' } },
        { guestPhone: { contains: s } },
        { lastMessagePreview: { contains: s, mode: 'insensitive' } },
        { customer: { fullName: { contains: s, mode: 'insensitive' } } },
        { customer: { phone: { contains: s } } },
      ];
    }
    return this.prisma.chatConversation.findMany({
      where,
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      take: q.take + 1, // یکی بیشتر تا بفهمیم صفحه‌ی بعد هست یا نه
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      select: conversationSelect,
    });
  }

  countUnreadConversations(tenantId: string) {
    return this.prisma.chatConversation.count({
      where: { tenantId, unreadBySeller: { gt: 0 } },
    });
  }

  countOrdersOfCustomer(tenantId: string, customerId: string) {
    return this.prisma.order.count({ where: { tenantId, customerId } });
  }

  // ───────────── پیام‌ها ─────────────

  /** جدیدترین پیام‌ها، یا قدیمی‌ترها قبل از cursor (خروجی به ترتیب زمان صعودی) */
  async findMessagesBefore(
    tenantId: string,
    conversationId: string,
    take: number,
    beforeId?: string,
  ) {
    const rows = await this.prisma.chatMessage.findMany({
      where: { tenantId, conversationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(beforeId ? { cursor: { id: beforeId }, skip: 1 } : {}),
      select: messageSelect,
    });
    const hasMore = rows.length > take;
    return { items: rows.slice(0, take).reverse(), hasMore };
  }

  /** پیام‌های بعد از cursor — برای پر کردن جای خالی بعد از قطع و وصل شدن استریم */
  findMessagesAfter(
    tenantId: string,
    conversationId: string,
    afterId: string,
    take: number,
  ) {
    return this.prisma.chatMessage.findMany({
      where: { tenantId, conversationId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take,
      cursor: { id: afterId },
      skip: 1,
      select: messageSelect,
    });
  }

  messageExists(tenantId: string, conversationId: string, id: string) {
    return this.prisma.chatMessage
      .count({ where: { id, tenantId, conversationId } })
      .then((n) => n > 0);
  }
}

function preview(body: string) {
  const oneLine = body.replace(/\s+/g, ' ').trim();
  return oneLine.length > 140 ? `${oneLine.slice(0, 139)}…` : oneLine;
}
