import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { Cron, CronExpression } from '@nestjs/schedule';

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
  ) {}

  findAll(status?: string) {
    return this.prisma.scoped.order.findMany({
      where: {
        // سفارش‌هایی که به درگاه رفته‌اند و پرداختشان شکست خورده،
        // برای فروشنده نمایش داده نمی‌شوند. سفارش پرداخت‌در‌محل
        // (paymentGateway = null) دست‌نخورده می‌ماند.
        NOT: { paymentStatus: 'FAILED', paymentGateway: { not: null } },
        ...(status ? { status: status as any } : {}),
      },
      include: {
        customer: true,
        items: { include: { product: { select: { title: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const order = await this.prisma.scoped.order.findFirst({
      where: { id },
      include: {
        customer: true,
        items: { include: { product: true } },
      },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    return order;
  }

  async update(id: string, dto: { status?: string; trackingCode?: string }) {
    const order = await this.findOne(id);

    const data: { status?: any; trackingCode?: string } = {};
    if (dto.trackingCode !== undefined) data.trackingCode = dto.trackingCode;

    const statusChanged = !!dto.status && dto.status !== order.status;
    const cancelling =
      dto.status === 'CANCELLED' && order.status !== 'CANCELLED';

    let updated;
    if (cancelling && order.stockApplied) {
      // لغو سفارش: اگر موجودی قبلاً کسر شده بود، برگردان
      updated = await this.prisma.$transaction(async (tx) => {
        for (const it of order.items) {
          await tx.product.update({
            where: { id: it.productId },
            data: { stock: { increment: it.quantity } },
          });
        }
        return tx.order.update({
          where: { id },
          data: { ...data, status: 'CANCELLED', stockApplied: false },
        });
      });
    } else {
      if (dto.status) data.status = dto.status;
      updated = await this.prisma.scoped.order.update({
        where: { id },
        data,
      });
    }

    // اعلان پیامکی تغییر وضعیت به مشتری (fire-and-forget)
    if (statusChanged && order.customer?.phone) {
      const label = STATUS_FA[dto.status as string] ?? dto.status;
      let msg = `سفارش شماره ${order.orderNumber} ${label}.`;
      const track = data.trackingCode ?? order.trackingCode;
      if (dto.status === 'SHIPPED' && track) {
        msg += ` کد رهگیری: ${track}`;
      }
      void this.sms.send(order.customer.phone, msg);
    }

    return updated;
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
    const res = await this.prisma.order.updateMany({
      where: {
        paymentStatus: 'PENDING',
        paymentGateway: { not: null },
        stockApplied: false,
        createdAt: { lt: cutoff },
      },
      data: { paymentStatus: 'FAILED', status: 'CANCELLED' },
    });
    if (res.count) {
      this.logger.log(`${res.count} سفارش رهاشده بسته شد`);
    }
  }
}