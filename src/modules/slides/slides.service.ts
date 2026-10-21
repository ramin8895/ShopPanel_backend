import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateSlideDto, ReorderSlidesDto, UpdateSlideDto } from './dto/slide.dto';
import {
  normalizeSliderSettings,
  safeImage,
  SliderSettings,
} from '../../common/utils/slider-settings';

const MAX_SLIDES = 20;

@Injectable()
export class SlidesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  /** رشته‌ی تاریخ ISO → Date (null/undefined دست‌نخورده) + کنترل بازه */
  private toData(dto: CreateSlideDto | UpdateSlideDto) {
    const { startsAt, endsAt, mobileImageUrl, imageUrl, ...rest } = dto as any;
    const data: Record<string, unknown> = { ...rest };
    if (imageUrl !== undefined) {
      const img = safeImage(imageUrl);
      if (!img) throw new BadRequestException('آدرس تصویر نامعتبر است');
      data.imageUrl = img;
    }
    if (mobileImageUrl !== undefined) {
      if (mobileImageUrl === null || mobileImageUrl === '') data.mobileImageUrl = null;
      else {
        const m = safeImage(mobileImageUrl);
        if (!m) throw new BadRequestException('آدرس تصویر موبایل نامعتبر است');
        data.mobileImageUrl = m;
      }
    }
    if (startsAt !== undefined) data.startsAt = startsAt ? new Date(startsAt) : null;
    if (endsAt !== undefined) data.endsAt = endsAt ? new Date(endsAt) : null;
    return data;
  }

  private assertSchedule(start?: unknown, end?: unknown) {
    if (start instanceof Date && end instanceof Date && end <= start) {
      throw new BadRequestException('زمان پایان باید بعد از زمان شروع باشد');
    }
  }

  async create(dto: CreateSlideDto) {
    const data = this.toData(dto);
    this.assertSchedule(data.startsAt, data.endsAt);

    const count = await this.prisma.scoped.slide.count();
    if (count >= MAX_SLIDES) {
      throw new BadRequestException(`حداکثر ${MAX_SLIDES} اسلاید مجاز است`);
    }
    if (data.sortOrder === undefined) {
      const last = await this.prisma.scoped.slide.findFirst({
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });
      data.sortOrder = (last?.sortOrder ?? -1) + 1;
    }
    return this.prisma.scoped.slide.create({ data: data as any });
  }

  findAll() {
    return this.prisma.scoped.slide.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async findOne(id: string) {
    const slide = await this.prisma.scoped.slide.findFirst({ where: { id } });
    if (!slide) throw new NotFoundException('اسلاید پیدا نشد');
    return slide;
  }

  async update(id: string, dto: UpdateSlideDto) {
    const current = await this.findOne(id);
    const data = this.toData(dto);
    this.assertSchedule(
      data.startsAt !== undefined ? data.startsAt : current.startsAt,
      data.endsAt !== undefined ? data.endsAt : current.endsAt,
    );
    return this.prisma.scoped.slide.update({ where: { id }, data: data as any });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.slide.delete({ where: { id } });
  }

  /** ترتیب جدید: آرایه‌ی idها؛ فقط اسلایدهای همین فروشگاه اعمال می‌شوند */
  async reorder(dto: ReorderSlidesDto) {
    const owned = await this.prisma.scoped.slide.findMany({
      where: { id: { in: dto.ids } },
      select: { id: true },
    });
    const ownedIds = new Set(owned.map((s) => s.id));
    await this.prisma.$transaction(
      dto.ids
        .filter((id) => ownedIds.has(id))
        .map((id, i) =>
          this.prisma.slide.update({ where: { id }, data: { sortOrder: i } }),
        ),
    );
    return this.findAll();
  }

  /** کپی اسلاید (غیرفعال، بلافاصله بعد از اصلی) تا ساخت نسخه‌ی مشابه سریع باشد */
  async duplicate(id: string) {
    const s = await this.findOne(id);
    const count = await this.prisma.scoped.slide.count();
    if (count >= MAX_SLIDES) {
      throw new BadRequestException(`حداکثر ${MAX_SLIDES} اسلاید مجاز است`);
    }
    // بقیه‌ی اسلایدها یک پله پایین می‌روند تا کپی دقیقاً بعد از اصلی بنشیند
    await this.prisma.scoped.slide.updateMany({
      where: { sortOrder: { gt: s.sortOrder } },
      data: { sortOrder: { increment: 1 } },
    });
    const { id: _id, tenantId: _t, createdAt: _c, updatedAt: _u, ...copy } = s as any;
    return this.prisma.scoped.slide.create({
      data: { ...copy, isActive: false, sortOrder: s.sortOrder + 1 } as any,
    });
  }

  // ───── تنظیمات کلی اسلایدر ─────

  async getSettings(): Promise<SliderSettings> {
    const t = await this.prisma.tenant.findUnique({
      where: { id: this.tenantId() },
      select: { sliderSettings: true },
    });
    return normalizeSliderSettings(t?.sliderSettings);
  }

  /** ادغام با تنظیمات فعلی و پاک‌سازی؛ کلید ناشناخته ذخیره نمی‌شود */
  async updateSettings(body: Record<string, unknown>): Promise<SliderSettings> {
    const current = await this.getSettings();
    const next = normalizeSliderSettings({ ...current, ...(body ?? {}) });
    await this.prisma.tenant.update({
      where: { id: this.tenantId() },
      data: { sliderSettings: next as any },
    });
    return next;
  }
}
