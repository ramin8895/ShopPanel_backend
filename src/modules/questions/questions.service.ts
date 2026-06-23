import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class QuestionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** فهرست پرسش‌ها (به‌صورت scoped روی فروشگاه فعلی) */
  findAll(filter?: 'answered' | 'unanswered') {
    return this.prisma.scoped.productQuestion.findMany({
      where:
        filter === 'answered'
          ? { answer: { not: null } }
          : filter === 'unanswered'
            ? { answer: null }
            : {},
      orderBy: { createdAt: 'desc' },
      include: { product: { select: { title: true, slug: true } } },
    });
  }

  async answer(id: string, dto: { answer?: string; isPublished?: boolean }) {
    const q = await this.prisma.scoped.productQuestion.findFirst({
      where: { id },
    });
    if (!q) throw new NotFoundException('پرسش پیدا نشد');

    const data: any = {};
    if (dto.answer !== undefined) {
      data.answer = dto.answer.trim() || null;
      data.answeredAt = dto.answer.trim() ? new Date() : null;
    }
    if (dto.isPublished !== undefined) data.isPublished = dto.isPublished;

    return this.prisma.scoped.productQuestion.update({ where: { id }, data });
  }

  async remove(id: string) {
    const q = await this.prisma.scoped.productQuestion.findFirst({
      where: { id },
    });
    if (!q) throw new NotFoundException('پرسش پیدا نشد');
    await this.prisma.scoped.productQuestion.delete({ where: { id } });
    return { ok: true };
  }
}
