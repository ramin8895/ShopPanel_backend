import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { StorefrontService } from './storefront.service';
import { CreateStorefrontOrderDto } from './dto/create-order.dto';
import { Public } from '../../common/decorators/auth.decorators';

/**
 * همه‌ی endpointها عمومی هستند (مشتری توکن ندارد).
 * فروشگاه از روی هدر `x-store-host` تشخیص داده می‌شود که storefront می‌فرستد.
 * (نمی‌توان از Host واقعی استفاده کرد چون در توسعه localhost است.)
 */
@Public()
@Controller('storefront')
export class StorefrontController {
  constructor(private readonly storefront: StorefrontService) {}

  private async tenantFromHost(host?: string): Promise<string> {
    if (!host) throw new BadRequestException('store host missing');
    return this.storefront.resolveTenant(host);
  }

  @Get('info')
  async info(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getStoreInfo(tenantId);
  }

  @Get('categories')
  async categories(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getCategories(tenantId);
  }

  @Get('products')
  async products(
    @Headers('x-store-host') host: string,
    @Query('category') categorySlug?: string,
    @Query('search') search?: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.listProducts(tenantId, { categorySlug, search });
  }

  @Get('products/:slug')
  async product(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getProduct(tenantId, slug);
  }

  @Post('orders')
  async createOrder(
    @Headers('x-store-host') host: string,
    @Body() dto: CreateStorefrontOrderDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.createOrder(tenantId, dto);
  }
}
