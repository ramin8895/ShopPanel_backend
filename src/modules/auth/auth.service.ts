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
import { LoginDto, LoginVerifyDto, PhoneStartDto, PhoneVerifyDto, SellerRegisterDto, SellerRegisterStartDto, SetCredentialsDto } from './dto/auth.dto';
import { OtpService, normalizePhone } from './otp.service';
import { sellerPlaceholderEmail } from '../../common/utils/seller-email';
import { verifyGoogleIdToken } from '../../common/utils/google-id-token';

const IRAN_MOBILE = /^09\d{9}$/;
/** پیام مشترک وقتی فروشنده سراغ ورود با ایمیل/رمز می‌رود */
const PHONE_ONLY = 'برای ورود با رمز، ابتدا اطلاعات ورود خود را تکمیل کنید';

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
    if (!user) throw new BadRequestException('این شماره ثبت‌نام نشده است؛ ابتدا حساب فروشنده بسازید');
    await this.otp.send(phone, 'LOGIN');
    return { sent: true, isNew: false };
  }

  /** مرحله‌ی ۲: تأیید کد → ورود، یا ساخت حساب تازه */
  async phoneVerify(dto: PhoneVerifyDto) {
    const phone = this.cleanPhone(dto.phone);
    const existing = await this.prisma.user.findUnique({ where: { phone } });
    if (existing?.role === 'SUPER_ADMIN') {
      throw new ForbiddenException('این حساب از پنل مدیریت وارد می‌شود');
    }
    if (!existing) throw new BadRequestException('حسابی با این شماره پیدا نشد؛ از فرم ثبت‌نام استفاده کنید');
    await this.otp.verify(phone, dto.code, 'LOGIN');
    return { ...this.buildAuthResponse(existing), isNew: false };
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

  // ---------- ثبت‌نام فروشنده با تأیید موبایل ----------

  async sellerRegisterStart(dto: SellerRegisterStartDto) {
    const phone = this.cleanPhone(dto.phone);
    const existing = await this.prisma.user.findUnique({ where: { phone }, select: { id: true } });
    if (existing) throw new BadRequestException('این شماره قبلاً ثبت شده است؛ از ورود استفاده کنید');
    await this.otp.send(phone, 'REGISTER');
    return { sent: true };
  }

  async sellerRegister(dto: SellerRegisterDto) {
    const phone = this.cleanPhone(dto.phone);
    const email = dto.email.trim().toLowerCase();
    const username = dto.username.trim().toLowerCase();
    if (!/^[a-zA-Z0-9._-]{3,30}$/.test(username)) {
      throw new BadRequestException('نام کاربری باید ۳ تا ۳۰ حرف و شامل حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد');
    }
    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ phone }, { email }, { username }] },
      select: { phone: true, email: true, username: true },
    });
    if (existing) {
      if (existing.phone === phone) throw new BadRequestException('این شماره قبلاً ثبت شده است');
      if (existing.email === email) throw new BadRequestException('این ایمیل قبلاً استفاده شده است');
      throw new BadRequestException('این نام کاربری قبلاً استفاده شده است');
    }
    await this.otp.verify(phone, dto.code, 'REGISTER');
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.prisma.user.create({
      data: { phone, email, username, passwordHash, fullName: dto.fullName.trim(), role: 'OWNER' },
    });
    return this.buildAuthResponse(user);
  }

  /** تکمیل اطلاعات ورود حساب‌های قدیمی پس از ورود پیامکی */
  async setCredentials(userId: string, dto: SetCredentialsDto) {
    const me = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!me || me.role !== 'OWNER') throw new UnauthorizedException();
    const email = dto.email.trim().toLowerCase();
    const username = dto.username.trim().toLowerCase();
    if (!/^[a-zA-Z0-9._-]{3,30}$/.test(username)) {
      throw new BadRequestException('نام کاربری باید ۳ تا ۳۰ حرف و شامل حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد');
    }
    const collision = await this.prisma.user.findFirst({
      where: { id: { not: userId }, OR: [{ email }, { username }] },
      select: { email: true, username: true },
    });
    if (collision) throw new BadRequestException(collision.email === email ? 'این ایمیل قبلاً استفاده شده است' : 'این نام کاربری قبلاً استفاده شده است');
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { email, username, passwordHash },
    });
    return this.buildAuthResponse(user);
  }


  /** ورود فروشنده با Google؛ فقط ایمیل verified و اتصال امن به حساب موجود */
  async googleLogin(idToken: string) {
    const identity = await verifyGoogleIdToken(
      idToken,
      this.config.get<string>('GOOGLE_CLIENT_ID'),
    );
    let user = await this.prisma.user.findUnique({
      where: { googleSubject: identity.subject },
    });
    if (!user) {
      const byEmail = await this.prisma.user.findUnique({ where: { email: identity.email } });
      if (byEmail) {
        if (byEmail.role !== 'OWNER' || /@sellers\./i.test(byEmail.email)) {
          throw new UnauthorizedException('این حساب را نمی‌توان با گوگل متصل کرد');
        }
        user = await this.prisma.user.update({
          where: { id: byEmail.id },
          data: { googleSubject: identity.subject },
        });
      } else {
        throw new UnauthorizedException('ابتدا با روش فعلی وارد حساب فروشنده شوید و ایمیل خود را ثبت کنید');
      }
    }
    if (user.role !== 'OWNER') throw new ForbiddenException('ورود گوگل فقط برای حساب فروشنده فعال است');
    return this.buildAuthResponse(user);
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
   * مرحله ۱ ورود با رمز (فقط سوپرادمین): تأیید ایمیل/رمز؛ سپس اگر کاربر شماره داشته باشد،
   * کد پیامکی می‌فرستد و منتظر تأیید ۲مرحله‌ای می‌ماند (توکن نمی‌دهد).
   */
  async login(dto: LoginDto) {
    const identifier = (dto.identifier || dto.email || '').trim().toLowerCase();
    if (!identifier) throw new UnauthorizedException('نام کاربری/ایمیل یا رمز عبور اشتباه است');
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ email: identifier }, { username: identifier }] },
    });
    if (!user) {
      throw new UnauthorizedException('نام کاربری/ایمیل یا رمز عبور اشتباه است');
    }
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('ایمیل یا رمز عبور اشتباه است');
    }
    // فروشنده با رمز مستقیم وارد می‌شود؛ پیامک دومرحله‌ای فقط برای سوپرادمین است
    if (user.role === 'OWNER') return this.buildAuthResponse(user);

    if (this.otpEnabled() && user.phone) {
      // کد ورود دومرحله‌ای؛ اگر کد اخیر هنوز معتبر است (cooldown) نادیده بگیر
      try {
        await this.otp.send(user.phone, 'LOGIN');
      } catch {
        /* کد قبلی هنوز معتبر است */
      }
      return { otpRequired: true, phoneHint: this.maskPhone(user.phone) };
    }
    return this.buildAuthResponse(user);
  }

  /** مرحله ۲ ورود با رمز: تأیید کد پیامکی و صدور توکن */
  async verifyLogin(dto: LoginVerifyDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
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
   * تمدید توکن: پنل هنگام ورود به داشبورد صدایش می‌زند تا اگر کاربر فعال است،
   * اعتبار یک‌ماهه از نو شروع شود و هیچ‌وقت مجبور به ورود دوباره نشود.
   */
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
