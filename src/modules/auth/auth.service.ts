import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import {
  RegisterDto,
  LoginDto,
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
  ) {}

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

    // تأیید شماره با کد پیامکی
    await this.otp.verify(phone, dto.code, 'REGISTER');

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

    return this.buildAuthResponse(user);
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
