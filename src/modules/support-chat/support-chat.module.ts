import { Module } from '@nestjs/common';
import { StorefrontModule } from '../storefront/storefront.module';
import { SupportChatRepository } from './support-chat.repository';
import { SupportChatService } from './support-chat.service';
import { ChatEventsService } from './chat-events.service';
import { StorefrontChatController } from './storefront-chat.controller';
import { SellerChatController } from './seller-chat.controller';

/**
 * چت پشتیبانی زنده (تیکت زنده) بین فروشگاه و مشتری‌هایش.
 *  - storefront/chat/*  → ویجت استورفرانت (مهمان یا مشتری واردشده)
 *  - support-chat/*     → پنل فروشنده
 * ارسال با POST معمولی، دریافت زنده با SSE.
 */
@Module({
  imports: [StorefrontModule],
  controllers: [StorefrontChatController, SellerChatController],
  providers: [SupportChatRepository, SupportChatService, ChatEventsService],
  exports: [SupportChatService],
})
export class SupportChatModule {}
