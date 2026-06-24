import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateProductDto, UpdateProductDto } from './dto/product.dto';

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  // از this.prisma.scoped استفاده می‌کنیم تا tenantId خودکار اعمال شود.

  /** سقف تعداد محصول طبق پلن اشتراک را بررسی می‌کند (null = نامحدود). */
  private async assertWithinProductLimit() {
    const tenantId = this.cls.get<string>('tenantId');
    const sub = await this.prisma.subscription.findUnique({
      where: { tenantId },
      select: { plan: { select: { productLimit: true } } },
    });
    const limit = sub?.plan?.productLimit ?? null;
    if (limit == null) return; // نامحدود
    const count = await this.prisma.scoped.product.count();
    if (count >= limit) {
      throw new ForbiddenException(
        `به سقف ${limit} محصولِ پلن خود رسیده‌اید. برای محصول بیشتر، پلن را ارتقا دهید.`,
      );
    }
  }

  /** نگاشت آرایه‌ی variant ورودی به ساختار nested create پریزما */
  private variantCreate(variants?: CreateProductDto['variants']) {
    if (!variants?.length) return undefined;
    return {
      create: variants.map((v, i) => ({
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

  async create(dto: CreateProductDto) {
    await this.assertWithinProductLimit();
    const { images, attributes, variants, ...rest } = dto;
    return this.prisma.scoped.product.create({
      data: {
        ...rest,
        stock: dto.stock ?? 0,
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
  }

  findAll(params: { search?: string; categoryId?: string; brandId?: string }) {
    return this.prisma.scoped.product.findMany({
      where: {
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
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const product = await this.prisma.scoped.product.findFirst({
      where: { id },
      include: {
        images: { orderBy: { sortOrder: 'asc' } },
        attributes: true,
        variants: { orderBy: { sortOrder: 'asc' } },
        category: true,
        brand: true,
      },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');
    return product;
  }

  async update(id: string, dto: UpdateProductDto) {
    await this.findOne(id); // اطمینان از تعلق به همین tenant

    const { images, attributes, variants, ...rest } = dto;

    // برای سادگی: اگر images/attributes/variants آمد، قبلی‌ها را پاک و جایگزین کن
    return this.prisma.scoped.product.update({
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
        ...(variants
          ? {
              variants: {
                deleteMany: {},
                ...this.variantCreate(variants),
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
  }

  async remove(id: string) {
    await this.findOne(id);
    // images و attributes با onDelete: Cascade خودکار حذف می‌شوند
    return this.prisma.scoped.product.delete({ where: { id } });
  }
}
