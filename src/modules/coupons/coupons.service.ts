import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCouponDto, UpdateCouponDto } from './dto/coupon.dto';

export interface CouponComputation {
  coupon: { id: string; code: string };
  discount: number;
}

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  // ───────────── CRUD داشبورد (scoped) ─────────────

  private normalize(dto: CreateCouponDto | UpdateCouponDto) {
    const data: Record<string, any> = { ...dto };
    if (data.code) data.code = String(data.code).trim().toUpperCase();
    if (data.startsAt) data.startsAt = new Date(data.startsAt);
    if (data.expiresAt) data.expiresAt = new Date(data.expiresAt);
    return data;
  }

  create(dto: CreateCouponDto) {
    return this.prisma.scoped.coupon.create({
      data: this.normalize(dto) as any,
    });
  }

  findAll() {
    return this.prisma.scoped.coupon.findMany({
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { redemptions: true } } },
    });
  }

  async findOne(id: string) {
    const coupon = await this.prisma.scoped.coupon.findFirst({ where: { id } });
    if (!coupon) throw new NotFoundException('کد تخفیف پیدا نشد');
    return coupon;
  }

  async update(id: string, dto: UpdateCouponDto) {
    await this.findOne(id);
    return this.prisma.scoped.coupon.update({
      where: { id },
      data: this.normalize(dto) as any,
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.coupon.delete({ where: { id } });
  }

  // ───────────── اعتبارسنجی و محاسبه (storefront، unscoped) ─────────────

  /**
   * اعتبارسنجی کد تخفیف و محاسبه‌ی مبلغ آن روی جمع کالاها.
   * در صورت نامعتبر بودن، BadRequestException با پیام فارسی پرتاب می‌شود.
   * این متد commit نمی‌کند؛ افزایش usedCount در ثبت سفارش انجام می‌شود.
   */
  async validateAndCompute(
    tenantId: string,
    rawCode: string,
    subtotal: number,
    customerId?: string | null,
  ): Promise<CouponComputation> {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) throw new BadRequestException('کد تخفیف وارد نشده است');

    const coupon = await this.prisma.coupon.findFirst({
      where: { tenantId, code },
    });
    if (!coupon || !coupon.isActive) {
      throw new BadRequestException('کد تخفیف معتبر نیست');
    }

    const now = new Date();
    if (coupon.startsAt && now < coupon.startsAt) {
      throw new BadRequestException('کد تخفیف هنوز فعال نشده است');
    }
    if (coupon.expiresAt && now > coupon.expiresAt) {
      throw new BadRequestException('کد تخفیف منقضی شده است');
    }
    if (
      coupon.minOrderAmount != null &&
      subtotal < Number(coupon.minOrderAmount)
    ) {
      throw new BadRequestException(
        `حداقل مبلغ سفارش برای این کد ${Number(
          coupon.minOrderAmount,
        ).toLocaleString('fa-IR')} تومان است`,
      );
    }
    if (
      coupon.usageLimit != null &&
      coupon.usedCount >= coupon.usageLimit
    ) {
      throw new BadRequestException('ظرفیت استفاده از این کد تخفیف پر شده است');
    }
    if (coupon.perCustomerLimit != null && customerId) {
      const used = await this.prisma.couponRedemption.count({
        where: { couponId: coupon.id, customerId },
      });
      if (used >= coupon.perCustomerLimit) {
        throw new BadRequestException(
          'سقف استفاده‌ی شما از این کد تخفیف پر شده است',
        );
      }
    }

    const discount = CouponsService.computeDiscount(coupon, subtotal);
    if (discount <= 0) {
      throw new BadRequestException('این کد تخفیف برای سبد شما اثری ندارد');
    }

    return { coupon: { id: coupon.id, code: coupon.code }, discount };
  }

  /** مبلغ تخفیف بر اساس نوع کوپن و جمع کالاها (سقف‌خورده به subtotal) */
  static computeDiscount(
    coupon: { type: string; value: any; maxDiscount: any },
    subtotal: number,
  ): number {
    let discount = 0;
    if (coupon.type === 'PERCENT') {
      discount = Math.round((subtotal * Number(coupon.value)) / 100);
      if (coupon.maxDiscount != null) {
        discount = Math.min(discount, Number(coupon.maxDiscount));
      }
    } else {
      discount = Number(coupon.value);
    }
    return Math.max(0, Math.min(discount, subtotal));
  }
}
