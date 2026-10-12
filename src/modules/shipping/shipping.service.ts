import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateShippingMethodDto,
  UpdateShippingMethodDto,
} from './dto/shipping.dto';

@Injectable()
export class ShippingService {
  constructor(private readonly prisma: PrismaService) {}

  /** پس‌کرایه هزینه‌ی آنلاین ندارد؛ آستانه هم فقط برای FREE_ABOVE معنا دارد */
  private clean<T extends { type?: string; cost?: number; freeAbove?: number | null; description?: string | null }>(dto: T): T {
    const out = { ...dto };
    if (out.type === 'ON_DELIVERY') {
      out.cost = 0;
      out.freeAbove = null;
    } else if (out.type === 'FLAT') {
      out.freeAbove = null;
    }
    if (typeof out.description === 'string') out.description = out.description.trim() || null;
    return out;
  }

  create(dto: CreateShippingMethodDto) {
    return this.prisma.scoped.shippingMethod.create({ data: this.clean(dto) as any });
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
      data: this.clean(dto) as any,
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.shippingMethod.delete({ where: { id } });
  }

  /**
   * محاسبه‌ی هزینه‌ی یک روش ارسال بر اساس جمع کالاها (subtotal).
   * برای FREE_ABOVE اگر جمع از آستانه عبور کند، صفر می‌شود.
   * پس‌کرایه (ON_DELIVERY) همیشه صفر است چون آنلاین گرفته نمی‌شود.
   */
  static resolveCost(
    method: { type: string; cost: any; freeAbove: any },
    subtotal: number,
  ): number {
    if (method.type === 'ON_DELIVERY') return 0;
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

  /**
   * برچسب نمایشی هزینه برای استورفرانت/فاکتور — تا روش‌هایی که هزینه‌ی
   * آنلاین ندارند «رایگان» نوشته نشوند مگر واقعاً رایگان باشند.
   */
  static costLabel(
    method: { type: string; cost: any; freeAbove: any },
    subtotal?: number,
  ): { amount: number; label: string; payOnDelivery: boolean } {
    if (method.type === 'ON_DELIVERY') {
      return { amount: 0, label: 'پس‌کرایه', payOnDelivery: true };
    }
    const amount =
      subtotal == null ? Number(method.cost) || 0 : ShippingService.resolveCost(method, subtotal);
    return {
      amount,
      label: amount === 0 ? 'رایگان' : `${Math.round(amount).toLocaleString('fa-IR')} تومان`,
      payOnDelivery: false,
    };
  }
}
