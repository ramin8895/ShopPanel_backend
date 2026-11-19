import { Controller, Get, UseGuards } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

@UseGuards(TenantOwnershipGuard)
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('summary')
  summary() {
    return this.analyticsService.dashboardSummary();
  }

  @Get('overview')
  overview() {
    return this.analyticsService.dashboardOverview();
  }

  @Get('visits')
  visits() {
    return this.analyticsService.visitsByDay();
  }

  @Get('reports')
  reports() {
    return this.analyticsService.fullReport();
  }
}
