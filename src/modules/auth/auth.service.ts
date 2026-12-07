import {
  Injectable,
  ForbiddenException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { CompleteCredentialsDto, GoogleLinkVerifyDto, GoogleLoginDto, LoginDto, LoginVerifyDto, PhoneStartDto, PhoneVerifyDto } from './dto/auth.dto';
import { OtpService, normalizePhone } from './otp.service';
import { sellerPlaceholderEmail } from '../../common/utils/seller-email';
import { OAuth2Client } from 'google-auth-library';

const IRAN_MOBILE = /^09\d{9}$/;
/** پیام مشترک وقتی فروشنده سراغ ورود با ایمیل/رمز می‌رود */
const PHONE_ONLY = 'ورود به پنل فروشنده فقط با شماره موبایل است';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly otp: OtpService,
    private readonly config: ConfigService,
  ) {}

  /** ۲مرحله‌ای ورود سوپرادمین (با OTP_ENABLED=false در env خاموش می‌شود) */
  private otpEnabled(): boolean {
    return this.config.get<string>('OTP_ENABLED') !== 'false';
  }

  private platformDomain() {
    return (
      this.config.get<string>('PLATFORM_DOMAIN') ??
      this.config.get<string>('platformDomain') ??
      'nexcart.ir'
    );
  }

  private cleanPhone(raw: string) {
    const phone = normalizePhone(
      String(raw ?? '').replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))),
    );
    if (!IRAN_MOBILE.test(phone)) {
      throw new BadRequestException('شماره موبایل معتبر نیست (مثال: 09123456789)');
    }
    return phone;
  }

  // ---------- فروشنده: ورود/ثبت‌نام فقط با موبایل ----------

  /**
   * مرحله‌ی ۱: کد یک‌بارمصرف. اگر حسابی با این شماره نیست، همین مسیر ثبت‌نام
   * است (isNew) — فروشنده لازم نیست بداند قبلاً ثبت‌نام کرده یا نه.
   */
  async phoneStart(dto: PhoneStartDto) {
    const phone = this.cleanPhone(dto.phone);
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (user?.role === 'SUPER_ADMIN') {
      // حساب سوپرادمین فقط از پنل مدیریت (رمز + کد) وارد می‌شود
      throw new ForbiddenException('این حساب از پنل مدیریت وارد می‌شود');
    }
    await this.otp.send(phone, user ? 'LOGIN' : 'REGISTER');
    return { sent: true, isNew: !user };
  }

  /** مرحله‌ی ۲: تأیید کد → ورود، یا ساخت حساب تازه */
  async phoneVerify(dto: PhoneVerifyDto) {
    const phone = this.cleanPhone(dto.phone);
    const existing = await this.prisma.user.findUnique({ where: { phone } });
    if (existing?.role === 'SUPER_ADMIN') {
      throw new ForbiddenException('این حساب از پنل مدیریت وارد می‌شود');
    }
    if (existing) {
      await this.otp.verify(phone, dto.code, 'LOGIN');
      return { ...this.buildAuthResponse(existing), isNew: false };
    }

    await this.otp.verify(phone, dto.code, 'REGISTER');
    // رمز تصادفی غیرقابل‌استفاده — ورود با رمز برای فروشنده بسته است
    const passwordHash = await bcrypt.hash(randomBytes(24).toString('hex'), 10);
    const user = await this.prisma.user.create({
      data: {
        email: await this.freePlaceholderEmail(phone),
        phone,
        passwordHash,
        fullName: dto.fullName?.trim() || null,
        role: 'OWNER',
      },
    });
    return { ...this.buildAuthResponse(user), isNew: true };
  }

  /**
   * ایمیل ساختگیِ آزاد برای شماره. اگر کسی قبلاً همین شماره را داشته و
   * شماره‌اش را عوض کرده، ایمیل قدیمی‌اش هنوز مال اوست → پسوند تصادفی.
   * (هرگز حساب موجود را با ایمیل پیدا و به شماره‌ی تازه وصل نکن.)
   */
  private async freePlaceholderEmail(phone: string) {
    const base = sellerPlaceholderEmail(phone, this.platformDomain());
    const taken = await this.prisma.user.findUnique({ where: { email: base }, select: { id: true } });
    if (!taken) return base;
    return base.replace('@', `.${randomBytes(3).toString('hex')}@`);
  }

  // ---------- تغییر شماره‌ی موبایل (= تغییر شناسه‌ی ورود) ----------

  /** کد به شماره‌ی تازه می‌رود تا مالکیتش ثابت شود */
  async changePhoneRequest(userId: string, rawPhone: string) {
    const phone = this.cleanPhone(rawPhone);
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
    if (me?.phone === phone) throw new BadRequestException('این همان شماره‌ی فعلی شماست');
    const taken = await this.prisma.user.findUnique({ where: { phone }, select: { id: true } });
    if (taken) throw new BadRequestException('این شماره برای حساب دیگری ثبت شده است');
    await this.otp.send(phone, 'REGISTER');
    return { sent: true };
  }

  async changePhoneVerify(userId: string, rawPhone: string, code: string) {
    const phone = this.cleanPhone(rawPhone);
    const taken = await this.prisma.user.findUnique({ where: { phone }, select: { id: true } });
    if (taken) throw new BadRequestException('این شماره برای حساب دیگری ثبت شده است');
    await this.otp.verify(phone, code, 'REGISTER');
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    // ایمیل ساختگی هم با شماره‌ی تازه هم‌خوان شود (اگر آزاد است)
    let email: string | undefined;
    if (/@sellers\./.test(me.email)) {
      const next = sellerPlaceholderEmail(phone, this.platformDomain());
      const busy = await this.prisma.user.findUnique({ where: { email: next }, select: { id: true } });
      if (!busy) email = next;
    }
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { phone, ...(email ? { email } : {}) },
      select: { id: true, phone: true, fullName: true },
    });
    return user;
  }

  // ---------- سوپرادمین: ایمیل + رمز (+ کد پیامکی) ----------

  /**
   * ورود فروشنده با ایمیل/نام کاربری و رمز مستقیم انجام می‌شود؛
   * برای سوپرادمین، در صورت فعال بودن OTP کد پیامکی مرحله‌ی دوم ارسال می‌شود.
   */
  async login(dto: LoginDto) {
    const identifier = dto.identifier.trim();
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: { equals: identifier, mode: 'insensitive' } },
          { username: { equals: identifier, mode: 'insensitive' } },
        ],
      },
    });
    if (!user) {
      throw new UnauthorizedException('ایمیل یا رمز عبور اشتباه است');
    }
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('ایمیل یا رمز عبور اشتباه است');
    }
    // سوپرادمین همچنان ورود دومرحله‌ای دارد؛ فروشنده با همین رمز وارد می‌شود.
    if (user.role === 'SUPER_ADMIN' && this.otpEnabled() && user.phone) {
      // کد ورود دومرحله‌ای؛ اگر کد اخیر هنوز معتبر است (cooldown) نادیده بگیر
      try {
        await this.otp.send(user.phone, 'LOGIN');
      } catch {
        /* کد قبلی هنوز معتبر است */
      }
      return {
        otpRequired: true,
        phoneHint: this.maskPhone(user.phone),
        // ایمیل حسابِ احراز‌شده را برای مرحله دوم برمی‌گردانیم؛
        // چون کاربر ممکن است در مرحله اول با نام کاربری وارد شده باشد.
        email: user.email,
      };
    }
    return this.buildAuthResponse(user);
  }

  /** مرحله ۲ ورود با رمز: تأیید کد پیامکی و صدور توکن */
  async verifyLogin(dto: LoginVerifyDto) {
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: dto.email.trim(), mode: 'insensitive' } },
    });
    if (!user || !user.phone) {
      throw new UnauthorizedException('اطلاعات ورود نامعتبر است');
    }
    if (user.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException(PHONE_ONLY);
    }
    await this.otp.verify(user.phone, dto.code, 'LOGIN');
    return this.buildAuthResponse(user);
  }

  /**
   * ثبت ایمیل/نام کاربری/رمز برای فروشنده‌ای که مالکیت شماره‌اش را با OTP ثابت کرده.
   * این مسیر احراز هویت‌شده است و در حالت جانشینی قابل استفاده نیست.
   */
  async completeCredentials(userId: string, dto: CompleteCredentialsDto) {
    const email = dto.email.trim().toLowerCase();
    const username = dto.username.trim();
    const [emailOwner, usernameOwner] = await Promise.all([
      this.prisma.user.findUnique({ where: { email }, select: { id: true } }),
      this.prisma.user.findFirst({
        where: { username: { equals: username, mode: 'insensitive' } },
        select: { id: true },
      }),
    ]);
    if (emailOwner && emailOwner.id !== userId) {
      throw new BadRequestException('این ایمیل قبلاً برای حساب دیگری ثبت شده است');
    }
    if (usernameOwner && usernameOwner.id !== userId) {
      throw new BadRequestException('این نام کاربری قبلاً ثبت شده است');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { email, username, passwordHash },
    });
    return this.buildAuthResponse(user);
  }

  /** درخواست کد تأیید برای اتصال حساب گوگل فروشنده */
  async googleLinkRequest(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        phone: true,
        googleSubject: true,
      },
    });

    if (!user || user.role !== 'OWNER') {
      throw new ForbiddenException('این عملیات فقط برای حساب فروشنده مجاز است');
    }

    if (!user.phone) {
      throw new BadRequestException('برای اتصال گوگل ابتدا باید شماره موبایل داشته باشید');
    }

    if (user.googleSubject) {
      throw new BadRequestException('یک حساب گوگل از قبل به حساب شما متصل است');
    }

    await this.otp.send(user.phone, 'GOOGLE_LINK');

    return {
      sent: true,
      phoneHint: this.maskPhone(user.phone),
    };
  }

  /** تأیید مالکیت موبایل و اتصال Google Subject به حساب فعلی */
  async googleLinkVerify(userId: string, dto: GoogleLinkVerifyDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        phone: true,
        googleSubject: true,
      },
    });

    if (!user || user.role !== 'OWNER') {
      throw new ForbiddenException('این عملیات فقط برای حساب فروشنده مجاز است');
    }

    if (!user.phone) {
      throw new BadRequestException('شماره موبایل حساب ثبت نشده است');
    }

    if (user.googleSubject) {
      throw new BadRequestException('یک حساب گوگل از قبل به حساب شما متصل است');
    }

    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');

    if (!clientId) {
      throw new UnauthorizedException('اتصال گوگل در حال حاضر فعال نیست');
    }

    let payload: {
      sub?: string;
      email?: string;
      email_verified?: boolean;
    } | undefined;

    try {
      const ticket = await new OAuth2Client().verifyIdToken({
        idToken: dto.idToken,
        audience: clientId,
      });

      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('توکن گوگل معتبر نیست');
    }

    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      throw new UnauthorizedException('ایمیل حساب گوگل تأیید نشده است');
    }

    const existingLink = await this.prisma.user.findUnique({
      where: { googleSubject: payload.sub },
      select: { id: true },
    });

    if (existingLink) {
      throw new BadRequestException('این حساب گوگل قبلاً به یک حساب فروشنده متصل شده است');
    }

    // کد فقط پس از اعتبارسنجی Google ID Token مصرف می‌شود.
    await this.otp.verify(user.phone, dto.code, 'GOOGLE_LINK');

    try {
      const result = await this.prisma.user.updateMany({
        where: {
          id: userId,
          role: 'OWNER',
          googleSubject: null,
        },
        data: {
          googleSubject: payload.sub,
        },
      });

      if (result.count !== 1) {
        throw new BadRequestException(
          'وضعیت حساب تغییر کرده است؛ اتصال گوگل انجام نشد',
        );
      }
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw new BadRequestException(
          'این حساب گوگل قبلاً به حساب دیگری متصل شده است',
        );
      }

      throw error;
    }

    return { linked: true };
  }

  /** ورود فروشنده با Google ID Token و اتصال به حساب موجود */
  async googleLogin(dto: GoogleLoginDto) {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');

    if (!clientId) {
      throw new UnauthorizedException('ورود با گوگل در حال حاضر فعال نیست');
    }

    let payload: { sub?: string; email?: string; email_verified?: boolean } | undefined;

    try {
      const ticket = await new OAuth2Client().verifyIdToken({
        idToken: dto.idToken,
        audience: clientId,
      });
      payload = ticket.getPayload();
    } catch {
      throw new UnauthorizedException('توکن گوگل معتبر نیست');
    }

    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      throw new UnauthorizedException('ایمیل حساب گوگل تأیید نشده است');
    }

    const linkedUser = await this.prisma.user.findUnique({
      where: { googleSubject: payload.sub },
    });

    if (!linkedUser) {
      throw new UnauthorizedException(
        'این حساب گوگل هنوز به حساب فروشنده‌ای متصل نشده است؛ ابتدا از داخل پنل فروشنده آن را متصل کنید',
      );
    }

    if (linkedUser.role !== 'OWNER') {
      throw new UnauthorizedException('این حساب مجاز به ورود فروشنده نیست');
    }

    return this.buildAuthResponse(linkedUser);
  }

  async refresh(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('کاربر یافت نشد');
    }
    return this.buildAuthResponse(user);
  }

  private maskPhone(p: string): string {
    if (!p || p.length < 7) return p;
    return `${p.slice(0, 4)}***${p.slice(-4)}`;
  }

  private buildAuthResponse(user: {
    id: string;
    email: string;
    role: string;
    fullName: string | null;
    username?: string | null;
  }) {
    const token = this.jwt.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
    });
    return {
      accessToken: token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        fullName: user.fullName,
        username: user.username ?? null,
      },
    };
  }
}
