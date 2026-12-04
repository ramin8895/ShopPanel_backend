import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Res,
  BadRequestException,
  UnauthorizedException,
  HttpCode,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { StorefrontService } from './storefront.service';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerAddressesService } from './customer-addresses.service';
import { CustomerAddressDto } from './dto/customer-address.dto';
import { PaymentsService } from '../payments/payments.service';
import { parseGatewayCallback } from '../payments/gateways/gateway.factory';
import { TorobPayService } from '../payments/torobpay/torobpay.service';
import { DigiPayService } from '../payments/digipay/digipay.service';
import { SnappPayService } from '../payments/snappay/snappay.service';
import { CardToCardService } from '../payments/card2card/card-to-card.service';
import { InvoicesService } from '../invoices/invoices.service';
import { DigitalService } from '../digital/digital.service';
import { CustomOrdersService } from '../custom-orders/custom-orders.service';
import { CreateStorefrontOrderDto } from './dto/create-order.dto';
import { CreateReviewDto } from './dto/create-review.dto';
import { CreateQuestionDto } from './dto/create-question.dto';
import { NotifyStockDto } from './dto/notify-stock.dto';
import {
  CustomerLoginDto,
  CustomerRegisterDto,
  CustomerSmsStartDto,
  CustomerSmsVerifyDto,
  UpdateCustomerProfileDto,
} from './dto/customer-auth.dto';
import { Public } from '../../common/decorators/auth.decorators';

/**
 * همه‌ی endpointها عمومی هستند (مشتری توکن ندارد).
 * فروشگاه از روی هدر `x-store-host` تشخیص داده می‌شود که storefront می‌فرستد.
 * (نمی‌توان از Host واقعی استفاده کرد چون در توسعه localhost است.)
 *
 * ⚠️ نکته‌ی امنیتی: چون tenant از هدرِ کلاینت می‌آید، هرکسی می‌تواند
 * `x-store-host` هر فروشگاهی را بفرستد. سقف نرخ روی endpointهای نویسنده
 * (سفارش، نظر، پرسش، اعلان موجودی، اعتبارسنجی کوپن) حداقل کاری است که جلوی
 * سوءاستفاده را می‌گیرد؛ nginx هم لایه‌ی جلوتر است.
 */
// سقف‌های نرخ برای endpointهایی که چیزی می‌نویسند یا قابل brute-force اند
const WRITE_LIMIT = { default: { limit: 5, ttl: 600_000 } }; // ۵ در ۱۰ دقیقه
const CUSTOMER_AUTH_LIMIT = { default: { limit: 10, ttl: 600_000 } };

@Public()
@Controller('storefront')
export class StorefrontController {
  constructor(
    private readonly storefront: StorefrontService,
    private readonly customerAuth: CustomerAuthService,
    private readonly addresses: CustomerAddressesService,
    private readonly payments: PaymentsService,
    private readonly torobpay: TorobPayService,
    private readonly digipay: DigiPayService,
    private readonly snappay: SnappPayService,
    private readonly cardToCard: CardToCardService,
    private readonly invoices: InvoicesService,
    private readonly digital: DigitalService,
    private readonly customOrders: CustomOrdersService,
  ) {}

  private async tenantFromHost(host?: string): Promise<string> {
    if (!host) throw new BadRequestException('store host missing');
    return this.storefront.resolveTenant(host);
  }

  // ───────────── احراز هویت مشتری ─────────────
  @Throttle(CUSTOMER_AUTH_LIMIT)
  @Post('auth/register')
  async register(
    @Headers('x-store-host') host: string,
    @Body() dto: CustomerRegisterDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.customerAuth.register(tenantId, dto);
  }

  @Throttle(CUSTOMER_AUTH_LIMIT)
  @Post('auth/sms/start')
  async customerSmsStart(@Headers('x-store-host') host: string, @Body() dto: CustomerSmsStartDto) {
    const tenantId = await this.tenantFromHost(host);
    return this.customerAuth.startSmsLogin(tenantId, dto.phone);
  }

  @Throttle(CUSTOMER_AUTH_LIMIT)
  @Post('auth/sms/verify')
  async customerSmsVerify(@Headers('x-store-host') host: string, @Body() dto: CustomerSmsVerifyDto) {
    const tenantId = await this.tenantFromHost(host);
    return this.customerAuth.verifySmsLogin(tenantId, dto.phone, dto.code);
  }

  @Throttle(CUSTOMER_AUTH_LIMIT)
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

