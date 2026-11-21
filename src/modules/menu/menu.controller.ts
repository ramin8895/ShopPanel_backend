import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { MenuService } from './menu.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

@UseGuards(TenantOwnershipGuard)
@Controller('menu')
export class MenuController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  get() {
    return this.menu.get();
  }

  @Put()
  update(@Body() body: Record<string, unknown>) {
    return this.menu.update(body);
  }
}
