import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { Public } from '../../common/decorators/auth.decorators';
import { StorefrontService } from '../storefront/storefront.service';
import { CustomerAuthService } from '../storefront/customer-auth.service';
import { ChatVisitor, SupportChatService } from './support-chat.service';
import {
  MessagesQueryDto,
  SendChatMessageDto,
  StartChatDto,
} from './dto/chat.dto';
import { openSseStream } from './sse';

// سقف‌ها per-IP و per-route هستند (Throttler v5 کلید را با نام هندلر می‌سازد)
const START_LIMIT = { default: { limit: 5, ttl: 600_000 } }; // ۵ شروع در ۱۰ دقیقه
const SEND_LIMIT = { default: { limit: 20, ttl: 60_000 } };
const SIGNAL_LIMIT = { default: { limit: 30, ttl: 60_000 } }; // خواندن/تایپ

/**
 * چت پشتیبانی از سمت مشتری استورفرانت.
 *
 * هویت:
 *  - فروشگاه از `x-store-host` (مثل بقیه‌ی استورفرانت)
 *  - مهمان از `x-chat-token` — توکنی که هنگام شروع گفتگو یک‌بار برمی‌گردد
 *  - مشتری واردشده از `Authorization` (توکن حساب مشتری)
 *
 * استریم با fetch خوانده می‌شود نه EventSource، چون EventSource نمی‌تواند
 * هدر بفرستد و گذاشتن توکن در query string یعنی ثبت‌شدنش در لاگ nginx.
 */
@Public()
@Controller('storefront/chat')
export class StorefrontChatController {
  constructor(
    private readonly chat: SupportChatService,
    private readonly storefront: StorefrontService,
    private readonly customerAuth: CustomerAuthService,
  ) {}

  @Get('config')
  async config(@Req() req: Request) {
    const tenantId = await this.tenant(req);
    return this.chat.getPublicConfig(tenantId);
  }

  @Get('session')
  async session(@Req() req: Request) {
    const { tenantId, visitor } = await this.context(req);
    return this.chat.getSession(tenantId, visitor);
  }

  @Throttle(START_LIMIT)
  @Post('start')
  async start(@Req() req: Request, @Body() dto: StartChatDto) {
    const { tenantId, visitor } = await this.context(req);
    return this.chat.start(tenantId, visitor, dto);
  }

  @Throttle(SEND_LIMIT)
  @Post('messages')
  async send(@Req() req: Request, @Body() dto: SendChatMessageDto) {
    const { tenantId, visitor } = await this.context(req);
    return this.chat.sendAsCustomer(tenantId, visitor, dto.body);
  }

  @Get('messages')
  async messages(@Req() req: Request, @Query() q: MessagesQueryDto) {
    const { tenantId, visitor } = await this.context(req);
    return this.chat.customerMessages(tenantId, visitor, q);
  }

  @Throttle(SIGNAL_LIMIT)
  @HttpCode(200)
  @Post('read')
  async read(@Req() req: Request) {
    const { tenantId, visitor } = await this.context(req);
    return this.chat.customerRead(tenantId, visitor);
  }

  @Throttle(SIGNAL_LIMIT)
  @HttpCode(200)
  @Post('typing')
  async typing(@Req() req: Request) {
    const { tenantId, visitor } = await this.context(req);
    return this.chat.customerTyping(tenantId, visitor);
  }

  @Get('stream')
  async stream(@Req() req: Request, @Res() res: Response) {
    // خطاهای این مرحله (فروشگاه/گفتگو پیدا نشد) هنوز پاسخ JSON معمولی‌اند؛
    // هدرهای SSE فقط بعد از موفقیت نوشته می‌شوند.
    const { tenantId, visitor } = await this.context(req);
    const { initial, source } = await this.chat.customerStream(
      tenantId,
      visitor,
    );
    openSseStream(req, res, source, initial);
  }

  // ───────────── هویت ─────────────

  private async tenant(req: Request) {
    const host = header(req, 'x-store-host');
    if (!host) throw new BadRequestException('store host missing');
    return this.storefront.resolveTenant(host);
  }

  private async context(
    req: Request,
  ): Promise<{ tenantId: string; visitor: ChatVisitor }> {
    const tenantId = await this.tenant(req);
    const token = header(req, 'x-chat-token');
    return {
      tenantId,
      visitor: {
        customerId: this.optionalCustomerId(
          tenantId,
          header(req, 'authorization'),
        ),
        // توکن ما ۳۲ کاراکتر base64url است؛ هرچه غیر از آن باشد نادیده
        visitorToken: token && /^[\w-]{20,64}$/.test(token) ? token : null,
      },
    };
  }

  /**
   * توکن حساب منقضی/نامعتبر نباید چت را بشکند؛ در آن حالت مشتری مثل مهمان
   * دیده می‌شود (و گفتگوی متصل به حسابش را تا ورود دوباره نمی‌بیند).
   */
  private optionalCustomerId(tenantId: string, auth?: string): string | null {
    if (!auth) return null;
    try {
      return this.customerAuth.resolveCustomerId(tenantId, auth);
    } catch {
      return null;
    }
  }
}

function header(req: Request, name: string): string | undefined {
  const v = req.headers[name];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}
