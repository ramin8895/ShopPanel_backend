import { Module } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';
import { TrafficController } from './traffic.controller';
import { TrafficStorefrontController } from './traffic-storefront.controller';
import { TrafficReportService } from './traffic-report.service';
import { TrafficTrackService } from './traffic-track.service';
import { PageStatsService } from './page-stats.service';

@Module({
  controllers: [AnalyticsController, TrafficController, TrafficStorefrontController],
  providers: [AnalyticsService, TrafficReportService, TrafficTrackService, PageStatsService],
  exports: [AnalyticsService, PageStatsService],
})
export class AnalyticsModule {}
