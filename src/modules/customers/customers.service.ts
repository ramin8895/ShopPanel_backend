import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  /** لیست مشتریان فروشگاه با تعداد سفارش و مجموع خرید */
  async findAll(search?: string) {
    const customers = await this.prisma.scoped.customer.findMany({
      where: search
        ? {
            OR: [
              { fullName: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search } },
            ],
          }
        : {},
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        createdAt: true,
        _count: { select: { orders: true } },
        orders: { select: { totalAmount: true } },
      },
    });

    return customers.map((c) => ({
      id: c.id,
      fullName: c.fullName,
      phone: c.phone,
      email: c.email,
      createdAt: c.createdAt,
      orderCount: c._count.orders,
      totalSpent: c.orders.reduce((s, o) => s + Number(o.totalAmount), 0),
    }));
  }

  /** جزئیات یک مشتری به‌همراه سفارش‌هایش */
  async findOne(id: string) {
    const customer = await this.prisma.scoped.customer.findFirst({
      where: { id },
      include: {
        orders: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalAmount: true,
            createdAt: true,
          },
        },
      },
    });
    if (!customer) throw new NotFoundException('مشتری پیدا نشد');
    return customer;
  }
}
