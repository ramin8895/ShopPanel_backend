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
import { HomeSectionsService } from './home-sections.service';
import {
  CreateHomeSectionDto,
  UpdateHomeSectionDto,
  CreateSectionItemDto,
  ReorderDto,
} from './dto/home-section.dto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

@UseGuards(TenantOwnershipGuard)
@Controller('home-sections')
export class HomeSectionsController {
  constructor(private readonly sections: HomeSectionsService) {}

  @Get()
  list(@Query('categoryId') categoryId?: string) {
    return this.sections.list(categoryId || null);
  }

  @Post()
  create(@Body() dto: CreateHomeSectionDto) {
    return this.sections.create(dto);
  }

  @Post('reorder')
  reorder(@Body() dto: ReorderDto) {
    return this.sections.reorder(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateHomeSectionDto) {
    return this.sections.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.sections.remove(id);
  }

  @Post(':id/items')
  addItem(@Param('id') id: string, @Body() dto: CreateSectionItemDto) {
    return this.sections.addItem(id, dto);
  }

  @Delete(':id/items/:itemId')
  removeItem(@Param('id') id: string, @Param('itemId') itemId: string) {
    return this.sections.removeItem(id, itemId);
  }
}
