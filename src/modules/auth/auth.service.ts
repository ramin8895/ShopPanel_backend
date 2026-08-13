import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import {
  RegisterDto,
  LoginDto,
  LoginVerifyDto,
  RequestOtpDto,
  LoginOtpDto,
  ResetPasswordDto,
} from './dto/auth.dto';
import { OtpService, normalizePhone } from './otp.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly otp: OtpService,
    private readonly config: ConfigService,
  ) {}

  /** OTP فعال است؟ (با OTP_ENABLED=false در env می‌توان موقتاً خاموشش کرد) */
  private otpEnabled(): boolean {
    return this.config.get<string>('OTP_ENABLED') !== 'false';
  }

  // ---------- OTP ----------

  /** ارسال کد یک‌بارمصرف پس از بررسی وجود/عدم‌وجود کاربر با آن شماره */
  async requestOtp(dto: RequestOtpDto) {
    const phone = normalizePhone(dto.phone);
    const user = await this.prisma.user.findUnique({ where: { phone } });

    if (dto.purpose === 'REGISTER' && user) {
      throw new ConflictException('این شماره قبلاً ثبت شده است');
    }
    if ((dto.purpose === 'LOGIN' || dto.purpose === 'RESET') && !user) {
      throw new BadRequestException('کاربری با این شماره یافت نشد');
    }

    await this.otp.send(phone, dto.purpose);
    return { sent: true };
  }

  /** ورود با کد یک‌بارمصرف */
  async loginWithOtp(dto: LoginOtpDto) {
    const phone = normalizePhone(dto.phone);
    await this.otp.verify(phone, dto.code, 'LOGIN');
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) {
      throw new UnauthorizedException('کاربری با این شماره یافت نشد');
    }
    return this.buildAuthResponse(user);
  }

  /** بازیابی رمز با کد یک‌بارمصرف (پس از موفقیت، وارد هم می‌شود) */
  async resetPassword(dto: ResetPasswordDto) {
    const phone = normalizePhone(dto.phone);
    await this.otp.verify(phone, dto.code, 'RESET');
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) {
      throw new BadRequestException('کاربری با این شماره یافت نشد');
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });
    return this.buildAuthResponse(updated);
  }

  // ---------- ثبت‌نام / ورود با رمز ----------

  async register(dto: RegisterDto) {
    const phone = normalizePhone(dto.phone);
    const existingEmail = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existingEmail) {
      throw new ConflictException('این ایمیل قبلاً ثبت شده است');
    }
    const existingPhone = await this.prisma.user.findUnique({
      where: { phone },
    });
    if (existingPhone) {
      throw new ConflictException('این شماره قبلاً ثبت شده است');
    }

    // تأیید شماره با کد پیامکی (در صورت فعال‌بودن OTP)
    if (this.otpEnabled()) {
      if (!dto.code) {
        throw new BadRequestException('کد تأیید الزامی است');
      }
      await this.otp.verify(phone, dto.code, 'REGISTER');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        fullName: dto.fullName,
        phone,
        role: 'OWNER',
      },
    });

    return this.buildAuthResponse(user);
  }

  /**
   * مرحله ۱ ورود با رمز: تأیید ایمیل/رمز؛ سپس اگر کاربر شماره داشته باشد،
   * کد پیامکی می‌فرستد و منتظر تأیید ۲مرحله‌ای می‌ماند (توکن نمی‌دهد).
   */
  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (!user) {
      throw new UnauthorizedException('ایمیل یا رمز عبور اشتباه است');
    }
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('ایمیل یا رمز عبور اشتباه است');
    }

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
      },
    };
  }
}
