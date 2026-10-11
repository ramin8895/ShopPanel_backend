import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ClsService } from 'nestjs-cls';
import { Request, Response } from 'express';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { SupportChatService } from './support-chat.service';
import {
  ListConversationsDto,
  MessagesQueryDto,
  SellerSendMessageDto,
  UpdateChatSettingsDto,
  UpdateConversationDto,
} from './dto/chat.dto';
import { openSseStream } from './sse';

import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
const SIGNAL_LIMIT = { default: { limit: 40, ttl: 60_000 } };

/**
 * چت پشتیبانی از سمت پنل فروشنده (مالک یا کارمند فروشگاه).
 * tenant از هدر x-tenant-id و TenantOwnershipGuard می‌آید، مثل بقیه‌ی پنل.
 */
@UseGuards(TenantOwnershipGuard)
@Controller('support-chat')
export class SellerChatController {
  constructor(
    private readonly chat: SupportChatService,
    private readonly cls: ClsService,
  ) {}

  private get tenantId() {
    return this.cls.get<string>('tenantId');
  }

  @Get('settings')
  settings() {
    return this.chat.getSettings(this.tenantId);
  }

  @Patch('settings')
  updateSettings(@Body() dto: UpdateChatSettingsDto) {
    return this.chat.updateSettings(this.tenantId, dto);
  }

  @Get('unread-count')
  unreadCount() {
    return this.chat.unreadCount(this.tenantId);
  }

  @Get('conversations')
  list(@Query() q: ListConversationsDto) {
    return this.chat.listConversations(this.tenantId, q);
  }

  @Get('conversations/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.chat.getConversationForSeller(this.tenantId, id);
  }

  @Get('conversations/:id/messages')
  messages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: MessagesQueryDto,
  ) {
    return this.chat.sellerMessages(this.tenantId, id, q);
  }

  @RequiresFeature('LIVE_CHAT')

  @Post('conversations/:id/messages')
  send(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: SellerSendMessageDto,
  ) {
    return this.chat.sendAsSeller(
      this.tenantId,
      { userId: user.userId, email: user.email },
      id,
      dto.body,
    );
  }

  @Throttle(SIGNAL_LIMIT)
  @HttpCode(200)
  @Post('conversations/:id/read')
  read(@Param('id', ParseUUIDPipe) id: string) {
    return this.chat.sellerRead(this.tenantId, id);
  }

  @Throttle(SIGNAL_LIMIT)
  @HttpCode(200)
  @Post('conversations/:id/typing')
  typing(@Param('id', ParseUUIDPipe) id: string) {
    return this.chat.sellerTyping(this.tenantId, id);
  }

  @Patch('conversations/:id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateConversationDto,
  ) {
    return this.chat.setStatus(this.tenantId, id, dto.status);
  }

  /** استریم زنده‌ی همه‌ی گفتگوها — تا وقتی باز است فروشگاه «آنلاین» دیده می‌شود */
  @Get('stream')
  async stream(
    @Req() req: Request,
    @Res() res: Response,
    @CurrentUser() user: AuthUser,
  ) {
    const { initial, source, onOpen, onClose } = await this.chat.sellerStream(
      this.tenantId,
    );
    // سوپرادمینِ جانشین که پنل را باز کرده، فروشگاه را برای مشتری «آنلاین» نشان ندهد
    const countsAsPresence =
      !user.impersonatedBy && user.role !== 'SUPER_ADMIN';
    if (countsAsPresence) onOpen();
    openSseStream(
      req,
      res,
      source,
      initial,
      countsAsPresence ? onClose : undefined,
    );
  }
}
