import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateShippingMethodDto,
  UpdateShippingMethodDto,
} from './dto/shipping.dto';

@Injectable()
export class ShippingService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateShippingMethodDto) {
    return this.prisma.scoped.shippingMethod.create({ data: dto as any });
  }

  findAll() {
    return this.prisma.scoped.shippingMethod.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(id: string) {
    const method = await this.prisma.scoped.shippingMethod.findFirst({
      where: { id },
    });
    if (!method) throw new NotFoundException('روش ارسال پیدا نشد');
    return method;
  }

  async update(id: string, dto: UpdateShippingMethodDto) {
    await this.findOne(id);
    return this.prisma.scoped.shippingMethod.update({
      where: { id },
      data: dto as any,
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.shippingMethod.delete({ where: { id } });
  }

  /**
   * محاسبه‌ی هزینه‌ی یک روش ارسال بر اساس جمع کالاها (subtotal).
   * برای FREE_ABOVE اگر جمع از آستانه عبور کند، صفر می‌شود.
   */
  static resolveCost(
    method: { type: string; cost: any; freeAbove: any },
    subtotal: number,
  ): number {
    const cost = Number(method.cost) || 0;
    if (
      method.type === 'FREE_ABOVE' &&
      method.freeAbove != null &&
      subtotal >= Number(method.freeAbove)
    ) {
      return 0;
    }
    return cost;
  }
}
