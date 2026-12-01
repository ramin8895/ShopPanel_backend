import { BadRequestException, Injectable, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { TorobPayService, TOROBPAY } from '../payments/torobpay/torobpay.service';
import { DigiPayService, DIGIPAY } from '../payments/digipay/digipay.service';
import { SnappPayService, SNAPPPAY } from '../payments/snappay/snappay.service';
import { CardToCardService, CARD_TO_CARD, Actor } from '../payments/card2card/card-to-card.service';
import { InvoicesService } from '../invoices/invoices.service';
import { applyStock, failUnpaidOrder } from '../../common/utils/stock';
import { DigitalService } from '../digital/digital.service';
import { downloadsUnlocked } from '../digital/digital.constants';
import { CustomOrdersService } from '../custom-orders/custom-orders.service';
import {
  absoluteAssetUrl,
  resolveStoreBaseUrl,
} from '../../common/utils/store-url';
import {
  normalizeTrackingCode,
  shipmentInfo,
  shipmentSmsLines,
} from '../../common/utils/shipment';

const STATUS_FA: Record<string, string> = {
  PENDING: 'در انتظار بررسی',
  PROCESSING: 'در حال پردازش',
  SHIPPED: 'ارسال شد',
  DELIVERED: 'تحویل داده شد',
  CANCELLED: 'لغو شد',
};

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsService,
    private readonly config: ConfigService,
    private readonly torobpay: TorobPayService,
    private readonly digipay: DigiPayService,
    private readonly snappay: SnappPayService,
    private readonly cardToCard: CardToCardService,
    private readonly invoices: InvoicesService,
    private readonly digital: DigitalService,
    private readonly customOrders: CustomOrdersService,
  ) {}

  /**
   * custom: awaiting = منتظر طرح مشتری | making = طرح رسیده/در حال ساخت | all = هر سفارش سفارشی
   */
  findAll(status?: string, custom?: string) {
    const customWhere =
      custom === 'awaiting'
        ? { items: { some: { isCustom: true, customStatus: 'AWAITING' } } }
        : custom === 'making'
          ? { items: { some: { isCustom: true, customStatus: { in: ['RECEIVED', 'IN_PRODUCTION'] } } } }
          : custom === 'all'
            ? { hasCustom: true }
            : {};
    return this.prisma.scoped.order.findMany({
      where: {
        ...customWhere,
        // سفارش‌هایی که به درگاه رفته‌اند و پرداختشان شکست خورده،
        // برای فروشنده نمایش داده نمی‌شوند. سفارش پرداخت‌در‌محل
        // (paymentGateway = null) دست‌نخورده می‌ماند.
        // کارت‌به‌کارتِ ردشده/منقضی‌شده می‌ماند تا فروشنده ببیند (و برای منقضی‌ها بتواند بعداً تأیید کند)
        NOT: {
          paymentStatus: 'FAILED',
          paymentGateway: { not: null },
          OR: [{ paymentState: null }, { paymentState: { notIn: ['REJECTED', 'EXPIRED'] } }],
        },
        ...(status
          ? { status: status as any }
          : custom === 'awaiting' || custom === 'making'
            ? { status: { not: 'CANCELLED' as const } }
            : {}),
      },
      include: {
        customer: true,
        items: {
          include: {
            // تعداد فایل طرح هر قلم سفارشی (نشان «طرح رسید» در لیست)
            _count: { select: { files: true } },
            product: {
              select: {
                title: true,
                isDigital: true,
                images: {
                  orderBy: { sortOrder: 'asc' },
                  take: 1,
                  select: { url: true },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** سفارش خام (برای به‌روزرسانی‌ها) */
  private async findRaw(id: string) {
    const order = await this.prisma.scoped.order.findFirst({
      where: { id },
      include: { customer: true, items: true },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    return order;
  }

  /**
   * جزئیات کامل سفارش برای پنل فروشنده: هر قلم با عکس، SKU، تنوع
   * (نام + گزینه‌ها + عکس)، لینک صفحه‌ی محصول در فروشگاه، به‌علاوه‌ی
   * ریز مبلغ و سابقه‌ی خرید مشتری.
   *
   * OrderItem.variantId رابطه‌ی FK ندارد (snapshot است)، پس تنوع‌ها جدا
   * خوانده می‌شوند؛ اگر تنوع بعداً حذف شده باشد، variantName ذخیره‌شده می‌ماند.
   */
  async findOne(id: string) {
    const order = await this.prisma.scoped.order.findFirst({
      where: { id },
      include: {
        customer: {
          select: { id: true, fullName: true, phone: true, email: true },
        },
        items: {
          include: {
            product: {
              select: {
                id: true,
                title: true,
                slug: true,
                sku: true,
                price: true,
                isDigital: true,
                status: true,
                deletedAt: true,
                category: { select: { name: true } },
                brand: { select: { name: true } },
                images: {
                  orderBy: { sortOrder: 'asc' },
                  take: 1,
                  select: { url: true },
                },
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');

    const variantIds = order.items
      .map((i) => i.variantId)
      .filter((v): v is string => !!v);

    const [variants, storeBase, customerOrders] = await Promise.all([
      // لیست خالی → Prisma کوئری بی‌خطر با نتیجه‌ی خالی می‌زند
      this.prisma.productVariant.findMany({
        where: { id: { in: variantIds } },
        select: {
          id: true,
          name: true,
          options: true,
          sku: true,
          imageUrl: true,
        },
      }),
      resolveStoreBaseUrl(this.prisma, this.config, order.tenantId),
      // سفارش‌های قطعیِ دیگرِ همین مشتری (بدون پرداخت‌های ناموفق درگاه)
      this.prisma.scoped.order.aggregate({
        where: {
          customerId: order.customerId,
          id: { not: order.id },
          NOT: { paymentStatus: 'FAILED', paymentGateway: { not: null } },
        },
        _count: true,
        _sum: { totalAmount: true },
      }),
    ]);

    const custom = order.hasCustom ? await this.customOrders.sellerItems(order) : null;

    const items = order.items.map((it) => {
      const v = variants.find((x) => x.id === it.variantId);
      const p = it.product;
      const image = absoluteAssetUrl(
        this.config,
        v?.imageUrl || p?.images?.[0]?.url,
      );
      const available = !!p && !p.deletedAt && p.status === 'ACTIVE';
      return {
        id: it.id,
        productId: it.productId,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        lineTotal: Number(it.unitPrice) * it.quantity,
        title: p?.title ?? '—',
        sku: v?.sku || p?.sku || null,
        category: p?.category?.name ?? null,
        brand: p?.brand?.name ?? null,
        image,
        variant: it.variantId
          ? {
              id: it.variantId,
              name: v?.name ?? it.variantName,
              options: (v?.options as Record<string, string> | null) ?? null,
              removed: !v,
            }
          : null,
        productUrl: available && p?.slug ? `${storeBase}/product/${p.slug}` : null,
        isDigital: !!p?.isDigital,
        // ساخت سفارشی: وضعیت، توضیح مشتری و طرح‌ها (با لینک زمان‌دار برای <img>)
        custom: custom?.items.get(it.id) ?? null,
        productRemoved: !available,
      };
    });

    const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
    const customLink = custom ? { uploadUrl: custom.uploadUrl, unlocked: custom.unlocked } : null;

    return {
      ...order,
      items,
      custom: customLink,
      shipment: shipmentInfo(order),
      summary: {
        subtotal,
        discountAmount: Number(order.discountAmount),
        couponCode: order.couponCode,
        pointsUsed: order.pointsUsed,
        taxAmount: Number(order.taxAmount),
        shippingCost: Number(order.shippingCost),
        shippingMethodName: order.shippingMethodName,
        shippingOnDelivery: order.shippingOnDelivery,
        requiresShipping: order.requiresShipping,
        totalAmount: Number(order.totalAmount),
      },
      customerStats: {
        previousOrders: customerOrders._count,
        previousSpent: Number(customerOrders._sum.totalAmount ?? 0),
      },
    };
  }

  async update(
    id: string,
    dto: { status?: string; trackingCode?: string; shippingCarrier?: string },
  ) {
    const order = await this.findRaw(id);

    const data: { status?: any; trackingCode?: string | null; shippingCarrier?: string } = {};
    if (dto.trackingCode !== undefined) data.trackingCode = normalizeTrackingCode(dto.trackingCode) || null;
    if (dto.shippingCarrier) data.shippingCarrier = dto.shippingCarrier;

    // کارت‌به‌کارتِ تأییدنشده: عبور از «در انتظار» به پردازش/ارسال فقط با «تأیید پرداخت» (وگرنه
    // سفارش بدون پرداخت ثبت‌شده‌ی موفق می‌ماند و فایل/فاکتور/امتیازش به هم می‌ریزد)
    if (
      order.paymentGateway === CARD_TO_CARD &&
      order.paymentStatus !== 'SUCCESS' &&
      dto.status &&
      dto.status !== 'PENDING' &&
      dto.status !== 'CANCELLED'
    ) {
      throw new BadRequestException('ابتدا واریز کارت‌به‌کارت را تأیید کنید، سپس وضعیت سفارش را تغییر دهید');
    }

    const statusChanged = !!dto.status && dto.status !== order.status;
    const cancelling =
      dto.status === 'CANCELLED' && order.status !== 'CANCELLED';

    // سفارش ترب‌پی: لغو = بازپرداخت (یا جلوگیری از زنده‌شدن پرداخت در جریان).
    // اگر ترب‌پی قطعاً رد کند، خطا می‌دهد و سفارش محلی لغو نمی‌شود.
    if (cancelling && order.paymentGateway === TOROBPAY) {
      await this.torobpay.refundOnCancel(order.id);
    }
    // دیجی‌پی: لغو سفارش پرداخت‌شده = بازگشت وجه؛ اگر دیجی‌پی رد کند خطا می‌دهد و سفارش لغو نمی‌شود
    if (cancelling && order.paymentGateway === DIGIPAY) {
      await this.digipay.refundOnCancel(order.id);
    }
    // اسنپ‌پی: لغو سفارش settle‌شده = cancel اسنپ‌پی (برگشت‌ناپذیر)؛ رد شود → سفارش لغو نمی‌شود
    if (cancelling && order.paymentGateway === SNAPPPAY) {
      await this.snappay.refundOnCancel(order.id);
    }

    let updated;
    if (cancelling) {
      updated = await this.prisma.$transaction(async (tx) => {
        // برگرداندن موجودی فقط یک بار: شرط stockApplied=true اتمیک است، پس دو
        // لغو همزمان یا تغییر هم‌زمان توسط درگاه موجودی را دوبار برنمی‌گرداند.
        const released = await tx.order.updateMany({
          where: { id, tenantId: order.tenantId, stockApplied: true },
          data: { stockApplied: false },
        });
        if (released.count) {
          // اقلام دارای تنوع: موجودی به همان تنوع برمی‌گردد (نه محصول مادر)
          await applyStock(tx, order.items, 'increment', { orderId: order.id });
        }
        return tx.order.update({
          where: { id },
          data: { ...data, status: 'CANCELLED' },
        });
      });
    } else {
      if (dto.status) data.status = dto.status;
      updated = await this.prisma.scoped.order.update({
        where: { id },
        data,
      });
    }

    // فروش لغو شد → فاکتور رسمی معتبرش هم ابطال می‌شود (سند فروشِ انجام‌نشده)
    if (cancelling) {
      await this.invoices.cancelForOrder(order.id);
    }

    // دیجی‌پی (خرید اعتباری): با ارسال/تحویل سفارش، تحویل کالا به دیجی‌پی اعلام می‌شود
    // (idempotent؛ اگر نشد، cron تطبیق دوباره تلاش می‌کند)
    if (
      !cancelling &&
      statusChanged &&
      order.paymentGateway === DIGIPAY &&
      (dto.status === 'SHIPPED' || dto.status === 'DELIVERED')
    ) {
      void this.digipay.deliverIfDue(order.id).catch(() => undefined);
    }

    // اعلان پیامکی تغییر وضعیت به مشتری (fire-and-forget)
    if (statusChanged && order.customer?.phone) {
      const label = STATUS_FA[dto.status as string] ?? dto.status;
      let msg = `سفارش شماره ${order.orderNumber} ${label}.`;
      if (dto.status === 'SHIPPED') {
        msg += shipmentSmsLines(shipmentInfo({ ...order, ...data }));
      }
      // سفارش دستیِ کالای فایلی همین حالا قطعی شد → لینک دانلود برای مشتری
      const nowUnlocked = downloadsUnlocked({ ...order, status: dto.status as string });
      if (nowUnlocked && !downloadsUnlocked(order) && (await this.digital.orderHasDigital(order.id))) {
        msg += `\nدانلود فایل‌ها:\n${this.digital.downloadsPageUrl(order.id)}`;
      }
      void this.sms.send(order.customer.phone, msg);
    } else if (
      // کد رهگیری بعد از «ارسال شد» ثبت یا اصلاح شد → مشتری باید خبردار شود
      !statusChanged &&
      order.status === 'SHIPPED' &&
      order.customer?.phone &&
      data.trackingCode &&
      data.trackingCode !== normalizeTrackingCode(order.trackingCode ?? '')
    ) {
      const info = shipmentInfo({ ...order, ...data });
      void this.sms.send(
        order.customer.phone,
        `رهگیری سفارش شماره ${order.orderNumber}:${shipmentSmsLines(info)}`,
      );
    }

    return updated;
  }

  /** کارت‌به‌کارت: تأیید واریز (سفارش → پرداخت‌شده/در حال پردازش) */
  async confirmCardPayment(id: string, actor: Actor) {
    const order = await this.findRaw(id);
    return this.cardToCard.confirm(order.tenantId, id, actor);
  }

  /** کارت‌به‌کارت: رد واریز (سفارش لغو و موجودی آزاد) */
  async rejectCardPayment(id: string, reason: string | undefined, actor: Actor) {
    const order = await this.findRaw(id);
    return this.cardToCard.reject(order.tenantId, id, reason, actor);
  }

  // سازگاری با مسیر قدیمی
  updateStatus(id: string, status: string) {
    return this.update(id, { status });
  }

  /**
   * سفارش‌هایی که به درگاه رفته‌اند ولی مشتری هرگز برنگشته (تب را بسته).
   * بدون این، تا ابد PENDING می‌مانند.
   *
   * عمداً از prisma خام استفاده می‌شود نه scoped — cron خارج از
   * context درخواست اجرا می‌شود و tenant ندارد.
   */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async expireAbandonedOrders() {
    const cutoff = new Date(Date.now() - 30 * 60 * 1000);
    // سفارش زرین‌پال از لحظه‌ی ثبت موجودی رزرو می‌کند؛ اگر مشتری برنگشت،
    // باید هم بسته شود هم موجودی‌اش آزاد — دقیقاً یک بار (failUnpaidOrder).
    const stale = await this.prisma.order.findMany({
      where: {
        paymentStatus: 'PENDING',
        // ترب‌پی چرخه‌ی خودش را دارد و cron تطبیق TorobPayService آن را می‌بندد.
        // دیجی‌پی هم وقتی verify در جریان است (VERIFYING) با cron خودش حل می‌شود؛
        // بستن این سفارش‌ها اینجا ممکن بود پرداخت تأییدشده را لغو کند.
        AND: [
          { paymentGateway: { not: null } },
          { paymentGateway: { not: TOROBPAY } },
          // کارت‌به‌کارت مهلت و چرخه‌ی خودش را دارد (CardToCardService.expireUnpaid)
          { paymentGateway: { not: CARD_TO_CARD } },
          { NOT: { paymentGateway: DIGIPAY, paymentState: 'VERIFYING' } },
          // اسنپ‌پی: verify/settle در جریان با cron خودش حل می‌شود
          { NOT: { paymentGateway: SNAPPPAY, paymentState: { in: ['VERIFYING', 'VERIFIED'] } } },
        ],
        createdAt: { lt: cutoff },
      },
      select: { id: true },
      take: 500,
    });
    let released = 0;
    for (const o of stale) {
      try {
        if (await failUnpaidOrder(this.prisma, o.id)) released++;
      } catch (e: any) {
        this.logger.error(`بستن سفارش رهاشده ${o.id} ناموفق: ${e?.message ?? e}`);
      }
    }
    if (stale.length) {
      this.logger.log(`${stale.length} سفارش رهاشده بسته شد (${released} رزرو موجودی آزاد شد)`);
    }
  }

}