import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Res,
  BadRequestException,
} from '@nestjs/common';
import { Response } from 'express';
import { StorefrontService } from './storefront.service';
import { CustomerAuthService } from './customer-auth.service';
import { PaymentsService } from '../payments/payments.service';
import { CreateStorefrontOrderDto } from './dto/create-order.dto';
import { CreateReviewDto } from './dto/create-review.dto';
import { CreateQuestionDto } from './dto/create-question.dto';
import {
  CustomerLoginDto,
  CustomerRegisterDto,
} from './dto/customer-auth.dto';
import { Public } from '../../common/decorators/auth.decorators';

/**
 * همه‌ی endpointها عمومی هستند (مشتری توکن ندارد).
 * فروشگاه از روی هدر `x-store-host` تشخیص داده می‌شود که storefront می‌فرستد.
 * (نمی‌توان از Host واقعی استفاده کرد چون در توسعه localhost است.)
 */
@Public()
@Controller('storefront')
export class StorefrontController {
  constructor(
    private readonly storefront: StorefrontService,
    private readonly customerAuth: CustomerAuthService,
    private readonly payments: PaymentsService,
  ) {}

  private async tenantFromHost(host?: string): Promise<string> {
    if (!host) throw new BadRequestException('store host missing');
    return this.storefront.resolveTenant(host);
  }

  // ───────────── احراز هویت مشتری ─────────────
  @Post('auth/register')
  async register(
    @Headers('x-store-host') host: string,
    @Body() dto: CustomerRegisterDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.customerAuth.register(tenantId, dto);
  }

  @Post('auth/login')
  async customerLogin(
    @Headers('x-store-host') host: string,
    @Body() dto: CustomerLoginDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.customerAuth.login(tenantId, dto);
  }

  @Get('auth/me')
  async customerMe(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.customerAuth.me(tenantId, auth);
  }

  @Get('my-orders')
  async myOrders(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.customerAuth.getMyOrders(tenantId, auth);
  }

  @Get('loyalty')
  async loyalty(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.storefront.getLoyalty(tenantId, customerId);
  }

  @Get('info')
  async info(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getStoreInfo(tenantId);
  }

  @Get('home')
  async home(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getHome(tenantId);
  }

  @Get('categories')
  async categories(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getCategories(tenantId);
  }

  @Get('brands')
  async brands(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getBrands(tenantId);
  }

  @Get('products')
  async products(
    @Headers('x-store-host') host: string,
    @Query('category') categorySlug?: string,
    @Query('search') search?: string,
    @Query('brand') brandSlug?: string,
    @Query('minPrice') minPrice?: string,
    @Query('maxPrice') maxPrice?: string,
    @Query('inStock') inStock?: string,
    @Query('sort') sort?: 'newest' | 'price_asc' | 'price_desc',
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.listProducts(tenantId, {
      categorySlug,
      search,
      brandSlug,
      minPrice: minPrice ? Number(minPrice) : undefined,
      maxPrice: maxPrice ? Number(maxPrice) : undefined,
      inStock: inStock === 'true',
      sort,
    });
  }

  @Get('products/:slug')
  async product(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getProduct(tenantId, slug);
  }

  // ───────────── نظرات محصول ─────────────

  /** نظرات تأییدشده‌ی یک محصول (عمومی) */
  @Get('products/:slug/reviews')
  async productReviews(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getProductReviews(tenantId, slug);
  }

  /** ثبت نظر (فقط مشتری وارد‌شده) */
  @Post('products/:slug/reviews')
  async createReview(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('slug') slug: string,
    @Body() dto: CreateReviewDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.storefront.createReview(tenantId, customerId, slug, dto);
  }

  // ───────────── پرسش‌وپاسخ محصول ─────────────

  @Get('products/:slug/questions')
  async productQuestions(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getProductQuestions(tenantId, slug);
  }

  @Post('products/:slug/questions')
  async createQuestion(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('slug') slug: string,
    @Body() dto: CreateQuestionDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.storefront.createQuestion(
      tenantId,
      customerId,
      slug,
      dto.question,
    );
  }

  // ───────────── صفحات محتوا ─────────────

  @Get('pages')
  async pages(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getPages(tenantId);
  }

  @Get('pages/:slug')
  async page(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getPage(tenantId, slug);
  }

  @Post('orders')
  async createOrder(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Body() dto: CreateStorefrontOrderDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    // برای خرج‌کردن امتیاز، مشتری باید وارد‌شده باشد (در غیر این صورت امتیاز نادیده می‌رود)
    let customerId: string | null = null;
    if (dto.usePoints && dto.usePoints > 0) {
      try {
        customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
      } catch {
        customerId = null;
      }
    }
    const order = await this.storefront.createOrder(tenantId, dto, customerId);
    // اگر فروشگاه پرداخت آنلاین فعال دارد، لینک پرداخت هم برمی‌گردد
    const pay = await this.payments.createForOrder(tenantId, order, dto.phone);
    return { ...order, paymentUrl: pay?.paymentUrl ?? null };
  }

  // ───────────── پرداخت ─────────────

  /** صفحه‌ی شبیه‌سازی پرداخت (فقط حالت تست) */
  @Get('payment/mock')
  paymentMock(@Query('orderId') orderId: string, @Res() res: Response) {
    res.type('html').send(this.payments.mockPageHtml(orderId));
  }

  /** بازگشت از درگاه: تأیید پرداخت و هدایت مشتری به صفحه‌ی نتیجه */
  @Get('payment/verify')
  async paymentVerify(
    @Query('orderId') orderId: string,
    @Query('Authority') authority: string,
    @Query('Status') status: string,
    @Res() res: Response,
  ) {
    const result = await this.payments.verifyOrder(orderId, authority, status);
    const base = await this.payments.storeBaseUrl(result.order.tenantId);
    const params = new URLSearchParams({
      order: String(result.order.orderNumber),
      status: result.ok ? 'ok' : 'failed',
    });
    if (result.order.paymentRefId) params.set('ref', result.order.paymentRefId);
    res.redirect(`${base}/payment/result?${params.toString()}`);
  }
}
