import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { IsDateString, IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Roles } from '../../common/decorators/auth.decorators';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminFinanceService, EXPENSE_CATEGORIES, EXPENSE_RECURRENCES } from './admin-finance.service';

class CreateExpenseDto {
  @IsString() @MaxLength(120) title!: string;
  @IsNumber() @Min(1) @Max(999_999_999_999) amount!: number;
  @IsIn(EXPENSE_CATEGORIES as unknown as string[]) category!: string;
  @IsDateString() date!: string;
  @IsOptional() @IsIn(EXPENSE_RECURRENCES as unknown as string[]) recurrence?: string;
  @IsOptional() @IsDateString() endsAt?: string | null;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

class UpdateExpenseDto {
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsOptional() @IsNumber() @Min(1) @Max(999_999_999_999) amount?: number;
  @IsOptional() @IsIn(EXPENSE_CATEGORIES as unknown as string[]) category?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsIn(EXPENSE_RECURRENCES as unknown as string[]) recurrence?: string;
  @IsOptional() @IsDateString() endsAt?: string | null;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

/** سود و زیان پلتفرم: درآمد اشتراک منهای مخارج ثبت‌شده (فقط سوپرادمین) */
@Roles('SUPER_ADMIN')
@Controller('admin/finance')
export class AdminFinanceController {
  constructor(
    private readonly svc: AdminFinanceService,
    private readonly analytics: AdminAnalyticsService,
  ) {}

  @Get('summary')
  summary(@Query('range') range?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.summary(this.analytics.resolveRange(range, from, to));
  }

  @Get('expenses')
  list(
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.list(
      { category, search, page: page ? Number(page) || 1 : undefined, limit: limit ? Number(limit) || 30 : undefined },
      this.analytics.resolveRange(range, from, to),
    );
  }

  @Get('expenses/export')
  async export(
    @Res() res: Response,
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('category') category?: string,
    @Query('search') search?: string,
  ) {
    const csv = await this.svc.csv({ category, search }, this.analytics.resolveRange(range, from, to));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="expenses-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  }

  @Post('expenses')
  create(@Body() dto: CreateExpenseDto, @CurrentUser() user: AuthUser) {
    return this.svc.create(dto, user);
  }

  @Patch('expenses/:id')
  update(@Param('id') id: string, @Body() dto: UpdateExpenseDto, @CurrentUser() user: AuthUser) {
    return this.svc.update(id, dto, user);
  }

  @Delete('expenses/:id')
  remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.svc.remove(id, user);
  }
}
