import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../../common/decorators/auth.decorators';
import { AdminCustomersService } from './admin-customers.service';

/** مشتریان پلتفرم (فروشگاه‌های مشترک) با سگمنت و امتیاز سلامت — فقط سوپرادمین */
@Roles('SUPER_ADMIN')
@Controller('admin/customers')
export class AdminCustomersController {
  constructor(private readonly svc: AdminCustomersService) {}

  @Get()
  list(
    @Query('segment') segment?: string,
    @Query('search') search?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.list({
      segment,
      search,
      sort,
      page: page ? Number(page) || 1 : undefined,
      limit: limit ? Number(limit) || 30 : undefined,
    });
  }

  @Get('export')
  async export(
    @Res() res: Response,
    @Query('segment') segment?: string,
    @Query('search') search?: string,
    @Query('sort') sort?: string,
  ) {
    const csv = await this.svc.csv({ segment, search, sort });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="customers-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  }
}
