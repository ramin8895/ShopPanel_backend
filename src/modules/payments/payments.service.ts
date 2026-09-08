import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { PaymentGateway } from './gateways/payment-gateway.interface';
import { ZarinpalGateway } from './gateways/zarinpal.gateway';
import { MockGateway } from './gateways/mock.gateway';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
  ) {}

  private apiBase() {
    return this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000';
  }

  getSetting(tenantId: string) {
    return this.prisma.paymentSetting.findUnique({ where: { tenantId } });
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
    if (setting.gateway === 'ZARINPAL') {
      return new ZarinpalGateway(setting.merchantId);
    }
    throw new BadRequestException('درگاه پشتیبانی نمی‌شود');
  }

  /**
   * اگر فروشگاه پرداخت آنلاین فعال دارد، برای سفارش یک تراکنش می‌سازد و
   * paymentUrl برمی‌گرداند. در غیر این صورت null (یعنی پرداخت در محل/دستی).
   */
  async createForOrder(
    tenantId: string,
    order: { id: string; orderNumber: number; totalAmount: any },
    mobile?: string,
  ): Promise<{ paymentUrl: string } | null> {
    const setting = await this.getSetting(tenantId);
    if (!setting?.enabled) return null;

    const gateway = this.gatewayFor(setting);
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
private async markFailed(orderId: string) {
  return this.prisma.order.update({
    where: { id: orderId },
    data: { paymentStatus: 'FAILED', status: 'CANCELLED' },
  });
}
  /** تأیید پرداخت پس از بازگشت از درگاه. سفارش را به‌روز می‌کند. */
  async verifyOrder(orderId: string, authority?: string, status?: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');

    // قبلاً پرداخت شده
    if (order.paymentStatus === 'SUCCESS') return { ok: true, order };

    // کاربر پرداخت را لغو کرد یا ناموفق بود
      // کاربر پرداخت را لغو کرد یا ناموفق بود
    if (status && status.toUpperCase() !== 'OK') {
      return { ok: false, order: await this.markFailed(orderId) };
    }

const setting = await this.getSetting(order.tenantId);
if (!setting) return { ok: false, order: await this.markFailed(orderId) };

const gateway = this.gatewayFor(setting);
    const verify = await gateway.verify({
      authority: authority || order.paymentAuthority || '',
      amount: Number(order.totalAmount),
    });

if (!verify.success) {
  return { ok: false, order: await this.markFailed(orderId) };
}
    // پرداخت موفق: سفارش را به‌روز کن و در صورت نیاز موجودی را کسر کن
    // (برای سفارش‌های آنلاین موجودی هنگام ثبت کسر نشده است)
    const updated = await this.prisma.$transaction(async (tx) => {
      if (!order.stockApplied) {
        for (const it of order.items) {
          if (it.variantId) {
            await tx.productVariant.update({
              where: { id: it.variantId },
              data: { stock: { decrement: it.quantity } },
            });
          } else {
            await tx.product.update({
              where: { id: it.productId },
              data: { stock: { decrement: it.quantity } },
            });
          }
        }
      }
      return tx.order.update({
        where: { id: orderId },
        data: {
          paymentStatus: 'SUCCESS',
          status: 'PROCESSING',
          paymentRefId: verify.refId,
          stockApplied: true,
        },
      });
    });

    // امتیاز باشگاه مشتریان پس از پرداخت موفق
    await this.loyalty.earnForOrder({
      id: updated.id,
      tenantId: updated.tenantId,
      customerId: updated.customerId,
      totalAmount: updated.totalAmount,
    });

    // اعلان تأیید پرداخت به مشتری (پیامک + ایمیل) — غیرمسدودکننده
    const [customer, tenant] = await Promise.all([
      this.prisma.customer.findUnique({
        where: { id: updated.customerId },
        select: { phone: true, email: true },
      }),
      this.prisma.tenant.findUnique({
        where: { id: updated.tenantId },
        select: { name: true },
      }),
    ]);
    if (customer) {
      void this.notifications.paymentConfirmed({
        storeName: tenant?.name,
        customerPhone: customer.phone,
        customerEmail: customer.email,
        orderNumber: updated.orderNumber,
        totalAmount: Number(updated.totalAmount),
      });
    }

    return { ok: true, order: updated };
  }

  /** آدرس پایه‌ی فروشگاه برای بازگرداندن مشتری بعد از پرداخت */
/** آدرس پایه‌ی فروشگاه: دامنه‌ی اختصاصیِ تأییدشده، وگرنه زیردامنه‌ی پلتفرم */
async storeBaseUrl(tenantId: string): Promise<string> {
  if (this.config.get<string>('nodeEnv') !== 'production') {
    return 'http://localhost:3001';
  }

  const custom = await this.prisma.domain.findFirst({
    where: { tenantId, status: 'VERIFIED', sslStatus: 'ISSUED' },
    orderBy: { createdAt: 'asc' },
    select: { domain: true },
  });
  if (custom?.domain) return `https://${custom.domain}`;

  const tenant = await this.prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { subdomain: true },
  });
  const domain = this.config.get<string>('platformDomain') || 'nexcart.ir';
  return `https://${tenant?.subdomain}.${domain}`;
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
