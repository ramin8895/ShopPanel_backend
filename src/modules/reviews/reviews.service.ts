import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(status?: string) {
    return this.prisma.scoped.review.findMany({
      where: status ? { status: status as any } : {},
      orderBy: { createdAt: 'desc' },
      include: {
        product: { select: { title: true, slug: true } },
        customer: { select: { fullName: true, phone: true } },
      },
    });
  }

  async setStatus(id: string, status: string) {
    const review = await this.prisma.scoped.review.findFirst({ where: { id } });
    if (!review) throw new NotFoundException('نظر پیدا نشد');
    return this.prisma.scoped.review.update({
      where: { id },
      data: { status: status as any },
    });
  }

  async remove(id: string) {
    const review = await this.prisma.scoped.review.findFirst({ where: { id } });
    if (!review) throw new NotFoundException('نظر پیدا نشد');
    return this.prisma.scoped.review.delete({ where: { id } });
  }
}
