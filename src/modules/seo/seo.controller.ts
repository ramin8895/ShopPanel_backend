import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { SeoService } from './seo.service';
import {
  ImportRedirectsDto,
  PathDto,
  RedirectDto,
  SeoSettingsDto,
  TrackingSettingsDto,
} from './dto/seo.dto';

/** مرکز سئو — پنل فروشنده */
@UseGuards(TenantOwnershipGuard)
@Controller('seo')
export class SeoController {
  constructor(
    private readonly seo: SeoService,
    private readonly cls: ClsService,
  ) {}

  @Get('settings')
  getSettings() {
    return this.seo.getSettings(this.cls.get<string>('tenantId'));
  }

  @Patch('settings')
  saveSettings(@Body() dto: SeoSettingsDto) {
    return this.seo.saveSettings(dto);
  }

  @Get('tracking')
  getTracking() {
    return this.seo.getTracking(this.cls.get<string>('tenantId'));
  }

  @Patch('tracking')
  saveTracking(@Body() dto: TrackingSettingsDto) {
    return this.seo.saveTracking(dto);
  }

  @Get('audit')
  audit() {
    return this.seo.audit();
  }

  @Get('vitals')
  vitals() {
    return this.seo.vitalsReport();
  }

  // ریدایرکت‌ها
  @Get('redirects')
  redirects() {
    return this.seo.listRedirects();
  }

  @Post('redirects')
  createRedirect(@Body() dto: RedirectDto) {
    return this.seo.createRedirect(dto);
  }

  @Post('redirects/import')
  @HttpCode(200)
  importRedirects(@Body() dto: ImportRedirectsDto) {
    return this.seo.importRedirects(dto.rows);
  }

  @Delete('redirects/:id')
  deleteRedirect(@Param('id') id: string) {
    return this.seo.deleteRedirect(id);
  }

  // ۴۰۴
  @Get('not-found')
  notFound(@Query('all') all?: string) {
    return this.seo.list404(all === 'true');
  }

  @Post('not-found/resolve')
  @HttpCode(200)
  resolve(@Body() dto: PathDto) {
    return this.seo.resolve404(dto.path);
  }

  @Delete('not-found/resolved')
  clearResolved() {
    return this.seo.clear404();
  }
}
