import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreatePageDto, UpdatePageDto } from './dto/page.dto';

@Injectable()
export class PagesService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreatePageDto) {
    return this.prisma.scoped.page.create({
      data: {
        title: dto.title,
        slug: dto.slug,
        body: dto.body ?? '',
        isPublished: dto.isPublished ?? true,
        sortOrder: dto.sortOrder ?? 0,
      } as any,
    });
  }

  findAll() {
    return this.prisma.scoped.page.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
  }

  async findOne(id: string) {
    const page = await this.prisma.scoped.page.findFirst({ where: { id } });
    if (!page) throw new NotFoundException('صفحه پیدا نشد');
    return page;
  }

  async update(id: string, dto: UpdatePageDto) {
    await this.findOne(id);
    return this.prisma.scoped.page.update({ where: { id }, data: dto as any });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.page.delete({ where: { id } });
  }
}
