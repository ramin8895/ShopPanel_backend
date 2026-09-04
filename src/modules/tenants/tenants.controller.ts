import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { TenantsService } from './tenants.service';
import { CreateTenantDto, UpdateTenantDto } from './dto/tenant.dto';
import { ConfigService } from '@nestjs/config';
import { Public } from '../../common/decorators/auth.decorators';
import {
  CurrentUser,
  AuthUser,
} from '../../common/decorators/current-user.decorator';

@Controller('tenants')
export class TenantsController {
  constructor(
    private readonly tenantsService: TenantsService,
    private readonly config: ConfigService,
  ) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTenantDto) {
    return this.tenantsService.create(user.userId, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser) {
    // در حالت جانشینی فقط همان فروشگاهِ هدف برگردانده می‌شود
    return this.tenantsService.findByOwner(
      user.userId,
      user.impersonatedTenantId,
    );
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tenantsService.findOneForOwner(user.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateTenantDto,
  ) {
    return this.tenantsService.update(user.userId, id, dto);
  }

  /** برای استفاده‌ی فرانت storefront / middleware جهت تشخیص فروشگاه از روی host */
  @Public()
  @Get('resolve/by-host')
  resolveByHost(@Query('host') host: string) {
    const platformDomain =
      this.config.get<string>('PLATFORM_DOMAIN') ?? 'platform.com';
    return this.tenantsService.resolveByHost(host, platformDomain);
  }
}
