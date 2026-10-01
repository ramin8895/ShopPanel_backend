import { Global, Module } from '@nestjs/common';
import { BlogService } from '../blog/blog.service';
import { BlogController } from '../blog/blog.controller';
import { SeoController } from './seo.controller';
import { SeoService } from './seo.service';
import { SeoStorefrontController } from './seo-storefront.controller';

/**
 * سئو + وبلاگ. سراسری است چون محصولات/دسته‌ها/صفحات با تغییر اسلاگ
 * ریدایرکت خودکار می‌سازند و استورفرانت تنظیمات سئو را در /info می‌خواند.
 */
@Global()
@Module({
  controllers: [SeoController, SeoStorefrontController, BlogController],
  providers: [SeoService, BlogService],
  exports: [SeoService, BlogService],
})
export class SeoModule {}
