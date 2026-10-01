import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ClsService } from 'nestjs-cls';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SeoService } from '../seo/seo.service';
import { PricingService } from '../campaigns/pricing.service';
import { BlogCategoryDto, BlogPostDto, UpdateBlogPostDto } from './dto/blog.dto';

/**
 * اسلاگ امن برای URL: فارسی مجاز است (گوگل اسلاگ فارسی را می‌فهمد)،
 * فاصله → خط تیره، نویسه‌های رزرو URL حذف.
 */
export function cleanSlug(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[‌\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]+/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

/** کد میان‌برِ کارت محصول داخل مقاله: [[product:slug]] */
const PRODUCT_SHORTCODE = /\[\[product:([^\]\s]{1,200})\]\]/g;

const PAGE_SIZE = 12;

@Injectable()
export class BlogService {
  private readonly logger = new Logger('Blog');

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly seo: SeoService,
    private readonly pricing: PricingService,
  ) {}

  private tid() {
    return this.cls.get<string>('tenantId');
  }

  // ───────────── پنل: پست‌ها ─────────────

  listPosts(params: { status?: string; search?: string }) {
    return this.prisma.scoped.blogPost.findMany({
      where: {
        ...(params.status && ['DRAFT', 'SCHEDULED', 'PUBLISHED'].includes(params.status)
          ? { status: params.status as any }
          : {}),
        ...(params.search ? { title: { contains: params.search, mode: 'insensitive' } } : {}),
      },
      orderBy: [{ updatedAt: 'desc' }],
      select: {
        id: true,
        title: true,
        slug: true,
        status: true,
        publishedAt: true,
        updatedAt: true,
        coverImageUrl: true,
        focusKeyword: true,
        views: true,
        category: { select: { id: true, name: true } },
      },
    });
  }

  async getPost(id: string) {
    const post = await this.prisma.scoped.blogPost.findFirst({ where: { id } });
    if (!post) throw new NotFoundException('مقاله پیدا نشد');
    return post;
  }

  private async prepare(dto: Partial<BlogPostDto>, current?: { slug: string; status: string; publishedAt: Date | null }) {
    const data: Record<string, any> = { ...dto };
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.slug !== undefined || !current) {
      const slug = cleanSlug(dto.slug || dto.title || '');
      if (!slug) throw new BadRequestException('نامک (slug) مقاله معتبر نیست');
      data.slug = slug;
    }
    if (dto.tags) {
      data.tags = Array.from(new Set(dto.tags.map((t) => t.trim()).filter(Boolean))).slice(0, 20);
    }
    if (dto.categoryId !== undefined) {
      if (dto.categoryId) {
        const cat = await this.prisma.scoped.blogCategory.findFirst({
          where: { id: dto.categoryId },
          select: { id: true },
        });
        if (!cat) throw new BadRequestException('دسته‌ی وبلاگ معتبر نیست');
      } else data.categoryId = null;
    }
    const status = dto.status ?? current?.status ?? 'DRAFT';
    if (dto.publishedAt !== undefined) {
      data.publishedAt = dto.publishedAt ? new Date(dto.publishedAt) : null;
    }
    if (status === 'SCHEDULED') {
      const at = data.publishedAt ?? current?.publishedAt;
      if (!at || new Date(at) <= new Date()) {
        throw new BadRequestException('زمان انتشار زمان‌بندی‌شده باید در آینده باشد');
      }
    }
    if (status === 'PUBLISHED' && !(data.publishedAt ?? current?.publishedAt)) {
      data.publishedAt = new Date();
    }
    return data;
  }

  private dupSlug(e: unknown) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new ConflictException('مقاله‌ای با همین نامک وجود دارد');
    }
    throw e;
  }

  async createPost(dto: BlogPostDto) {
    const data = await this.prepare(dto);
    const post = await this.prisma.scoped.blogPost
      .create({ data: data as Prisma.BlogPostUncheckedCreateInput })
      .catch((e) => this.dupSlug(e));
    await this.seo.onPathLive(this.tid(), `/blog/${post!.slug}`);
    return post;
  }

  async updatePost(id: string, dto: UpdateBlogPostDto) {
    const current = await this.getPost(id);
    const data = await this.prepare(dto, current);
    const post = await this.prisma.scoped.blogPost
      .update({ where: { id }, data })
      .catch((e) => this.dupSlug(e));
    if (post && post.slug !== current.slug) {
      await this.seo.onSlugChange(this.tid(), '/blog', current.slug, post.slug);
    }
    return post;
  }

  async deletePost(id: string) {
    const post = await this.getPost(id);
    await this.prisma.scoped.blogPost.delete({ where: { id } });
    // مقاله‌ی حذف‌شده → صفحه‌ی وبلاگ (به‌جای ۴۰۴ برای لینک‌های قبلی)
    await this.seo
      .upsertRedirect(this.tid(), `/blog/${post.slug}`, '/blog', { source: 'AUTO_DELETE' })
      .catch(() => undefined);
    return { ok: true };
  }

  /** پست‌های زمان‌بندی‌شده‌ای که وقتشان رسیده منتشر شوند */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async publishScheduled() {
    const res = await this.prisma.blogPost.updateMany({
      where: { status: 'SCHEDULED', publishedAt: { lte: new Date() } },
      data: { status: 'PUBLISHED' },
    });
    if (res.count) this.logger.log(`${res.count} مقاله‌ی زمان‌بندی‌شده منتشر شد`);
  }

  // ───────────── پنل: دسته‌ها ─────────────

  listCategories() {
    return this.prisma.scoped.blogCategory.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { posts: true } } },
    });
  }

  async saveCategory(dto: BlogCategoryDto, id?: string) {
    const slug = cleanSlug(dto.slug || dto.name);
    if (!slug) throw new BadRequestException('نامک دسته معتبر نیست');
    const data = { ...dto, name: dto.name.trim(), slug };
    try {
      if (id) {
        const cur = await this.prisma.scoped.blogCategory.findFirst({ where: { id } });
        if (!cur) throw new NotFoundException('دسته پیدا نشد');
        const row = await this.prisma.scoped.blogCategory.update({ where: { id }, data });
        if (cur.slug !== slug) await this.seo.onSlugChange(this.tid(), '/blog/category', cur.slug, slug);
        return row;
      }
      return await this.prisma.scoped.blogCategory.create({
        data: data as Prisma.BlogCategoryUncheckedCreateInput,
      });
    } catch (e) {
      return this.dupSlug(e);
    }
  }

  async deleteCategory(id: string) {
    const cur = await this.prisma.scoped.blogCategory.findFirst({ where: { id } });
    if (!cur) throw new NotFoundException('دسته پیدا نشد');
    await this.prisma.scoped.blogCategory.delete({ where: { id } });
    return { ok: true };
  }

  // ───────────── استورفرانت ─────────────

  /** شرط «منتشرشده»: PUBLISHED یا SCHEDULED که وقتش رسیده (حتی قبل از cron) */
  private live(tenantId: string): Prisma.BlogPostWhereInput {
    return {
      tenantId,
      OR: [
        { status: 'PUBLISHED' },
        { status: 'SCHEDULED', publishedAt: { lte: new Date() } },
      ],
    };
  }

  async publicList(
    tenantId: string,
    q: { category?: string; tag?: string; page?: number; search?: string },
  ) {
    const page = Math.max(1, Math.floor(Number(q.page) || 1));
    const where: Prisma.BlogPostWhereInput = {
      ...this.live(tenantId),
      ...(q.category ? { category: { slug: q.category } } : {}),
      ...(q.tag ? { tags: { has: q.tag } } : {}),
      ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const [items, total, categories] = await Promise.all([
      this.prisma.blogPost.findMany({
        where,
        orderBy: { publishedAt: 'desc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          title: true,
          slug: true,
          excerpt: true,
          coverImageUrl: true,
          authorName: true,
          publishedAt: true,
          tags: true,
          category: { select: { name: true, slug: true } },
          content: true,
        },
      }),
      this.prisma.blogPost.count({ where }),
      this.prisma.blogCategory.findMany({
        where: { tenantId },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { name: true, slug: true, description: true, metaTitle: true, metaDescription: true },
      }),
    ]);
    return {
      items: items.map(({ content, ...p }) => ({
        ...p,
        readingMinutes: BlogService.readingMinutes(content),
      })),
      total,
      page,
      pageSize: PAGE_SIZE,
      categories,
    };
  }

  static readingMinutes(md: string) {
    const words = (md ?? '').replace(/[#*_>`\[\]()!]/g, ' ').split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(words / 200));
  }

  async publicPost(tenantId: string, slug: string) {
    const post = await this.prisma.blogPost.findFirst({
      where: { ...this.live(tenantId), slug },
      include: { category: { select: { name: true, slug: true } } },
    });
    if (!post) throw new NotFoundException('مقاله پیدا نشد');

    // کارت‌های محصولِ ارجاع‌شده در متن ([[product:slug]]) با قیمت رویداد
    const slugs = Array.from(post.content.matchAll(PRODUCT_SHORTCODE))
      .map((m) => {
        try {
          return decodeURIComponent(m[1]);
        } catch {
          return m[1];
        }
      })
      .slice(0, 30);
    const raw = slugs.length
      ? await this.prisma.product.findMany({
          where: { tenantId, slug: { in: slugs }, status: 'ACTIVE', deletedAt: null },
          select: {
            id: true,
            title: true,
            slug: true,
            price: true,
            compareAtPrice: true,
            stock: true,
            categoryId: true,
            brandId: true,
            images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
          },
        })
      : [];
    const products = (await this.pricing.cards(tenantId, raw)).map(
      ({ categoryId, brandId, ...p }: any) => p,
    );

    const related = await this.prisma.blogPost.findMany({
      where: {
        ...this.live(tenantId),
        id: { not: post.id },
        ...(post.categoryId ? { categoryId: post.categoryId } : {}),
      },
      orderBy: { publishedAt: 'desc' },
      take: 3,
      select: { title: true, slug: true, coverImageUrl: true, publishedAt: true, excerpt: true },
    });

    const { tenantId: _t, ...rest } = post;
    return {
      ...rest,
      readingMinutes: BlogService.readingMinutes(post.content),
      products,
      related,
    };
  }

  /** شمارش بازدید (از کلاینت با sendBeacon؛ بدون تکرار در یک نشست) */
  async addView(tenantId: string, slug: string) {
    await this.prisma.blogPost.updateMany({
      where: { tenantId, slug },
      data: { views: { increment: 1 } },
    });
    return { ok: true };
  }

  sitemapRows(tenantId: string) {
    return Promise.all([
      this.prisma.blogPost.findMany({
        where: { ...this.live(tenantId), noindex: false },
        select: { slug: true, updatedAt: true, coverImageUrl: true },
        orderBy: { publishedAt: 'desc' },
      }),
      this.prisma.blogCategory.findMany({
        where: { tenantId, posts: { some: this.live(tenantId) } },
        select: { slug: true },
      }),
    ]);
  }
}
