import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';

type OtpPurpose = 'LOGIN' | 'REGISTER' | 'RESET' | 'GOOGLE_LINK';

export interface OtpSendOptions {
  ttlMs?: number;
  plainTextMessage?: (code: string) => string;
}

/** نرمال‌سازی شماره‌ی موبایل ایران به فرمت 09xxxxxxxxx */
export function normalizePhone(raw: string): string {
  let p = (raw || '').trim().replace(/[\s\-()]/g, '');
  if (p.startsWith('+98')) p = '0' + p.slice(3);
  else if (p.startsWith('0098')) p = '0' + p.slice(4);
  else if (p.startsWith('98') && p.length === 12) p = '0' + p.slice(2);
  else if (p.startsWith('9') && p.length === 10) p = '0' + p;
  return p;
}

const IRAN_MOBILE = /^09\d{9}$/;

/**
 * کد یک‌بارمصرف پیامکی: تولید، ذخیره‌ی هش‌شده، ارسال با SMS و تأیید.
 * کد ۶رقمی، اعتبار ۲ دقیقه، حداکثر ۵ تلاش، فاصله‌ی ۶۰ ثانیه بین ارسال‌ها.
 */
@Injectable()
export class OtpService {
  static readonly CUSTOMER_LOGIN_TTL_MS = 5 * 60 * 1000;
  private readonly logger = new Logger('OtpService');
  private readonly TTL_MS = 2 * 60 * 1000;
  private readonly RESEND_MS = 60 * 1000;
  private readonly MAX_ATTEMPTS = 5;
  /** سقف درخواست کد برای یک شماره در ۲۴ ساعت */
  private readonly MAX_PER_DAY = 5;
  private readonly DAY_MS = 24 * 60 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsService,
  ) {}

  /** تولید و ارسال کد؛ phone باید از قبل نرمال شده باشد. */
  async send(
    phone: string,
    purpose: OtpPurpose,
    senderName = 'نکس کارت',
    options: OtpSendOptions = {},
  ): Promise<void> {
    if (!IRAN_MOBILE.test(phone)) {
      throw new BadRequestException('شماره موبایل معتبر نیست.');
    }
    // جلوگیری از ارسال پشت‌سرهم
    const recent = await this.prisma.otpCode.findFirst({
      where: {
        phone,
        purpose,
        createdAt: { gt: new Date(Date.now() - this.RESEND_MS) },
      },
    });
    if (recent) {
      throw new BadRequestException(
        'کد قبلی هنوز معتبر است؛ کمی صبر کنید و دوباره تلاش کنید.',
      );
    }

    // سقف روزانه بر اساس شماره. محدودیت مبتنی بر IP (nginx/throttler) این را
    // نمی‌دهد: مهاجم با چرخاندن IP همچنان می‌تواند یک شماره را بمباران کند،
    // و هر ارسال پیامکِ پولی است.
    const dayCount = await this.prisma.otpCode.count({
      where: { phone, createdAt: { gt: new Date(Date.now() - this.DAY_MS) } },
    });
    if (dayCount >= this.MAX_PER_DAY) {
      this.logger.warn(`سقف روزانه‌ی OTP برای ${phone} پر شد (${dayCount})`);
      throw new BadRequestException(
        'تعداد درخواست‌های امروز برای این شماره بیش از حد مجاز است؛ فردا دوباره تلاش کنید.',
      );
    }

    const code = String(randomInt(100000, 1000000));
    const codeHash = await bcrypt.hash(code, 8);
    const otpRecord = await this.prisma.otpCode.create({
      data: {
        phone,
        purpose,
        codeHash,
        expiresAt: new Date(Date.now() + (options.ttlMs ?? this.TTL_MS)),
      },
    });

    if (options.plainTextMessage) {
      const result = await this.sms.sendResult(
        phone,
        options.plainTextMessage(code),
      );

      if (!result.ok) {
        await this.prisma.otpCode.deleteMany({
          where: { id: otpRecord.id },
        });
        throw new BadRequestException(
          'ارسال پیامک کد ورود انجام نشد؛ لطفاً کمی بعد دوباره تلاش کنید.',
        );
      }
    } else {
      await this.sms.sendOtp(phone, code, senderName);
    }
    // در حالت توسعه (SMS_PROVIDER=log) کد در لاگ سرور دیده می‌شود.
    this.logger.log(`OTP ${purpose} for ${phone} generated`);
  }

  /** تأیید کد؛ در صورت موفقیت آن را مصرف‌شده علامت می‌زند. */
  async verify(phone: string, code: string, purpose: OtpPurpose): Promise<void> {
    const otp = await this.prisma.otpCode.findFirst({
      where: {
        phone,
        purpose,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) {
      throw new BadRequestException('کد نامعتبر یا منقضی شده است.');
    }
    if (otp.attempts >= this.MAX_ATTEMPTS) {
      throw new BadRequestException(
        'تعداد تلاش‌ها زیاد شد؛ لطفاً کد جدید بگیرید.',
      );
    }
    const ok = await bcrypt.compare(code, otp.codeHash);
    if (!ok) {
      await this.prisma.otpCode.updateMany({
        where: { id: otp.id, consumedAt: null, attempts: { lt: this.MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('کد واردشده اشتباه است.');
    }
    // مصرف اتمیک: اگر دو درخواست هم‌زمان کد صحیح را ارسال کنند، فقط یکی برنده می‌شود.
    const consumed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: this.MAX_ATTEMPTS } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) {
      throw new BadRequestException('کد نامعتبر یا قبلاً استفاده‌شده است.');
    }
  }
}
