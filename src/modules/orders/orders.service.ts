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

  async updateStatus(id: string, status: string) {
    await this.findOne(id);
    return this.prisma.scoped.order.update({
      where: { id },
      data: { status: status as any },
    });
  }
}
