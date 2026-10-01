import { Injectable, NotFoundException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import { SeoService } from '../seo/seo.service';
import { CreatePageDto, UpdatePageDto } from './dto/page.dto';

@Injectable()
export class PagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seo: SeoService,
    private readonly cls: ClsService,
  ) {}

  async create(dto: CreatePageDto) {
    const page = await this.prisma.scoped.page.create({
      data: {
        title: dto.title,
        slug: dto.slug,
        body: dto.body ?? '',
        isPublished: dto.isPublished ?? true,
        sortOrder: dto.sortOrder ?? 0,
        metaTitle: dto.metaTitle,
        metaDescription: dto.metaDescription,
        focusKeyword: dto.focusKeyword,
        noindex: dto.noindex ?? false,
      } as any,
    });
    await this.seo.onPathLive(this.cls.get('tenantId'), `/page/${page.slug}`);
    return page;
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
    const current = await this.findOne(id);
    const page = await this.prisma.scoped.page.update({ where: { id }, data: dto as any });
    if (dto.slug && dto.slug !== current.slug) {
      await this.seo.onSlugChange(current.tenantId, '/page', current.slug, page.slug);
    }
    return page;
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.page.delete({ where: { id } });
  }
}
