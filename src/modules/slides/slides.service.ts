import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateSlideDto, UpdateSlideDto } from './dto/slide.dto';

@Injectable()
export class SlidesService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateSlideDto) {
    return this.prisma.scoped.slide.create({ data: dto as any });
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
    await this.findOne(id);
    return this.prisma.scoped.slide.update({ where: { id }, data: dto as any });
  }

  async remove(id: string) {
    await this.findOne(id);
    return this.prisma.scoped.slide.delete({ where: { id } });
  }
}
