import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { SlidesService } from './slides.service';
import { CreateSlideDto, ReorderSlidesDto, UpdateSlideDto } from './dto/slide.dto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

@UseGuards(TenantOwnershipGuard)
@Controller('slides')
export class SlidesController {
  constructor(private readonly slidesService: SlidesService) {}

  @Post()
  create(@Body() dto: CreateSlideDto) {
    return this.slidesService.create(dto);
  }

  @Get()
  findAll() {
    return this.slidesService.findAll();
  }

  // ⚠️ مسیرهای ثابت باید قبل از ':id' بیایند وگرنه «settings» به‌جای id گرفته می‌شود
  @Get('settings')
  getSettings() {
    return this.slidesService.getSettings();
  }

  @Put('settings')
  updateSettings(@Body() body: Record<string, unknown>) {
    return this.slidesService.updateSettings(body);
  }

  @Post('reorder')
  reorder(@Body() dto: ReorderSlidesDto) {
    return this.slidesService.reorder(dto);
  }

  @Post(':id/duplicate')
  duplicate(@Param('id') id: string) {
    return this.slidesService.duplicate(id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.slidesService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateSlideDto) {
    return this.slidesService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.slidesService.remove(id);
  }
}
