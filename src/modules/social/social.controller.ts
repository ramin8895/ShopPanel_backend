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
import { SocialService } from './social.service';
import {
  CreateSocialPostDto,
  UpdateSocialPostDto,
  CreateSnippetDto,
} from './dto/social.dto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

@UseGuards(TenantOwnershipGuard)
@Controller('social')
export class SocialController {
  constructor(private readonly social: SocialService) {}

  // ---------- پست‌ها ----------
  @Get('posts')
  listPosts(
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.social.listPosts({ status, from, to });
  }

  @Post('posts')
  createPost(@Body() dto: CreateSocialPostDto) {
    return this.social.createPost(dto);
  }

  @Patch('posts/:id')
  updatePost(@Param('id') id: string, @Body() dto: UpdateSocialPostDto) {
    return this.social.updatePost(id, dto);
  }

  @Delete('posts/:id')
  deletePost(@Param('id') id: string) {
    return this.social.deletePost(id);
  }

  @Post('posts/:id/mark-published')
  markPublished(@Param('id') id: string) {
    return this.social.markPublished(id);
  }

  // ---------- کتابخانه‌ی کپشن/هشتگ ----------
  @Get('snippets')
  listSnippets(@Query('kind') kind?: string) {
    return this.social.listSnippets(kind);
  }

  @Post('snippets')
  createSnippet(@Body() dto: CreateSnippetDto) {
    return this.social.createSnippet(dto);
  }

  @Delete('snippets/:id')
  deleteSnippet(@Param('id') id: string) {
    return this.social.deleteSnippet(id);
  }
}
