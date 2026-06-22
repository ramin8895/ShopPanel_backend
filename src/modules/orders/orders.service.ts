import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(status?: string) {
    return this.prisma.scoped.order.findMany({
      where: status ? { status: status as any } : {},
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

    const cancelling =
      dto.status === 'CANCELLED' && order.status !== 'CANCELLED';

    // لغو سفارش: اگر موجودی قبلاً کسر شده بود، برگردان
    if (cancelling && order.stockApplied) {
      return this.prisma.$transaction(async (tx) => {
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
    }

    if (dto.status) data.status = dto.status;
    return this.prisma.scoped.order.update({ where: { id }, data });
  }

  // سازگاری با مسیر قدیمی
  updateStatus(id: string, status: string) {
    return this.update(id, { status });
  }
}
