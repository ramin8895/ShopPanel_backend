import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CleanAddress, normalizeAddress, RawAddress } from './address.util';

/** سقف آدرس ذخیره‌شده برای هر مشتری */
export const MAX_SAVED_ADDRESSES = 10;

const SELECT = {
  id: true,
  title: true,
  recipientName: true,
  recipientPhone: true,
  province: true,
  city: true,
  postalCode: true,
  address: true,
  lat: true,
  lng: true,
  isDefault: true,
} as const;

const cleanTitle = (t?: string | null) => {
  const v = (t ?? '').replace(/\s+/g, ' ').trim();
  return v ? v.slice(0, 40) : null;
};

@Injectable()
export class CustomerAddressesService {
  constructor(private readonly prisma: PrismaService) {}

  list(tenantId: string, customerId: string) {
    return this.prisma.customerAddress.findMany({
      where: { tenantId, customerId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      take: MAX_SAVED_ADDRESSES,
      select: SELECT,
    });
  }

  async create(
    tenantId: string,
    customerId: string,
    input: RawAddress & { title?: string | null; isDefault?: boolean },
  ) {
    const addr = normalizeAddress(input);
    return this.prisma.$transaction(async (tx) => {
      const count = await tx.customerAddress.count({ where: { tenantId, customerId } });
      if (count >= MAX_SAVED_ADDRESSES) {
        throw new BadRequestException(
          `حداکثر ${MAX_SAVED_ADDRESSES} آدرس می‌توانید ذخیره کنید؛ یکی از آدرس‌ها را حذف کنید`,
        );
      }
      const makeDefault = input.isDefault === true || count === 0;
      if (makeDefault) {
        await tx.customerAddress.updateMany({
          where: { tenantId, customerId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.customerAddress.create({
        data: { tenantId, customerId, title: cleanTitle(input.title), ...addr, isDefault: makeDefault },
        select: SELECT,
      });
    });
  }

  async update(
    tenantId: string,
    customerId: string,
    id: string,
    input: RawAddress & { title?: string | null; isDefault?: boolean },
  ) {
    const addr = normalizeAddress(input);
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.customerAddress.findFirst({ where: { id, tenantId, customerId } });
      if (!found) throw new NotFoundException('آدرس پیدا نشد');
      const makeDefault = input.isDefault === true;
      if (makeDefault) {
        await tx.customerAddress.updateMany({
          where: { tenantId, customerId, isDefault: true, NOT: { id } },
          data: { isDefault: false },
        });
      }
      return tx.customerAddress.update({
        where: { id },
        data: {
          title: cleanTitle(input.title),
          ...addr,
          ...(makeDefault ? { isDefault: true } : {}),
        },
        select: SELECT,
      });
    });
  }

  async setDefault(tenantId: string, customerId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.customerAddress.findFirst({ where: { id, tenantId, customerId } });
      if (!found) throw new NotFoundException('آدرس پیدا نشد');
      await tx.customerAddress.updateMany({
        where: { tenantId, customerId, isDefault: true },
        data: { isDefault: false },
      });
      return tx.customerAddress.update({ where: { id }, data: { isDefault: true }, select: SELECT });
    });
  }

  async remove(tenantId: string, customerId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const found = await tx.customerAddress.findFirst({ where: { id, tenantId, customerId } });
      if (!found) throw new NotFoundException('آدرس پیدا نشد');
      await tx.customerAddress.delete({ where: { id } });
      // اگر آدرس پیش‌فرض حذف شد، جدیدترین آدرس باقی‌مانده پیش‌فرض می‌شود
      if (found.isDefault) {
        const next = await tx.customerAddress.findFirst({
          where: { tenantId, customerId },
          orderBy: { updatedAt: 'desc' },
        });
        if (next) await tx.customerAddress.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
    return { ok: true };
  }

  /**
   * ذخیره‌ی آدرسِ همین سفارش برای خرید بعدی (بعد از ثبت موفق سفارش).
   * آدرس تکراری (همان موقعیت و همان متن) دوباره ساخته نمی‌شود، فقط به‌روز می‌شود.
   * هر خطایی بی‌صدا نادیده گرفته می‌شود تا ثبت سفارش را خراب نکند.
   */
  async saveFromOrder(
    tenantId: string,
    customerId: string,
    addr: CleanAddress,
    title?: string | null,
  ): Promise<void> {
    try {
      const existing = await this.prisma.customerAddress.findMany({
        where: { tenantId, customerId },
        select: { id: true, address: true, lat: true, lng: true },
      });
      const same = existing.find(
        (e) =>
          e.address.trim() === addr.address &&
          (addr.lat == null || addr.lng == null
            ? e.lat == null
            : e.lat != null &&
              e.lng != null &&
              Math.abs(e.lat - addr.lat) < 0.00005 &&
              Math.abs(e.lng - addr.lng) < 0.00005),
      );
      if (same) {
        await this.prisma.customerAddress.update({
          where: { id: same.id },
          data: { ...addr, ...(cleanTitle(title) ? { title: cleanTitle(title) } : {}) },
        });
        return;
      }
      if (existing.length >= MAX_SAVED_ADDRESSES) return;
      await this.prisma.customerAddress.create({
        data: {
          tenantId,
          customerId,
          title: cleanTitle(title),
          ...addr,
          isDefault: existing.length === 0,
        },
      });
    } catch {
      /* ذخیره‌ی آدرس اختیاری است */
    }
  }
}
