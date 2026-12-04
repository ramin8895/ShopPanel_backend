import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SeoService } from '../seo/seo.service';
import { CreateCategoryDto, UpdateCategoryDto } from './dto/category.dto';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seo: SeoService,
  ) {}

  private async assertParentBelongsToTenant(parentId?: string | null) {
    if (!parentId) return;
    const parent = await this.prisma.scoped.category.findFirst({
      where: { id: parentId },
      select: { id: true },
    });
    if (!parent) throw new NotFoundException('دسته‌بندی والد معتبر نیست');
  }

  async create(dto: CreateCategoryDto) {
    await this.assertParentBelongsToTenant(dto.parentId);
    const cat = await this.prisma.scoped.category.create({ data: dto as any });
    await this.seo.onPathLive(cat.tenantId, `/category/${cat.slug}`);
    return cat;
  }

  /** لیست تخت همه دسته‌ها */
  findAll() {
    return this.prisma.scoped.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  /** ساختار درختی دسته‌ها (parent → children) */
  async tree() {
    const all = await this.prisma.scoped.category.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const byId = new Map(
      all.map((c) => [c.id, { ...c, children: [] as any[] }]),
    );
    const roots: any[] = [];
    for (const cat of byId.values()) {
      if (cat.parentId && byId.has(cat.parentId)) {
        byId.get(cat.parentId)!.children.push(cat);
      } else {
        roots.push(cat);
      }
    }
    return roots;
  }

  async findOne(id: string) {
    const category = await this.prisma.scoped.category.findFirst({
      where: { id },
    });
    if (!category) throw new NotFoundException('دسته‌بندی پیدا نشد');
    return category;
  }

  async update(id: string, dto: UpdateCategoryDto) {
    const current = await this.findOne(id);
    if (dto.parentId !== undefined) {
      if (dto.parentId === id) throw new NotFoundException('دسته‌بندی نمی‌تواند والد خودش باشد');
      await this.assertParentBelongsToTenant(dto.parentId);
    }
    const cat = await this.prisma.scoped.category.update({
      where: { id },
      data: dto as any,
    });
    // اسلاگ عوض شد → ریدایرکت ۳۰۱ از آدرس قبلی (لینک‌ها و رتبه‌ی گوگل حفظ می‌شود)
    if (dto.slug && dto.slug !== current.slug) {
      await this.seo.onSlugChange(current.tenantId, '/category', current.slug, cat.slug);
    }
    return cat;
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.category.delete({ where: { id } });
  }
}