  /** ویرایش پروفایل مشتریِ وارد‌شده (نام، ایمیل، آدرس) */
  @Patch('profile')
  async updateProfile(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Body() dto: UpdateCustomerProfileDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.customerAuth.updateProfile(tenantId, auth, dto);
  }

  // ───────────── آدرس‌های ذخیره‌شده‌ی مشتری ─────────────

  @Get('addresses')
  async listAddresses(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.addresses.list(tenantId, customerId);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Post('addresses')
  async createAddress(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Body() dto: CustomerAddressDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.addresses.create(tenantId, customerId, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Patch('addresses/:id')
  async updateAddress(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('id') id: string,
    @Body() dto: CustomerAddressDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.addresses.update(tenantId, customerId, id, dto);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Post('addresses/:id/default')
  @HttpCode(200)
  async defaultAddress(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('id') id: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.addresses.setDefault(tenantId, customerId, id);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Delete('addresses/:id')
  async deleteAddress(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('id') id: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.addresses.remove(tenantId, customerId, id);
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

  // ───────────── لیست علاقه‌مندی (فقط مشتری وارد‌شده) ─────────────

  @Get('wishlist')
  async wishlist(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.storefront.getWishlist(tenantId, customerId);
  }

  @Get('wishlist/ids')
  async wishlistIds(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.storefront.getWishlistIds(tenantId, customerId);
  }

  @Post('wishlist/:productId')
  async addWishlist(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('productId') productId: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.storefront.addToWishlist(tenantId, customerId, productId);
  }

  @Delete('wishlist/:productId')
  async removeWishlist(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('productId') productId: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.storefront.removeFromWishlist(tenantId, customerId, productId);
  }

  @Get('info')
  async info(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getStoreInfo(tenantId, host);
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

  /** یک دسته‌بندی با اسلاگ — برای صفحه‌ی اختصاصی دسته */
  @Get('categories/:slug')
  async category(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getCategory(tenantId, slug);
  }

  /** بخش‌های سفارشیِ صفحه‌ی یک دسته (صفحه‌سازِ دسته) */
  @Get('categories/:slug/sections')
  async categorySections(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getCategorySections(tenantId, slug);
  }

  @Get('brands')
  async brands(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getBrands(tenantId);
  }

  /** گزینه‌های تسویه: روش‌های ارسال فعال + درصد مالیات */
  @Get('checkout-options')
  async checkoutOptions(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getCheckoutOptions(tenantId);
  }

  /**
   * اعتبارسنجی کد تخفیف (نمایش زنده‌ی مبلغ تخفیف در تسویه)
   * ⚠️ این یک اوراکل بدون احراز هویت برای شمردن کدهای تخفیف فروشنده است؛
   * سقف نرخ فقط سرعتش را می‌گیرد. اصلاح ساختاری: اعتبارسنجی نهایی هنگام
   * ثبت سفارش انجام شود (که می‌شود) و این endpoint در فاز بعد محدودتر شود.
   */
  @Throttle(WRITE_LIMIT)
  @Post('coupon/validate')
  async validateCoupon(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Body() body: { code: string; subtotal: number },
  ) {
    const tenantId = await this.tenantFromHost(host);
    let customerId: string | null = null;
    try {
      customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    } catch {
      customerId = null;
    }
    return this.storefront.validateCoupon(
      tenantId,
      body.code,
      Number(body.subtotal) || 0,
      customerId,
    );
  }

  /** رویدادهای فروش در حال اجرا (نوار شمارش معکوس) */
  @Get('campaigns/active')
  async activeCampaigns(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.activeCampaigns(tenantId);
  }

  /** قیمت لحظه‌ای اقلام سبد (رویداد فروش / تغییر قیمت بعد از افزودن به سبد) */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('cart/quote')
  @HttpCode(200)
  async quoteCart(
    @Headers('x-store-host') host: string,
    @Body()
    body: { items?: { productId: string; variantId?: string | null; quantity?: number }[] },
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.quoteCart(tenantId, body?.items ?? []);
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
    @Query('onSale') onSale?: string,
    @Query('sort') sort?: 'newest' | 'price_asc' | 'price_desc' | 'discount',
    @Query('limit') limit?: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.listProducts(tenantId, {
      categorySlug,
      search,
      brandSlug,
      minPrice: minPrice ? Number(minPrice) : undefined,
      maxPrice: maxPrice ? Number(maxPrice) : undefined,
      inStock: inStock === 'true',
      onSale: onSale === 'true',
      sort,
      limit: limit ? Number(limit) : undefined,
    });
  }

  /** محصولات مشابه/نزدیک به عبارت جستجو (پیشنهاد هنگام نتیجه‌ی کم یا خالی) */
  @Get('suggestions')
  async suggestions(
    @Headers('x-store-host') host: string,
    @Query('search') search?: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.suggestProducts(tenantId, search ?? '');
  }

  @Get('products/:slug')
  async product(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getProduct(tenantId, slug);
  }

  /** داده‌ی sitemap (اسلاگ محصولات/دسته‌ها/صفحات) برای ساخت sitemap.xml */
  @Get('sitemap')
  async sitemap(@Headers('x-store-host') host: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getSitemap(tenantId);
  }

  /** محصولات مرتبط با یک محصول (هم‌دسته/هم‌برند) */
  @Get('products/:slug/related')
  async relatedProducts(
    @Headers('x-store-host') host: string,
    @Param('slug') slug: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.getRelatedProducts(tenantId, slug);
  }

  /** ثبت درخواست «خبرم کن وقتی موجود شد» (احراز هویت اختیاری) */
  @Throttle(WRITE_LIMIT)
  @Post('products/:slug/notify-stock')
  async notifyStock(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('slug') slug: string,
    @Body() dto: NotifyStockDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    let customerId: string | undefined;
    try {
      customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    } catch {
      customerId = undefined;
    }
    return this.storefront.requestStockNotification(tenantId, slug, {
      email: dto.email,
      phone: dto.phone,
      customerId,
    });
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
  @Throttle(WRITE_LIMIT)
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

  @Throttle(WRITE_LIMIT)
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

  // ثبت سفارش: کمی بازتر از بقیه (خریدار ممکن است چند بار تلاش کند)
  // ولی نه آن‌قدر که بتوان انبوه سفارش ساختگی ساخت.
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Post('orders')
  async createOrder(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Body() dto: CreateStorefrontOrderDto,
  ) {
    const tenantId = await this.tenantFromHost(host);
    // ثبت سفارش و رفتن به پرداخت فقط برای مشتری وارد‌شده است. فرانت هم قبل از
    // صفحه‌ی پرداخت به لاگین هدایتش می‌کند، ولی قاعده باید سمت سرور هم برقرار
    // باشد؛ وگرنه با درخواست مستقیم به API می‌شد بدون حساب سفارش ساخت.
    let customerId: string;
    try {
      customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    } catch {
      throw new UnauthorizedException('برای ثبت سفارش ابتدا وارد حساب کاربری شوید');
    }
    const order = await this.storefront.createOrder(tenantId, dto, customerId);
    // اگر فروشگاه پرداخت آنلاین فعال دارد، لینک پرداخت هم برمی‌گردد
    let pay: { paymentUrl: string } | null;
    try {
      pay = await this.payments.createForOrder(tenantId, order, dto.phone, dto.gateway);
    } catch (e) {
      // درگاه لینک نداد (قطعی زرین‌پال و...) → سفارش بسته و موجودیِ رزروشده آزاد
      // می‌شود؛ وگرنه کالا تا ابد برای سفارشی که هرگز پرداخت نمی‌شود نگه داشته می‌شد.
      await this.payments.abandonUnpaid(order.id).catch(() => undefined);
      throw e;
    }
    // پرداخت در محل: سفارش همین حالا قطعی است → لینک فاکتور غیررسمی
    // کالای فایلی در سفارش دستی: صفحه‌ی دانلود (تا تأیید فروشنده «در انتظار» نشان می‌دهد)
    const downloadsUrl =
      !pay?.paymentUrl && (await this.digital.orderHasDigital(order.id))
        ? this.digital.downloadsPageUrl(order.id)
        : null;
    // ساخت سفارشی در سفارش دستی: آپلود طرح همین حالا باز است
    // (سفارش آنلاین: بعد از پرداخت، از صفحه‌ی نتیجه و پیامک)
    const { tenantId: _t, hasCustom, ...publicOrder } = order;
    const customUploadUrl =
      !pay?.paymentUrl && hasCustom ? await this.customOrders.uploadPageUrl(order) : null;
    return {
      ...publicOrder,
      paymentUrl: pay?.paymentUrl ?? null,
      receiptUrl: pay?.paymentUrl ? null : this.invoices.receiptUrl(order.id),
      downloadsUrl,
      customUploadUrl,
    };
  }

  /** درخواست فاکتور رسمی بعد از خرید (از حساب کاربری مشتری) */
  @Throttle(WRITE_LIMIT)
  @Post('orders/:id/invoice-request')
  @HttpCode(200)
  async invoiceRequest(
    @Headers('x-store-host') host: string,
    @Headers('authorization') auth: string,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const tenantId = await this.tenantFromHost(host);
    const customerId = this.customerAuth.resolveCustomerId(tenantId, auth);
    return this.invoices.requestAfterPurchase(tenantId, customerId, id, body);
  }

  // ───────────── پرداخت ─────────────

  /** صفحه‌ی کارت‌به‌کارت مشتری: مبلغ، شماره کارت فروشنده، وضعیت (لینک با sig امضا شده) */
  @Throttle({ default: { limit: 40, ttl: 600_000 } })
  @Get('payment/card/:orderId')
  async cardPayView(
    @Headers('x-store-host') host: string,
    @Param('orderId') orderId: string,
    @Query('sig') sig: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.cardToCard.customerView(tenantId, orderId, sig);
  }

  /** مشتری ۴ رقم آخر کارتی که با آن واریز کرده را اعلام می‌کند */
  @Throttle({ default: { limit: 12, ttl: 600_000 } })
  @Post('payment/card/:orderId')
  @HttpCode(200)
  async cardPaySubmit(
    @Headers('x-store-host') host: string,
    @Param('orderId') orderId: string,
    @Body() body: { sig?: string; last4?: string },
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.cardToCard.submit(tenantId, orderId, String(body?.sig ?? ''), String(body?.last4 ?? ''));
  }

  /** صفحه‌ی شبیه‌سازی پرداخت (فقط حالت تست) */
  @Get('payment/mock')
  paymentMock(@Query('orderId') orderId: string, @Res() res: Response) {
    res.type('html').send(this.payments.mockPageHtml(orderId));
  }

  /**
   * ترب‌پی: آیا گزینه‌ی خرید اقساطی برای این مبلغ (تومان) نمایش داده شود؟
   * طبق مستندات باید هر بار قبل از نمایش درگاه در صفحه‌ی پرداخت صدا زده شود.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('payment/torobpay/eligible')
  async torobpayEligible(
    @Headers('x-store-host') host: string,
    @Query('amount') amount: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.torobpay.eligible(tenantId, Number(amount));
  }

  /**
   * بازگشت از ترب‌پی — ترب‌پی مرورگر مشتری را با POST فرم
   * (transactionId, state, amount) به این آدرس می‌فرستد.
   * بعد از verify/settle مشتری به صفحه‌ی نتیجه‌ی فروشگاه هدایت می‌شود (303).
   */
  @Post('payment/torobpay/return')
  @HttpCode(303)
  async torobpayReturn(
    @Query('orderId') orderId: string,
    @Body() body: { transactionId?: string; state?: string; amount?: string },
    @Res() res: Response,
  ) {
    const id = orderId || body?.transactionId || '';
    const result = await this.torobpay.handleReturn(id, body ?? {});
    const base = await this.payments.storeBaseUrl(result.order.tenantId);
    const params = new URLSearchParams({
      order: String(result.order.orderNumber),
      // pending = نتیجه هنوز نامعلوم (cron تا چند دقیقه‌ی دیگر قطعی می‌کند)
      status: result.ok ? 'ok' : result.reason === 'pending' ? 'pending' : 'failed',
      gateway: 'torobpay',
    });
    if (result.reason === 'out_of_stock') params.set('reason', result.reason);
    if (result.order.paymentRefId) params.set('ref', result.order.paymentRefId);
    // شناسه‌ی سفارش (uuid غیرقابل‌حدس): وضعیت در حالت pending، مبلغ و لینک فاکتور
    params.set('oid', result.order.id);
    res.redirect(303, `${base}/payment/result?${params.toString()}`);
  }

  /**
   * بازگشت از دیجی‌پی — مرورگر مشتری با POST (amount, providerId, trackingCode,
   * type, result) به این آدرس می‌آید. بعد از verify مشتری به صفحه‌ی نتیجه‌ی
   * فروشگاه هدایت می‌شود (303). نتیجه‌ی callback قابل جعل است؛ تعیین‌کننده verify سرور است.
   */
  @Post('payment/digipay/return')
  @HttpCode(303)
  async digipayReturn(
    @Query('orderId') orderId: string,
    @Body() body: Record<string, any>,
    @Res() res: Response,
  ) {
    const id = orderId || body?.providerId || '';
    const result = await this.digipay.handleReturn(id, body ?? {});
    const base = await this.payments.storeBaseUrl(result.order.tenantId);
    const params = new URLSearchParams({
      order: String(result.order.orderNumber),
      // pending = نتیجه هنوز نامعلوم (cron تا چند دقیقه‌ی دیگر قطعی می‌کند)
      status: result.ok ? 'ok' : result.reason === 'pending' ? 'pending' : 'failed',
      gateway: 'digipay',
    });
    if (result.reason === 'out_of_stock') params.set('reason', 'out_of_stock');
    if (result.order.paymentRefId) params.set('ref', result.order.paymentRefId);
    params.set('oid', result.order.id);
    res.redirect(303, `${base}/payment/result?${params.toString()}`);
  }

  /**
   * صلاحیت اسنپ‌پی برای مبلغ نهایی (تومان). عنوان و توضیح داینامیک‌اند و طبق
   * قرارداد اسنپ‌پی باید بدون تغییر نمایش داده شوند؛ eligible=false → گزینه پنهان.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('payment/snappay/eligible')
  async snappayEligible(@Headers('x-store-host') host: string, @Query('amount') amount: string) {
    const tenantId = await this.tenantFromHost(host);
    return this.snappay.eligible(tenantId, Number(amount));
  }

  /**
   * بازگشت از اسنپ‌پی — مرورگر مشتری با POST (transactionId, state, amount[ریال])
   * به این آدرسِ بدون query می‌آید (باید با آدرس ثبت‌شده نزد اسنپ‌پی یکی باشد).
   * بعد از verify/settle مشتری به صفحه‌ی نتیجه‌ی فروشگاه هدایت می‌شود (303).
   */
  @Post('payment/snappay/return')
  @HttpCode(303)
  async snappayReturn(@Body() body: Record<string, any>, @Res() res: Response) {
    const result = await this.snappay.handleReturn(body ?? {});
    const base = await this.payments.storeBaseUrl(result.order.tenantId);
    const params = new URLSearchParams({
      order: String(result.order.orderNumber),
      status: result.ok ? 'ok' : result.reason === 'pending' ? 'pending' : 'failed',
      gateway: 'snappay',
    });
    if (result.reason === 'out_of_stock') params.set('reason', 'out_of_stock');
    if (result.order.paymentRefId) params.set('ref', result.order.paymentRefId);
    params.set('oid', result.order.id);
    res.redirect(303, `${base}/payment/result?${params.toString()}`);
  }

  /**
   * وضعیت پرداخت یک سفارش برای صفحه‌ی نتیجه (حالت «در حال بررسی» ترب‌پی).
   * با uuid سفارش کار می‌کند که فقط در redirect همان مشتری آمده؛ اطلاعات
   * شخصی برنمی‌گرداند.
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('payment/order-status')
  async paymentOrderStatus(
    @Headers('x-store-host') host: string,
    @Query('id') id: string,
  ) {
    const tenantId = await this.tenantFromHost(host);
    return this.storefront.paymentStatus(tenantId, id);
  }

  /**
   * اعلان سرور‌به‌سرور پی‌اکسا (POST با payment_id) به callback_url همان
   * /payment/verify که روی دامنه‌ی فروشگاه است و پروکسی فرانت به اینجا می‌رساند.
   * همیشه ۲۰۰ برمی‌گرداند (نتیجه‌ی واقعی را verify با کلید API تعیین می‌کند).
   */
  @Post('payment/verify')
  @HttpCode(200)
  async paymentNotify(@Body() body: Record<string, any>) {
    return this.payments.handlePayexaNotification(body);
  }

  /** بازگشت از درگاه: تأیید پرداخت و هدایت مشتری به صفحه‌ی نتیجه */
  @Get('payment/verify')
  async paymentVerify(
    @Query('orderId') orderId: string,
    @Query() query: Record<string, string>,
    @Res() res: Response,
  ) {
    // زرین‌پال: Authority/Status · زیبال: trackId/success
    const { authority, status } = parseGatewayCallback(query);
    const result = await this.payments.verifyOrder(orderId, authority, status);
    const base = await this.payments.storeBaseUrl(result.order.tenantId);
    const params = new URLSearchParams({
      order: String(result.order.orderNumber),
      status: result.ok ? 'ok' : 'failed',
      // شناسه‌ی سفارش برای رویداد purchase (مبلغ) و لینک فاکتور در صفحه‌ی نتیجه
      oid: result.order.id,
    });
    if (result.order.paymentRefId) params.set('ref', result.order.paymentRefId);
    // موجودی هنگام بازگشت تمام شده بود → verify نشد و زرین‌پال مبلغ را برمی‌گرداند
    if ('reason' in result && result.reason === 'OUT_OF_STOCK') params.set('reason', 'out_of_stock');
    res.redirect(`${base}/payment/result?${params.toString()}`);
  }
}
