import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCampaignDto, UpdateCampaignDto } from './dto/campaign.dto';
import { PricingService } from './pricing.service';
import { expandCategories } from './pricing';

type CampaignInput = Partial<CreateCampaignDto>;

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly pricing: PricingService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  /** اعتبارسنجی منطقی + تمیزکاری شناسه‌ها (فقط شناسه‌های همین فروشگاه) */
  private async normalize(input: CampaignInput, current?: Record<string, any>) {
    const merged = { ...(current ?? {}), ...input } as Record<string, any>;
    const tenantId = this.tenantId();

    const startsAt = new Date(merged.startsAt);
    const endsAt = new Date(merged.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new BadRequestException('زمان شروع و پایان رویداد معتبر نیست');
    }
    if (endsAt <= startsAt) {
      throw new BadRequestException('پایان رویداد باید بعد از شروع آن باشد');
    }

    const type = merged.discountType === 'FIXED' ? 'FIXED' : 'PERCENT';
    const value = Number(merged.value);
    if (type === 'PERCENT' && (value < 1 || value > 90)) {
      throw new BadRequestException('درصد تخفیف باید بین ۱ تا ۹۰ باشد');
    }
    if (type === 'FIXED' && value < 1) {
      throw new BadRequestException('مبلغ تخفیف معتبر نیست');
    }

    const data: Record<string, any> = {};
    for (const k of [
      'name',
      'label',
      'scope',
      'discountType',
      'value',
      'maxDiscount',
      'isActive',
      'skipDiscounted',
      'allowCoupons',
      'showCountdown',
      'bannerImageUrl',
    ]) {
      if (k in input) data[k] = (input as any)[k];
    }
    if ('startsAt' in input) data.startsAt = startsAt;
    if ('endsAt' in input) data.endsAt = endsAt;
    if (typeof data.label === 'string') data.label = data.label.trim() || null;
    if (typeof data.name === 'string') data.name = data.name.trim();
    if (type === 'FIXED') data.maxDiscount = null;

    // فقط آرایه‌ی مربوط به scope نگه داشته می‌شود؛ بقیه خالی
    const scope = merged.scope as string;
    const clean = async (
      ids: string[] | undefined,
      model: 'category' | 'brand' | 'product',
    ) => {
      const list = Array.from(new Set((ids ?? []).filter(Boolean)));
      if (!list.length) return [];
      const where: any = { tenantId, id: { in: list } };
      if (model === 'product') where.deletedAt = null;
      const found = await (this.prisma[model] as any).findMany({
        where,
        select: { id: true },
      });
      return found.map((f: { id: string }) => f.id);
    };
    data.categoryIds =
      scope === 'CATEGORIES' ? await clean(merged.categoryIds, 'category') : [];
    data.brandIds = scope === 'BRANDS' ? await clean(merged.brandIds, 'brand') : [];
    data.productIds =
      scope === 'PRODUCTS' ? await clean(merged.productIds, 'product') : [];

    const target =
      scope === 'CATEGORIES'
        ? data.categoryIds
        : scope === 'BRANDS'
          ? data.brandIds
          : scope === 'PRODUCTS'
            ? data.productIds
            : null;
    if (target && target.length === 0) {
      throw new BadRequestException('حداقل یک مورد برای محدوده‌ی رویداد انتخاب کنید');
    }
    return data;
  }

  async create(dto: CreateCampaignDto) {
    const data = await this.normalize(dto);
    const row = await this.prisma.scoped.campaign.create({
      data: data as Prisma.CampaignUncheckedCreateInput,
    });
    this.pricing.invalidate(this.tenantId());
    return row;
  }

  async findAll() {
    const tenantId = this.tenantId();
    const rows = await this.prisma.scoped.campaign.findMany({
      orderBy: [{ startsAt: 'desc' }],
    });
    // تعداد کالاهای تحت پوشش هر رویداد (برای نمایش در پنل)
    const categories = rows.some((r) => r.scope === 'CATEGORIES')
      ? await this.prisma.category.findMany({
          where: { tenantId },
          select: { id: true, parentId: true },
        })
      : [];
    const base = { tenantId, status: 'ACTIVE' as const, deletedAt: null };
    const counts = await Promise.all(
      rows.map((r) => {
        const where: Prisma.ProductWhereInput =
          r.scope === 'ALL'
            ? base
            : r.scope === 'CATEGORIES'
              ? {
                  ...base,
                  categoryId: {
                    in: Array.from(expandCategories(r.categoryIds, categories)),
                  },
                }
              : r.scope === 'BRANDS'
                ? { ...base, brandId: { in: r.brandIds } }
                : { ...base, id: { in: r.productIds } };
        return this.prisma.product.count({ where });
      }),
    );
    const now = new Date();
    return rows.map((r, i) => ({
      ...r,
      affectedProducts: counts[i],
      state: !r.isActive
        ? 'PAUSED'
        : now < r.startsAt
          ? 'SCHEDULED'
          : now >= r.endsAt
            ? 'ENDED'
            : 'LIVE',
    }));
  }

  async findOne(id: string) {
    const row = await this.prisma.scoped.campaign.findFirst({ where: { id } });
    if (!row) throw new NotFoundException('رویداد پیدا نشد');
    return row;
  }

  async update(id: string, dto: UpdateCampaignDto) {
    const current = await this.findOne(id);
    const data = await this.normalize(dto, {
      ...current,
      value: Number(current.value),
      maxDiscount: current.maxDiscount != null ? Number(current.maxDiscount) : null,
      startsAt: current.startsAt.toISOString(),
      endsAt: current.endsAt.toISOString(),
    });
    const row = await this.prisma.scoped.campaign.update({
      where: { id },
      data: data as Prisma.CampaignUncheckedUpdateInput,
    });
    this.pricing.invalidate(this.tenantId());
    return row;
  }

  async remove(id: string) {
    await this.findOne(id);
    await this.prisma.scoped.campaign.delete({ where: { id } });
    this.pricing.invalidate(this.tenantId());
    return { ok: true };
  }
}
