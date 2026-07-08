import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';
import {
  CreateSocialPostDto,
  UpdateSocialPostDto,
  CreateSnippetDto,
} from './dto/social.dto';

@Injectable()
export class SocialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  // ---------- پست‌ها ----------
  listPosts(params: { status?: string; from?: string; to?: string }) {
    const scheduledAt: { gte?: Date; lte?: Date } = {};
    if (params.from) scheduledAt.gte = new Date(params.from);
    if (params.to) scheduledAt.lte = new Date(params.to);

    return this.prisma.socialPost.findMany({
      where: {
        tenantId: this.tenantId(),
        ...(params.status ? { status: params.status as any } : {}),
        ...(Object.keys(scheduledAt).length ? { scheduledAt } : {}),
      },
      orderBy: [{ scheduledAt: 'asc' }, { createdAt: 'desc' }],
    });
  }

  createPost(dto: CreateSocialPostDto) {
    return this.prisma.socialPost.create({
      data: {
        tenantId: this.tenantId(),
        kind: dto.kind ?? 'POST',
        caption: dto.caption ?? '',
        hashtags: dto.hashtags ?? '',
        images: dto.images ?? [],
        productId: dto.productId ?? null,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        status: dto.status ?? 'DRAFT',
      },
    });
  }

  async updatePost(id: string, dto: UpdateSocialPostDto) {
    await this.ensureOwned(id);
    return this.prisma.socialPost.update({
      where: { id },
      data: {
        ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
        ...(dto.caption !== undefined ? { caption: dto.caption } : {}),
        ...(dto.hashtags !== undefined ? { hashtags: dto.hashtags } : {}),
        ...(dto.images !== undefined ? { images: dto.images } : {}),
        ...(dto.productId !== undefined ? { productId: dto.productId } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.scheduledAt !== undefined
          ? { scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null }
          : {}),
        // با هر ویرایش، یادآوری از نو (اگر زمان‌بندی تغییر کرد)
        ...(dto.scheduledAt !== undefined ? { reminderSentAt: null } : {}),
      },
    });
  }

  async deletePost(id: string) {
    await this.ensureOwned(id);
    return this.prisma.socialPost.delete({ where: { id } });
  }

  async markPublished(id: string) {
    await this.ensureOwned(id);
    return this.prisma.socialPost.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
  }

  private async ensureOwned(id: string) {
    const post = await this.prisma.socialPost.findUnique({ where: { id } });
    if (!post || post.tenantId !== this.tenantId()) {
      throw new NotFoundException('پست پیدا نشد');
    }
    return post;
  }

  // ---------- کتابخانه‌ی کپشن/هشتگ ----------
  listSnippets(kind?: string) {
    return this.prisma.socialSnippet.findMany({
      where: {
        tenantId: this.tenantId(),
        ...(kind ? { kind: kind as any } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  createSnippet(dto: CreateSnippetDto) {
    return this.prisma.socialSnippet.create({
      data: {
        tenantId: this.tenantId(),
        kind: dto.kind,
        title: dto.title,
        body: dto.body,
      },
    });
  }

  async deleteSnippet(id: string) {
    const snippet = await this.prisma.socialSnippet.findUnique({
      where: { id },
    });
    if (!snippet || snippet.tenantId !== this.tenantId()) {
      throw new NotFoundException('مورد پیدا نشد');
    }
    return this.prisma.socialSnippet.delete({ where: { id } });
  }
}
