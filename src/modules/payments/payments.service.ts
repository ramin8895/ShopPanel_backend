import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentGateway } from './gateways/payment-gateway.interface';
import { createGateway, gatewayLabel, isPaymentGateway } from './gateways/gateway.factory';
import {
  enabledPaymentRows,
  listPaymentRows,
  primaryPaymentRow,
  type PaymentRow,
} from './payment-settings';
import { MockGateway } from './gateways/mock.gateway';
import { payexaAmountOk, PAYEXA_MIN_TOMAN, PAYEXA_MAX_TOMAN } from './gateways/payexa.gateway';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { NotificationsService } from '../notifications/notifications.service';
import { resolveStoreBaseUrl } from '../../common/utils/store-url';
import { applyStock, failUnpaidOrder, OutOfStockError } from '../../common/utils/stock';
import { TOROBPAY, TorobPayService } from './torobpay/torobpay.service';
import { DIGIPAY, DigiPayService } from './digipay/digipay.service';
import { SNAPPPAY, SnappPayService } from './snappay/snappay.service';
import { CARD_TO_CARD, CardToCardService } from './card2card/card-to-card.service';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
    private readonly torobpay: TorobPayService,
    private readonly digipay: DigiPayService,
    private readonly snappay: SnappPayService,
    private readonly cardToCard: CardToCardService,
  ) {}

  private apiBase() {
    return this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000';
  }

  /** همه‌ی درگاه‌های آنلاین فروشگاه (فعال و غیرفعال) */
  getSettings(tenantId: string) {
    return listPaymentRows(this.prisma, tenantId);
  }

  /** تنظیمات یک درگاه مشخص (برای verify: درگاهی که سفارش با آن ساخته شده) */
  getSetting(tenantId: string, gateway: string) {
    return this.prisma.paymentSetting.findUnique({
      where: { tenantId_gateway: { tenantId, gateway } },
    });
  }

  private gatewayFor(setting: {
    gateway: string;
    merchantId: string | null;
    testMode: boolean;
  }): PaymentGateway {
    // حالت تست یا نبودِ مرچنت → درگاه شبیه‌سازی
    if (setting.testMode || !setting.merchantId) {
      return new MockGateway(this.apiBase());
    }
    return createGateway(setting.gateway, setting.merchantId);
  }

  /** حداقل یک درگاه آنلاین (زرین‌پال/زیبال/پی‌اکسا یا درگاه تست) برای این فروشگاه فعال است؟ */
  async zarinpalEnabled(tenantId: string) {
    return enabledPaymentRows(await this.getSettings(tenantId)).length > 0;
  }

  /** درگاه آنلاین پیش‌فرض فروشگاه (ZARINPAL | ZIBAL | PAYEXA) یا null اگر آنلاین خاموش است */
  async onlineGateway(tenantId: string): Promise<string | null> {
    return primaryPaymentRow(await this.getSettings(tenantId))?.gateway ?? null;
  }

  /**
   * درگاه‌های آنلاین فعال برای صفحه‌ی پرداخت، پیش‌فرض اول. حد مبلغ هر درگاه (تومان) هم
   * می‌آید تا ویترین گزینه‌ی خارج از بازه را پنهان کند.
   */
  async onlineGateways(tenantId: string) {
    const rows = enabledPaymentRows(await this.getSettings(tenantId));
    return rows.map((r) => ({
      gateway: r.gateway,
      label: gatewayLabel(r.gateway),
      isDefault: r === rows[0],
      minAmount: r.gateway === 'PAYEXA' ? PAYEXA_MIN_TOMAN : null,
      maxAmount: r.gateway === 'PAYEXA' ? PAYEXA_MAX_TOMAN : null,
    }));
  }

  /** این درگاه آنلاین (به‌صورت مشخص) برای فروشگاه فعال است؟ */
  async isGatewayEnabled(tenantId: string, gateway: string) {
    const row = await this.getSetting(tenantId, gateway);
    return !!row?.enabled;
  }

  /** مبلغ (تومان) برای این درگاه مجاز است؟ (فعلاً فقط پی‌اکسا حد دارد؛ درگاه تست حد ندارد) */
  async gatewayAmountOk(tenantId: string, gateway: string, amount: number) {
    if (gateway !== 'PAYEXA') return true;
    const row = await this.getSetting(tenantId, gateway);
    return !!row && (row.testMode || payexaAmountOk(amount));
  }

  /**
   * برای سفارش تراکنش می‌سازد و paymentUrl برمی‌گرداند.
   *  - gateway=TOROBPAY → ترب‌پی (خرید اعتباری)
   *  - در غیر این صورت اگر درگاه آنلاین (زرین‌پال/زیبال) فعال باشد → همان/تست
   *  - وگرنه null (پرداخت در محل/دستی)
   */
  async createForOrder(
    tenantId: string,
    order: { id: string; orderNumber: number; totalAmount: any },
    mobile?: string,
    gatewayChoice?: string,
  ): Promise<{ paymentUrl: string } | null> {
    if (gatewayChoice === CARD_TO_CARD) {
      return this.cardToCard.startPayment(tenantId, order.id);
    }
    if (gatewayChoice === TOROBPAY) {
      return this.torobpay.startPayment(order.id);
    }
    if (gatewayChoice === DIGIPAY) {
      return this.digipay.startPayment(order.id);
    }
    if (gatewayChoice === SNAPPPAY) {
      return this.snappay.startPayment(order.id);
    }

    // درگاهِ انتخاب‌شده‌ی مشتری (اگر یکی از درگاه‌های آنلاین فعال است)، وگرنه درگاه پیش‌فرض.
    const rows: PaymentRow[] = await this.getSettings(tenantId);
    const chosen =
      gatewayChoice && isPaymentGateway(gatewayChoice)
        ? enabledPaymentRows(rows).find((r) => r.gateway === gatewayChoice)
        : undefined;
    const setting = chosen ?? primaryPaymentRow(rows);
    if (!setting) return null;
    // پی‌اکسا فقط ۵۰ هزار تا ۵۰ میلیون تومان می‌پذیرد؛ بیرون از بازه سفارش بدون
    // پرداخت آنلاین (هماهنگی با فروشنده) ثبت می‌شود، نه با خطا (فرانت هم گزینه را پنهان می‌کند)
    if (setting.gateway === 'PAYEXA' && !setting.testMode && !payexaAmountOk(Number(order.totalAmount))) {
      return null;
    }

    const gateway = this.gatewayFor(setting);
    // زرین‌پال و زیبال هر دو دامنه‌ی callbackUrl را با دامنه‌ی ثبت‌شده‌ی درگاه
    // فروشنده (دامنه‌ی فروشگاه) تطبیق می‌دهند، پس بازگشت همیشه به دامنه‌ی خود
    // فروشگاه است و route فرانت (/payment/verify) همه‌ی پارامترها
    // (Authority/Status یا trackId/success) را به API می‌رساند.
    const base = await this.storeBaseUrl(tenantId);
    const callbackUrl = `${base}/payment/verify?orderId=${order.id}`;
    const result = await gateway.request({
      orderId: order.id,
      amount: Number(order.totalAmount),
      description: `پرداخت سفارش شماره ${order.orderNumber}`,
      callbackUrl,
      mobile,
    });

    await this.prisma.order.update({
      where: { id: order.id },
      data: {
        paymentGateway: setting.testMode ? 'TEST' : setting.gateway,
        paymentAuthority: result.authority,
      },
    });

    return { paymentUrl: result.paymentUrl };
  }

  /**
   * سفارش پرداخت‌نشده ناموفق می‌شود و موجودیِ رزروشده‌اش آزاد (پرداخت موفق
   * هرگز دست نمی‌خورد). منطق در failUnpaidOrder است تا cron رهاشده‌ها هم
   * دقیقاً همین را انجام دهد.
   */
  private async markFailed(orderId: string) {
    await failUnpaidOrder(this.prisma, orderId);
    return this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  }

  /** ساخت لینک پرداخت شکست خورد → سفارش بسته و موجودی آزاد شود */
  async abandonUnpaid(orderId: string) {
    await failUnpaidOrder(this.prisma, orderId);
  }

  /** تأیید پرداخت پس از بازگشت از درگاه (زرین‌پال/تست). سفارش را به‌روز می‌کند. */
  async verifyOrder(orderId: string, authority?: string, status?: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    if (order.paymentGateway === TOROBPAY) {
      throw new BadRequestException('این سفارش با ترب‌پی پرداخت می‌شود');
    }
    if (order.paymentGateway === DIGIPAY) {
      throw new BadRequestException('این سفارش با دیجی‌پی پرداخت می‌شود');
    }
    if (order.paymentGateway === SNAPPPAY) {
      throw new BadRequestException('این سفارش با اسنپ‌پی پرداخت می‌شود');
    }
    // کارت‌به‌کارت هیچ‌وقت از مسیر verify درگاه تأیید نمی‌شود (فقط تأیید فروشنده)
    if (order.paymentGateway === CARD_TO_CARD) {
      throw new BadRequestException('این سفارش کارت‌به‌کارت است و با تأیید فروشنده نهایی می‌شود');
    }

    // قبلاً پرداخت شده
    if (order.paymentStatus === 'SUCCESS') return { ok: true, order };

    // کاربر پرداخت را لغو کرد یا ناموفق بود
    if (status && status.toUpperCase() !== 'OK') {
      return { ok: false, order: await this.markFailed(orderId) };
    }

    // تنظیماتِ درگاهی که این سفارش با آن ساخته شد (فروشگاه ممکن است چند درگاه داشته باشد
    // یا بین request و بازگشت، درگاه پیش‌فرض را عوض کرده باشد). سفارش درگاه تست
    // ('TEST') نام درگاه واقعی را ندارد؛ ردیفی که تست/بدون مرچنت است برمی‌گردد.
    const rows = await this.getSettings(order.tenantId);
    const setting =
      order.paymentGateway && order.paymentGateway !== 'TEST'
        ? rows.find((r) => r.gateway === order.paymentGateway)
        : (rows.find((r) => r.enabled && (r.testMode || !r.merchantId)) ??
          primaryPaymentRow(rows) ??
          rows[0]);
    if (!setting) return { ok: false, order: await this.markFailed(orderId) };

    // Authority از URL (قابل دستکاری) فقط باید با همانی که ذخیره کرده‌ایم یکی باشد؛
    // وگرنه یک authority پرداخت‌شده (کد 101 زرین‌پال) روی سفارش دیگری با همان
    // مبلغ replay می‌شد. درگاه تست authority ثابت «TEST» برمی‌گرداند.
    const isMock = setting.testMode || !setting.merchantId;
    if (!isMock && authority && authority !== order.paymentAuthority) {
      return { ok: false, order: await this.markFailed(orderId) };
    }
    const gateway = this.gatewayFor(setting);

    // موجودی باید قبل از verify در دست باشد. سفارش‌های جدید از لحظه‌ی ثبت
    // رزرو دارند؛ این مسیر برای سفارش قدیمی (قبل از این تغییر) یا سفارشی است
    // که cron رهاشده‌ها بسته و موجودی‌اش را آزاد کرده و مشتری دیر برگشته.
    // اگر حالا موجود نیست، verify نمی‌کنیم: زرین‌پال پرداختِ تأییدنشده را
    // خودکار به مشتری برمی‌گرداند — نه اینکه پول بگیریم و کالا نداشته باشیم.
    if (!order.stockApplied) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const c = await tx.order.updateMany({
            where: { id: orderId, stockApplied: false, paymentStatus: { not: 'SUCCESS' } },
            data: { stockApplied: true },
          });
          if (c.count) await applyStock(tx, order.items, 'decrement', { strict: true, orderId });
        });
      } catch (e) {
        if (!(e instanceof OutOfStockError)) throw e;
        this.logger.warn(`سفارش ${order.orderNumber}: موجودی هنگام بازگشت از درگاه تمام شده؛ verify انجام نشد`);
        return { ok: false, reason: 'OUT_OF_STOCK' as const, order: await this.markFailed(orderId) };
      }
    }

    const verify = await gateway.verify({
      authority: isMock ? authority || '' : order.paymentAuthority || '',
      amount: Number(order.totalAmount),
      orderId: order.id,
    });

    if (!verify.success) {
      return { ok: false, order: await this.markFailed(orderId) };
    }

    // پرداخت موفق: claim اتمیک تا دو بازگشت همزمان (رفرش صفحه، دوبار کلیک)
    // موجودی/امتیاز/پیامک را دوبار اعمال نکنند.
    const updated = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.order.updateMany({
        where: { id: orderId, paymentStatus: { not: 'SUCCESS' } },
        data: {
          paymentStatus: 'SUCCESS',
          status: 'PROCESSING',
          paymentRefId: verify.refId,
          stockApplied: true,
        },
      });
      if (!claim.count) return null;
      // موجودی قبلاً رزرو شده (هنگام ثبت سفارش یا بالای همین تابع)
      return tx.order.findUniqueOrThrow({ where: { id: orderId } });
    });
    if (!updated) {
      return { ok: true, order: await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } }) };
    }

    // امتیاز باشگاه مشتریان پس از پرداخت موفق
    await this.loyalty.earnForOrder({
      id: updated.id,
      tenantId: updated.tenantId,
      customerId: updated.customerId,
      totalAmount: updated.totalAmount,
    });

    // اعلان سفارش قطعی (تأیید پرداخت به مشتری + سفارش جدید به فروشنده)
    void this.notifications.orderConfirmed(updated.id, { paid: true });

    return { ok: true, order: updated };
  }

  /**
   * اعلان سرور‌به‌سرور پی‌اکسا (POST با payment_id در بدنه). مرورگر مشتری ممکن است
   * بسته شده باشد یا پرداخت بعد از مهلت (با تأیید رسید توسط فروشنده) paid شود؛
   * این مسیر همان verifyOrder را اجرا می‌کند (idempotent). نتیجه‌ی اعلان قابل جعل
   * است و فقط «شناسه‌ی پرداخت» را می‌رساند؛ تعیین‌کننده verify سمت سرور با کلید API است.
   * همیشه بدون خطا برمی‌گردد تا پی‌اکسا اعلان را بی‌دلیل تا ۶ بار تکرار نکند.
   */
  async handlePayexaNotification(body: { payment_id?: unknown; event?: unknown; status?: unknown } | undefined) {
    const paymentId = typeof body?.payment_id === 'string' ? body.payment_id : '';
    if (!paymentId) return { ok: false };
    // payment.expired: چیزی برای تأیید نیست (سفارش را cron رهاشده‌ها می‌بندد)
    if (body?.event === 'payment.expired' || (body?.status && body.status !== 'paid')) {
      return { ok: true };
    }
    const order = await this.prisma.order.findFirst({
      where: { paymentGateway: 'PAYEXA', paymentAuthority: paymentId },
      select: { id: true, paymentStatus: true },
    });
    if (!order) return { ok: false };
    if (order.paymentStatus === 'SUCCESS') return { ok: true };
    try {
      const r = await this.verifyOrder(order.id, paymentId, 'OK');
      return { ok: r.ok };
    } catch (e) {
      this.logger.warn(`اعلان پی‌اکسا برای سفارش ${order.id} پردازش نشد: ${(e as Error).message}`);
      return { ok: false };
    }
  }

  /** آدرس پایه‌ی فروشگاه: دامنه‌ی اختصاصیِ تأییدشده، وگرنه زیردامنه‌ی پلتفرم */
  storeBaseUrl(tenantId: string): Promise<string> {
    return resolveStoreBaseUrl(this.prisma, this.config, tenantId);
  }

  /** HTML صفحه‌ی شبیه‌سازی پرداخت (حالت تست) */
  mockPageHtml(orderId: string): string {
    const base = this.apiBase();
    const ok = `${base}/api/storefront/payment/verify?orderId=${orderId}&Authority=TEST&Status=OK`;
    const fail = `${base}/api/storefront/payment/verify?orderId=${orderId}&Authority=TEST&Status=NOK`;
    return `<!doctype html><html dir="rtl" lang="fa"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>درگاه تست</title>
<style>body{font-family:Tahoma,sans-serif;background:#f4f4f5;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0}
.card{background:#fff;border:1px solid #e5e5e5;border-radius:16px;padding:28px;max-width:360px;width:90%;text-align:center;box-shadow:0 4px 20px rgba(0,0,0,.05)}
h1{font-size:18px;margin:0 0 6px}p{color:#777;font-size:13px;margin:0 0 20px}
a{display:block;padding:12px;border-radius:10px;text-decoration:none;font-weight:bold;margin-top:10px}
.ok{background:#16a34a;color:#fff}.no{background:#f1f1f1;color:#444}</style></head>
<body><div class="card"><h1>درگاه پرداخت (حالت تست)</h1>
<p>این یک درگاه شبیه‌سازی‌شده است؛ پول واقعی جابه‌جا نمی‌شود.</p>
<a class="ok" href="${ok}">پرداخت موفق ✓</a>
<a class="no" href="${fail}">انصراف / ناموفق</a></div></body></html>`;
  }
}
