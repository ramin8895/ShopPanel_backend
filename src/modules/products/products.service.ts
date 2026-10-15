import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SeoService } from '../seo/seo.service';
import { PlanAccessService } from '../plans/plan-access.service';
import { DigitalService } from '../digital/digital.service';
import { CreateProductDto, UpdateProductDto } from './dto/product.dto';
import { syncVariantStock } from '../../common/utils/stock';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly seo: SeoService,
    private readonly access: PlanAccessService,
    private readonly digital: DigitalService,
  ) {}

  // از this.prisma.scoped استفاده می‌کنیم تا tenantId خودکار اعمال شود.

  /** سقف تعداد محصول طبق پلن اشتراک را بررسی می‌کند (null = نامحدود). */
  private async assertWithinProductLimit() {
    const tenantId = this.cls.get<string>('tenantId');
    const limit = (await this.access.get(tenantId)).limits.products;
    if (limit == null) return; // نامحدود
    // محصولات حذف‌شده در سقف پلن حساب نمی‌شوند
    const count = await this.prisma.scoped.product.count({
      where: { deletedAt: null },
    });
    if (count >= limit) throw PlanAccessService.limitError('products', limit);
  }

  /** نگاشت آرایه‌ی variant ورودی به ساختار nested create پریزما */
  private variantCreate(variants?: CreateProductDto['variants']) {
    if (!variants?.length) return undefined;
    return {
      create: variants.map((v, i) => ({
        // شناسه‌ی ارسالیِ کلاینت در ساخت نادیده گرفته می‌شود
        name: v.name,
        options: (v.options ?? undefined) as any,
        sku: v.sku,
        price: v.price ?? null,
        stock: v.stock ?? 0,
        imageUrl: v.imageUrl,
        sortOrder: v.sortOrder ?? i,
        isActive: v.isActive ?? true,
      })),
    };
  }

  /**
   * ذخیره‌ی تنوع‌ها بر اساس شناسه:
   *  - تنوعِ دارای id موجود → به‌روزرسانی (موجودی فقط اگر فرستاده شده باشد؛
   *    پنل موجودیِ دست‌نخورده را نمی‌فرستد تا فرمی که مدتی باز مانده، موجودیِ
   *    کم‌شده با سفارش‌های این فاصله را با عدد قدیمی بازنویسی نکند)
   *  - بدون id → ساخت
   *  - تنوعی که در لیست نیست → حذف
   * و در پایان موجودی محصول = جمع تنوع‌های فعال.
   */
  private async saveVariants(productId: string, variants: NonNullable<UpdateProductDto['variants']>) {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.productVariant.findMany({ where: { productId }, select: { id: true } });
      const known = new Set(existing.map((v) => v.id));
      const keep = variants.filter((v) => v.id && known.has(v.id)).map((v) => v.id as string);
      await tx.productVariant.deleteMany({ where: { productId, id: { notIn: keep } } });
      for (const [i, v] of variants.entries()) {
        const data = {
          name: v.name,
          sku: v.sku ?? null,
          price: v.price ?? null,
          sortOrder: v.sortOrder ?? i,
          ...(v.options !== undefined ? { options: v.options as any } : {}),
          ...(v.imageUrl !== undefined ? { imageUrl: v.imageUrl } : {}),
          ...(v.isActive !== undefined ? { isActive: v.isActive } : {}),
        };
        if (v.id && known.has(v.id)) {
          await tx.productVariant.update({
            where: { id: v.id },
            data: { ...data, ...(v.stock !== undefined ? { stock: v.stock } : {}) },
          });
        } else {
          await tx.productVariant.create({ data: { ...data, productId, stock: v.stock ?? 0 } });
        }
      }
      await syncVariantStock(tx, productId);
    });
  }

  async create(dto: CreateProductDto) {
    await this.assertWithinProductLimit();
    const { images, attributes, variants, ...rest } = dto;
    const created = await this.prisma.scoped.product.create({
      data: {
        ...rest,
        // محصول دارای تنوع: موجودی = جمع موجودی تنوع‌ها (نه عدد جدای فرم)
        stock: variants?.length
          ? variants.filter((v) => v.isActive !== false).reduce((n, v) => n + (v.stock ?? 0), 0)
          : dto.stock ?? 0,
        status: dto.status ?? 'ACTIVE',
        images: images?.length
          ? {
              create: images.map((img, i) => ({
                url: img.url,
                alt: img.alt,
                sortOrder: img.sortOrder ?? i,
              })),
            }
          : undefined,
        attributes: attributes?.length
          ? {
              create: attributes.map((a) => ({ name: a.name, value: a.value })),
            }
          : undefined,
        variants: this.variantCreate(variants),
      } as any,
      include: {
        images: true,
        attributes: true,
        variants: { orderBy: { sortOrder: 'asc' } },
        category: true,
        brand: true,
      },
    });
    // اگر ریدایرکتی از این آدرس (مثلاً محصول حذف‌شده‌ی قبلی) مانده، صفحه را نپوشاند
    await this.seo.onPathLive(created.tenantId, `/product/${created.slug}`);
    return created;
  }

  findAll(params: { search?: string; categoryId?: string; brandId?: string }) {
    return this.prisma.scoped.product.findMany({
      where: {
        deletedAt: null,
        ...(params.categoryId ? { categoryId: params.categoryId } : {}),
        ...(params.brandId ? { brandId: params.brandId } : {}),
        ...(params.search
          ? { title: { contains: params.search, mode: 'insensitive' } }
          : {}),
      },
      include: {
        images: { orderBy: { sortOrder: 'asc' }, take: 1 },
        category: true,
        brand: true,
        // پنل: محصول تنوع‌دار موجودی‌اش را از تنوع‌ها می‌گیرد (ویرایش سریع ندارد)
        _count: { select: { variants: { where: { isActive: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const product = await this.prisma.scoped.product.findFirst({
      where: { id, deletedAt: null },
      include: {
        images: { orderBy: { sortOrder: 'asc' } },
        attributes: true,
        variants: { orderBy: { sortOrder: 'asc' } },
        category: true,
        brand: true,
        files: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, fileName: true, mimeType: true, size: true, sortOrder: true, createdAt: true },
        },
      },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');
    return product;
  }

  async update(id: string, dto: UpdateProductDto) {
    const current = await this.findOne(id); // اطمینان از تعلق به همین tenant

    const { images, attributes, variants, ...rest } = dto;
    // محصول دارای تنوع: موجودی از جمع تنوع‌ها می‌آید؛ عدد جدای فرم نادیده
    const hasVariants = variants ? variants.length > 0 : current.variants.length > 0;
    if (hasVariants) delete (rest as { stock?: number }).stock;

    // تصاویر/ویژگی‌ها: اگر آمد، قبلی‌ها پاک و جایگزین می‌شوند.
    // تنوع‌ها: به‌روزرسانی بر اساس شناسه (پایین‌تر) — نه حذف و ساخت دوباره.
    if (variants) await this.saveVariants(id, variants);

    const updated = await this.prisma.scoped.product.update({
      where: { id },
      data: {
        ...rest,
        ...(images
          ? {
              images: {
                deleteMany: {},
                create: images.map((img, i) => ({
                  url: img.url,
                  alt: img.alt,
                  sortOrder: img.sortOrder ?? i,
                })),
              },
            }
          : {}),
        ...(attributes
          ? {
              attributes: {
                deleteMany: {},
                create: attributes.map((a) => ({
                  name: a.name,
                  value: a.value,
                })),
              },
            }
          : {}),
      } as any,
      include: {
        images: true,
        attributes: true,
        variants: { orderBy: { sortOrder: 'asc' } },
        category: true,
        brand: true,
      },
    });
    // اسلاگ عوض شد → ریدایرکت ۳۰۱ خودکار از آدرس قبلی
    if (dto.slug && dto.slug !== current.slug) {
      await this.seo.onSlugChange(current.tenantId, '/product', current.slug, updated.slug);
    }
    return updated;
  }

  async remove(id: string) {
    const product = await this.findOne(id);
    // تلاش برای حذف واقعی؛ تصاویر/ویژگی‌ها/تنوع‌ها/نظرات و... با
    // onDelete: Cascade خودکار پاک می‌شوند. تنها مانع، OrderItem است که
    // برای حفظ تاریخچه‌ی سفارش نباید حذف شود.
    const redirectAway = () =>
      this.seo.onProductDeleted(product.tenantId, product.slug, product.category?.slug);
    // فایل‌های کالای فایلی: فقط در حذف فیزیکی از دیسک پاک می‌شوند؛ در حذف
    // نرم می‌مانند تا خریداران قبلی همچنان دانلود کنند.
    const fileKeys = (
      await this.prisma.productFile.findMany({ where: { productId: id }, select: { storageKey: true } })
    ).map((f) => f.storageKey);
    try {
      await this.prisma.scoped.product.delete({ where: { id } });
      await this.digital.purgeStorage(fileKeys);
      await redirectAway();
      return { deleted: 'hard' as const };
    } catch (e) {
      // P2003 = نقض کلید خارجی (محصول در سفارش‌ها استفاده شده) → حذف نرم
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2003'
      ) {
        await this.prisma.scoped.product.update({
          where: { id },
          data: {
            deletedAt: new Date(),
            status: 'ARCHIVED',
            // اسلاگ را آزاد می‌کنیم تا فروشنده بتواند محصولی با همان اسلاگ
            // بسازد (unique([tenantId, slug]) وگرنه با ردیف حذف‌شده تداخل دارد)
            slug: `${product.slug}-deleted-${Date.now()}`,
          },
        });
        await redirectAway();
        return { deleted: 'soft' as const };
      }
      throw e;
    }
  }
}
