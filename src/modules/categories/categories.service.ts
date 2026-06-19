import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCategoryDto, UpdateCategoryDto } from './dto/category.dto';

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateCategoryDto) {
    return this.prisma.scoped.category.create({ data: dto as any });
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
    await this.findOne(id);
    return this.prisma.scoped.category.update({
      where: { id },
      data: dto as any,
    });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.category.delete({ where: { id } });
  }
}
