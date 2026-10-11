import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { BlogService } from './blog.service';
import { BlogCategoryDto, BlogPostDto, UpdateBlogPostDto } from './dto/blog.dto';

import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
/** وبلاگ فروشگاه — پنل */
@UseGuards(TenantOwnershipGuard)
@Controller('blog')
export class BlogController {
  constructor(private readonly blog: BlogService) {}

  @Get('posts')
  list(@Query('status') status?: string, @Query('search') search?: string) {
    return this.blog.listPosts({ status, search });
  }

  @Get('posts/:id')
  get(@Param('id') id: string) {
    return this.blog.getPost(id);
  }

  @RequiresFeature('BLOG')

  @Post('posts')
  create(@Body() dto: BlogPostDto) {
    return this.blog.createPost(dto);
  }

  @RequiresFeature('BLOG')

  @Patch('posts/:id')
  update(@Param('id') id: string, @Body() dto: UpdateBlogPostDto) {
    return this.blog.updatePost(id, dto);
  }

  @Delete('posts/:id')
  remove(@Param('id') id: string) {
    return this.blog.deletePost(id);
  }

  @Get('categories')
  categories() {
    return this.blog.listCategories();
  }

  @RequiresFeature('BLOG')

  @Post('categories')
  createCategory(@Body() dto: BlogCategoryDto) {
    return this.blog.saveCategory(dto);
  }

  @RequiresFeature('BLOG')

  @Patch('categories/:id')
  updateCategory(@Param('id') id: string, @Body() dto: BlogCategoryDto) {
    return this.blog.saveCategory(dto, id);
  }

  @Delete('categories/:id')
  deleteCategory(@Param('id') id: string) {
    return this.blog.deleteCategory(id);
  }
}
