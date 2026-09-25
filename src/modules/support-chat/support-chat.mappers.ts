import { ConversationRow, MessageRow } from './support-chat.repository';

/**
 * دو مخاطب، دو شکل داده:
 * - مشتری فقط چیزی را می‌بیند که به گفتگوی خودش مربوط است؛ نام و شناسه‌ی
 *   کارمندِ پاسخ‌دهنده به مرورگر مشتری نمی‌رود (پاسخ از طرف «فروشگاه» است).
 * - فروشنده همه‌ی زمینه را می‌بیند: مشتری، صفحه‌ی شروع، شمارنده‌ها.
 */

export interface CustomerMessageDto {
  id: string;
  sender: 'CUSTOMER' | 'SELLER' | 'SYSTEM';
  body: string;
  createdAt: Date;
}

export interface CustomerConversationDto {
  id: string;
  status: 'OPEN' | 'CLOSED';
  unread: number;
  /** زمان آخرین بازدید فروشنده — پیام‌های مشتری تا این لحظه «خوانده‌شده»اند */
  sellerLastReadAt: Date | null;
  createdAt: Date;
}

export function toCustomerMessage(m: MessageRow): CustomerMessageDto {
  return { id: m.id, sender: m.sender, body: m.body, createdAt: m.createdAt };
}

export function toCustomerConversation(
  c: ConversationRow,
): CustomerConversationDto {
  return {
    id: c.id,
    status: c.status,
    unread: c.unreadByCustomer,
    sellerLastReadAt: c.sellerLastReadAt,
    createdAt: c.createdAt,
  };
}

export interface SellerMessageDto extends CustomerMessageDto {
  conversationId: string;
  senderUserId: string | null;
  senderName: string | null;
}

export interface SellerConversationDto {
  id: string;
  status: 'OPEN' | 'CLOSED';
  /** نام نمایشی: مشتری ثبت‌نام‌شده، یا نامی که مهمان وارد کرده */
  displayName: string;
  phone: string | null;
  isRegistered: boolean;
  customerId: string | null;
  pagePath: string | null;
  lastMessageAt: Date;
  lastMessagePreview: string | null;
  lastMessageSender: 'CUSTOMER' | 'SELLER' | 'SYSTEM' | null;
  unread: number;
  customerLastReadAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
}

export function toSellerMessage(m: MessageRow): SellerMessageDto {
  return {
    id: m.id,
    conversationId: m.conversationId,
    sender: m.sender,
    body: m.body,
    createdAt: m.createdAt,
    senderUserId: m.senderUserId,
    senderName: m.senderName,
  };
}

export function toSellerConversation(c: ConversationRow): SellerConversationDto {
  const name = c.customer?.fullName || c.guestName;
  const phone = c.customer?.phone ?? c.guestPhone ?? null;
  return {
    id: c.id,
    status: c.status,
    displayName: name || phone || `مهمان ${c.id.slice(0, 4)}`,
    phone,
    isRegistered: !!c.customerId,
    customerId: c.customerId,
    pagePath: c.pagePath,
    lastMessageAt: c.lastMessageAt,
    lastMessagePreview: c.lastMessagePreview,
    lastMessageSender: c.lastMessageSender,
    unread: c.unreadBySeller,
    customerLastReadAt: c.customerLastReadAt,
    closedAt: c.closedAt,
    createdAt: c.createdAt,
  };
}
