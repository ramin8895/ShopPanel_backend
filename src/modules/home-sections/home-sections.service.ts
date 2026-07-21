import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';
import {
  CreateHomeSectionDto,
  UpdateHomeSectionDto,
  CreateSectionItemDto,
  ReorderDto,
} from './dto/home-section.dto';

@Injectable()
export class HomeSectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  /**
   * فهرست بخش‌ها. categoryId=null → صفحه‌ی اصلی؛ مقداردار → صفحه‌ی همان دسته.
   */
  list(categoryId?: string | null) {
    return this.prisma.homeSection.findMany({
      where: { tenantId: this.tenantId(), categoryId: categoryId ?? null },
      orderBy: { sortOrder: 'asc' },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
  }

  async create(dto: CreateHomeSectionDto) {
    const categoryId = dto.categoryId ?? null;
    // بخش جدید انتهای لیستِ همان صفحه (اصلی یا دسته) قرار می‌گیرد
    const last = await this.prisma.homeSection.findFirst({
      where: { tenantId: this.tenantId(), categoryId },
      orderBy: { sortOrder: 'desc' },
      select: { sortOrder: true },
    });
    return this.prisma.homeSection.create({
      data: {
        tenantId: this.tenantId(),
        categoryId,
        type: dto.type,
        title: dto.title ?? null,
        isActive: dto.isActive ?? true,
        sortOrder: dto.sortOrder ?? (last?.sortOrder ?? 0) + 1,
        config: (dto.config as any) ?? undefined,
      },
      include: { items: true },
    });
  }

  async update(id: string, dto: UpdateHomeSectionDto) {
    await this.ensureOwned(id);
    return this.prisma.homeSection.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.config !== undefined ? { config: dto.config as any } : {}),
      },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
  }

  async remove(id: string) {
    await this.ensureOwned(id);
    return this.prisma.homeSection.delete({ where: { id } });
  }

  /** جابه‌جایی ترتیب بخش‌ها: آرایه‌ی idها به ترتیب دلخواه */
  async reorder(dto: ReorderDto) {
    const tenantId = this.tenantId();
    const owned = await this.prisma.homeSection.findMany({
      where: { tenantId, id: { in: dto.ids } },
      select: { id: true },
    });
    const ownedIds = new Set(owned.map((s) => s.id));
    await this.prisma.$transaction(
      dto.ids
        .filter((id) => ownedIds.has(id))
        .map((id, i) =>
          this.prisma.homeSection.update({
            where: { id },
            data: { sortOrder: i },
          }),
        ),
    );
    return this.list();
  }

  // ---------- آیتم‌ها ----------
  async addItem(sectionId: string, dto: CreateSectionItemDto) {
    await this.ensureOwned(sectionId);
    const last = await this.prisma.homeSectionItem.findFirst({
      where: { sectionId },
      orderBy: { sortOrder: 'desc' },
      select: { sortOrder: true },
    });
    return this.prisma.homeSectionItem.create({
      data: {
        sectionId,
        imageUrl: dto.imageUrl ?? null,
        title: dto.title ?? null,
        subtitle: dto.subtitle ?? null,
        link: dto.link ?? null,
        sortOrder: dto.sortOrder ?? (last?.sortOrder ?? 0) + 1,
      },
    });
  }

  async removeItem(sectionId: string, itemId: string) {
    await this.ensureOwned(sectionId);
    const item = await this.prisma.homeSectionItem.findUnique({
      where: { id: itemId },
    });
    if (!item || item.sectionId !== sectionId) {
      throw new NotFoundException('آیتم پیدا نشد');
    }
    return this.prisma.homeSectionItem.delete({ where: { id: itemId } });
  }

  private async ensureOwned(id: string) {
    const section = await this.prisma.homeSection.findUnique({
      where: { id },
    });
    if (!section || section.tenantId !== this.tenantId()) {
      throw new NotFoundException('بخش پیدا نشد');
    }
    return section;
  }
}
