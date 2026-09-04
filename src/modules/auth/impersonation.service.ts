import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes } from 'crypto';

/**
 * جانشینی (Impersonation): سوپرادمین وارد پنل فروشنده می‌شود.
 *
 * چرا کد یک‌بارمصرف و نه خودِ توکن در URL:
 * اگر توکن مستقیم در query string برود، در history مرورگر، در هدر Referer و در
 * لاگ‌های nginx باقی می‌ماند و تا نیم‌ساعت یک کلید کاملِ حساب فروشنده است.
 * به‌جایش یک کد ۶۴ کاراکتری با عمر ۶۰ ثانیه می‌فرستیم که فقط *یک بار* قابل
 * تعویض با توکن است؛ حتی اگر لو برود، تا آن لحظه مصرف شده است.
 *
 * نگهداری در حافظه کافی است چون ecosystem.config.js با instances: 1 اجرا
 * می‌شود. اگر روزی به حالت cluster رفتی، این Map باید به Redis منتقل شود.
 */

/** عمر کد یک‌بارمصرف — فقط برای انتقال از پنل ادمین به داشبورد */
const CODE_TTL_MS = 60_000;

/** عمر توکن جانشینی — کوتاه، برخلاف توکن عادی که ۳۰ روزه است */
const TOKEN_TTL = '30m';

export interface ImpersonationTicket {
  tenantId: string;
  tenantName: string;
  ownerId: string;
  ownerEmail: string;
  adminId: string;
  adminEmail: string;
  expiresAt: number;
}

@Injectable()
export class ImpersonationService {
  private readonly tickets = new Map<string, ImpersonationTicket>();

  constructor(private readonly jwt: JwtService) {}

  /** کد یک‌بارمصرف می‌سازد. توکن واقعی فقط هنگام تعویض صادر می‌شود. */
  issueCode(data: Omit<ImpersonationTicket, 'expiresAt'>): string {
    this.sweep();
    const code = randomBytes(32).toString('hex');
    this.tickets.set(code, { ...data, expiresAt: Date.now() + CODE_TTL_MS });
    return code;
  }

  /** کد را مصرف می‌کند (یک‌بارمصرف) و توکن کوتاه‌عمر جانشینی می‌دهد. */
  exchange(code: string) {
    this.sweep();
    const ticket = this.tickets.get(code);
    // چه معتبر باشد چه منقضی، بلافاصله حذفش می‌کنیم تا تکرارپذیر نباشد
    this.tickets.delete(code);

    if (!ticket) {
      throw new UnauthorizedException('کد جانشینی نامعتبر است یا قبلاً مصرف شده');
    }
    if (ticket.expiresAt < Date.now()) {
      throw new UnauthorizedException('کد جانشینی منقضی شده است');
    }

    const accessToken = this.jwt.sign(
      {
        sub: ticket.ownerId,
        email: ticket.ownerEmail,
        role: 'OWNER',
        // این سه کلیم توکن جانشینی را از توکن واقعیِ فروشنده جدا می‌کنند
        imp: ticket.adminId,
        impEmail: ticket.adminEmail,
        tid: ticket.tenantId,
      },
      { expiresIn: TOKEN_TTL },
    );

    return {
      accessToken,
      tenant: { id: ticket.tenantId, name: ticket.tenantName },
      owner: { id: ticket.ownerId, email: ticket.ownerEmail },
      admin: { email: ticket.adminEmail },
    };
  }

  /** کدهای منقضی را دور می‌ریزد تا Map بی‌نهایت رشد نکند. */
  private sweep() {
    const now = Date.now();
    for (const [code, ticket] of this.tickets) {
      if (ticket.expiresAt < now) this.tickets.delete(code);
    }
  }
}
