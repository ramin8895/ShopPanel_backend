import { BadRequestException, Controller, Get, NotFoundException, Query, UseGuards } from '@nestjs/common';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { TrafficReportService } from './traffic-report.service';

/** گزارش‌های آمار بازدید پنل فروشنده (فقط مالک فروشگاه) */
@UseGuards(TenantOwnershipGuard)
@Controller('analytics/traffic')
export class TrafficController {
  constructor(private readonly report: TrafficReportService) {}

  @Get('overview')
  overview(@Query('range') range?: string) {
    return this.report.overview(range);
  }

  @Get('categories')
  categories(@Query('range') range?: string) {
    return this.report.categories(range);
  }

  @Get('products')
  products(
    @Query('range') range?: string,
    @Query('search') search?: string,
    @Query('categoryId') categoryId?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.report.products({
      range,
      search,
      categoryId,
      sort,
      page: Number(page),
      pageSize: Number(pageSize),
    });
  }

  @Get('detail')
  async detail(
    @Query('type') type: string,
    @Query('id') id: string,
    @Query('range') range?: string,
  ) {
    if (type !== 'product' && type !== 'category') throw new BadRequestException('type');
    if (!id) throw new BadRequestException('id');
    const d = await this.report.detail(type, id, range);
    if (!d) throw new NotFoundException();
    return d;
  }
}
