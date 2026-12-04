import {
  Injectable,
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { InvoicesService } from '../invoices/invoices.service';
import { DigitalService } from '../digital/digital.service';
import { downloadsUnlocked } from '../digital/digital.constants';
import { CustomOrdersService } from '../custom-orders/custom-orders.service';
import { ConfigService } from '@nestjs/config';
import { verifyGoogleIdToken } from '../../common/utils/google-id-token';
import { CardToCardService, CARD_TO_CARD } from '../payments/card2card/card-to-card.service';
import { CustomerLoginDto, CustomerRegisterDto } from './dto/customer-auth.dto';

export interface CustomerJwtPayload {
  sub: string;
  tenantId: string;
  phone: string;
  typ: 'customer';
}

@Injectable()
export class CustomerAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly invoices: InvoicesService,
    private readonly digital: DigitalService,
    private readonly customOrders: CustomOrdersService,
    private readonly cardToCard: CardToCardService,
    private readonly config: ConfigService,
  ) {}

  async register(tenantId: string, dto: CustomerRegisterDto) {
    const existing = await this.prisma.customer.findUnique({
      where: { tenantId_phone: { tenantId, phone: dto.phone } },
    });

    if (existing?.passwordHash) {
      throw new ConflictException('این شماره قبلاً ثبت‌نام کرده است');
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);

    // اگر مشتری از قبل (در تسویه) ساخته شده، رمز را روی همان ست کن
    const customer = existing
      ? await this.prisma.customer.update({
          where: { id: existing.id },
          data: { passwordHash, email: dto.email.trim().toLowerCase(), fullName: dto.fullName ?? existing.fullName },
        })
      : await this.prisma.customer.create({
          data: {
            tenantId,
            phone: dto.phone,
            email: dto.email.trim().toLowerCase(),
            fullName: dto.fullName,
            passwordHash,
          },
        });

    return this.buildAuthResponse(customer);
  }

  async login(tenantId: string, dto: CustomerLoginDto) {
    const customer = await this.prisma.customer.findUnique({
      where: { tenantId_phone: { tenantId, phone: dto.phone } },
    });

    if (!customer?.passwordHash) {
      throw new UnauthorizedException('شماره یا رمز عبور اشتباه است');
    }

    const valid = await bcrypt.compare(dto.password, customer.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('شماره یا رمز عبور اشتباه است');
    }

    return this.buildAuthResponse(customer);
  }


  /** ورود/ثبت‌نام گوگل مشتری؛ identity و ایمیل verified در محدوده‌ی همین tenant */
  async googleLogin(tenantId: string, idToken: string, phone: string) {
    const settings = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { googleLoginEnabled: true },
    });
    if (!settings?.googleLoginEnabled) {
      throw new UnauthorizedException('ورود با گوگل برای این فروشگاه فعال نیست');
    }
    const identity = await verifyGoogleIdToken(
      idToken,
      this.config.get<string>('GOOGLE_CLIENT_ID'),
    );

    const normalizedPhone = phone.trim();
    let customer = await this.prisma.customer.findUnique({
      where: { tenantId_googleSubject: { tenantId, googleSubject: identity.subject } },
    });
    if (customer) {
      if (customer.phone !== normalizedPhone) {
        throw new ConflictException('شماره موبایل با شماره ثبت‌شده برای این حساب گوگل مطابقت ندارد');
      }
    } else {
      // فقط ایمیل تأییدشده‌ی گوگل می‌تواند به حساب موجود همین فروشگاه متصل شود.
      // ایمیل ثبت‌نام معمولی لزوماً تأییدشده نیست؛ اتصال خودکار امن نیست.
      const byEmail = await this.prisma.customer.findFirst({
        where: { tenantId, email: identity.email },
        select: { id: true },
      });
      if (byEmail) {
        throw new ConflictException('این ایمیل از قبل در این فروشگاه حساب دارد؛ ابتدا با روش قبلی وارد شوید');
      }

      const byPhone = await this.prisma.customer.findUnique({
        where: { tenantId_phone: { tenantId, phone: normalizedPhone } },
        select: { id: true },
      });
      if (byPhone) {
        throw new ConflictException('این شماره قبلاً در این فروشگاه ثبت شده است؛ با روش قبلی وارد شوید');
      }

      customer = await this.prisma.customer.create({
        data: {
          tenantId,
          phone: normalizedPhone,
          email: identity.email,
          googleSubject: identity.subject,
          fullName: identity.name ?? null,
        },
      });
    }
    return this.buildAuthResponse(customer);
  }

  /** شناسه‌ی مشتری را از توکن استخراج و اعتبارسنجی می‌کند */
  resolveCustomerId(tenantId: string, authHeader?: string): string {
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7)
      : null;
    if (!token) throw new UnauthorizedException();

    let payload: CustomerJwtPayload;
    try {
      payload = this.jwt.verify<CustomerJwtPayload>(token);
    } catch {
      throw new UnauthorizedException();
    }

    if (payload.typ !== 'customer' || payload.tenantId !== tenantId) {
      throw new UnauthorizedException();
    }
    return payload.sub;
  }

  /** اعتبارسنجی توکن مشتری از هدر Authorization و بازگرداندن پروفایل */
  async me(tenantId: string, authHeader?: string) {
    const id = this.resolveCustomerId(tenantId, authHeader);
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        phone: true,
        fullName: true,
        email: true,
        address: true,
        loyaltyPoints: true,
      },
    });
    if (!customer) throw new UnauthorizedException();
    return { ...customer, phone: customer.phone ?? '' };
  }

  /** ویرایش پروفایل مشتریِ وارد‌شده (نام، ایمیل، آدرس). */
  async updateProfile(
    tenantId: string,
    authHeader: string | undefined,
    dto: {
      fullName?: string;
      email?: string;
      address?: Record<string, unknown>;
    },
  ) {
    const id = this.resolveCustomerId(tenantId, authHeader);
    // مالکیت با توکن تأیید شده (tenantId داخل توکن چک شده)
    const updated = await this.prisma.customer.update({
      where: { id },
      data: {
        ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
        ...(dto.email !== undefined ? { email: dto.email || null } : {}),
        ...(dto.address !== undefined
          ? { address: dto.address as any }
          : {}),
      },
      select: {
        id: true,
        phone: true,
        fullName: true,
        email: true,
        address: true,
        loyaltyPoints: true,
      },
    });
    return { ...updated, phone: updated.phone ?? '' };
  }

  /** سفارش‌های مشتری لاگین‌کرده */
  async getMyOrders(tenantId: string, authHeader?: string) {
    const customerId = this.resolveCustomerId(tenantId, authHeader);
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId,
        customerId,
        // سفارش‌هایی که به درگاه رفتند و پرداخت نشدند، برای مشتری هم نمایش داده نمی‌شوند:
        //  - FAILED: انصراف/شکست (موجودی آزاد شده)
        //  - PENDING آنلاین: هنوز در درگاه است یا مشتری بدون برگشتن رفته (تا cron ببندد)؛
        //    تا پرداخت نشده «سفارش» حساب نمی‌شود. ترب‌پی چرخه‌ی «در حال بررسی» خودش را دارد.
        NOT: [
          {
            paymentStatus: 'FAILED',
            paymentGateway: { not: null },
            // کارت‌به‌کارتِ ردشده برای مشتری هم دیده می‌شود (بداند چرا لغو شد)
            OR: [{ paymentState: null }, { paymentState: { notIn: ['REJECTED'] } }],
          },
          {
            paymentStatus: 'PENDING',
            // کارت‌به‌کارتِ منتظر تأیید فروشنده «سفارش» است و باید در حساب مشتری دیده شود
            AND: [
              { paymentGateway: { not: null } },
              { paymentGateway: { not: 'TOROBPAY' } },
              { paymentGateway: { not: 'CARD_TO_CARD' } },
            ],
          },
        ],
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        paymentStatus: true,
        paymentGateway: true,
        paymentState: true,
        totalAmount: true,
        trackingCode: true,
        createdAt: true,
        invoiceRequestedAt: true,
        hasCustom: true,
        items: {
          select: {
            id: true,
            quantity: true,
            unitPrice: true,
            variantName: true,
            isCustom: true,
            customStatus: true,
            product: { select: { title: true, slug: true, isDigital: true } },
          },
        },
      },
    });
    // لینک فاکتور غیررسمی/رسمی و امکان درخواست فاکتور رسمی برای هر سفارش
    const links = await this.invoices.customerLinks(tenantId, orders);
    const out: Record<string, unknown>[] = [];
    for (const { paymentGateway, paymentState, invoiceRequestedAt, hasCustom, ...o } of orders) {
      const hasDigital = o.items.some((i) => i.product?.isDigital);
      const customItems = o.items.filter((i) => i.isCustom);
      const cardPending =
        paymentGateway === CARD_TO_CARD &&
        o.paymentStatus === 'PENDING' &&
        o.status !== 'CANCELLED' &&
        (paymentState === 'AWAITING_CARD' || paymentState === 'SUBMITTED');
      out.push({
        ...o,
        // کارت‌به‌کارت: وضعیت و (تا وقتی منتظر واریز/تأیید است) مسیر صفحه‌ی پرداخت
        cardPayment:
          paymentGateway === CARD_TO_CARD
            ? {
                state: paymentState,
                path: cardPending ? `/payment/card/${o.id}?sig=${this.cardToCard.sig(o.id)}` : null,
              }
            : null,
        invoice: links.get(o.id) ?? null,
        // کالای فایلی: لینک صفحه‌ی دانلود + آیا الان باز است
        downloads: hasDigital
          ? {
              url: this.digital.downloadsPageUrl(o.id),
              unlocked: downloadsUnlocked({ ...o, paymentGateway }),
            }
          : null,
        // ساخت سفارشی: لینک آپلود/مشاهده‌ی طرح‌ها و تعداد کالای منتظر طرح
        custom:
          hasCustom && customItems.length
            ? {
                url: await this.customOrders.uploadPageUrl({ id: o.id, tenantId }),
                unlocked: CustomOrdersService.unlocked({ ...o, paymentGateway }),
                awaiting: customItems.filter((i) => (i.customStatus ?? 'AWAITING') === 'AWAITING').length,
                total: customItems.length,
              }
            : null,
      });
    }
    return out;
  }

  private buildAuthResponse(customer: {
    id: string;
    tenantId: string;
    phone: string;
    fullName: string | null;
    email: string | null;
  }) {
    const payload: CustomerJwtPayload = {
      sub: customer.id,
      tenantId: customer.tenantId,
      ...(customer.phone ? { phone: customer.phone } : {}),
      typ: 'customer',
    };
    return {
      accessToken: this.jwt.sign(payload),
      customer: {
        id: customer.id,
        phone: customer.phone ?? '',
        fullName: customer.fullName,
        email: customer.email,
      },
    };
  }
}
