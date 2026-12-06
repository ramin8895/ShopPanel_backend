import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SettingsService } from './settings.service';
import { TorobPayService } from '../payments/torobpay/torobpay.service';
import { DigiPayService } from '../payments/digipay/digipay.service';
import { SnappPayService } from '../payments/snappay/snappay.service';
import { CardToCardService } from '../payments/card2card/card-to-card.service';
import { ClsService } from 'nestjs-cls';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { NoImpersonation } from '../../common/decorators/auth.decorators';
import {
  CurrentUser,
  AuthUser,
} from '../../common/decorators/current-user.decorator';
import {
  ArrayMaxSize,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  IsArray,
} from 'class-validator';

import { RequiresFeature } from '../../common/decorators/requires-feature.decorator';
class UpdateSettingsDto {
  // نام نمایشی فروشگاه؛ روی Tenant ذخیره می‌شود نه StoreSettings
  @IsOptional() @IsString() @Length(2, 60) name?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() instagram?: string;
  @IsOptional() @IsString() telegram?: string;
  @IsOptional() @IsString() whatsapp?: string;
  // ایمیل تماس فروشگاه (نمایش در فوتر)؛ اعتبارسنجی و پاک‌سازی در سرویس، خالی = پاک‌کردن
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsOptional() @IsString() metaTitle?: string;
  @IsOptional() @IsString() metaDescription?: string;
  @IsOptional() @IsString() announcement?: string;
  @IsOptional() @IsBoolean() returnPolicyEnabled?: boolean;
  @IsOptional() @IsBoolean() purchaseTermsEnabled?: boolean;
  @IsOptional() @IsString() @MaxLength(10000) purchaseTermsText?: string;
  // آمار بازدید در ویترین: تعداد بازدید صفحه / تعداد بازدیدکننده‌ی آنلاین
  @IsOptional() @IsBoolean() showPageViews?: boolean;
  @IsOptional() @IsBoolean() showLiveVisitors?: boolean;
  @IsOptional() @IsString() @MaxLength(160) returnPolicyText?: string;
  @IsOptional() @IsString() @MaxLength(300) announcementImageUrl?: string;
  // رنگ نوار اعلان: #RRGGBB (در سرویس سخت‌گیرانه اعتبارسنجی می‌شود)؛ خالی = پیش‌فرض
  @IsOptional() @IsString() @MaxLength(7) announcementBgColor?: string;
  @IsOptional() @IsString() @MaxLength(7) announcementTextColor?: string;
  // جای نوار ویژگی‌های صفحه‌ی اصلی: بالا (زیر اسلایدر)، پایین صفحه، یا مخفی
  @IsOptional() @IsIn(['top', 'bottom', 'hidden']) featuresBarPosition?: 'top' | 'bottom' | 'hidden';
  @IsOptional() @IsString() googleSiteVerification?: string;
  @IsOptional() @IsString() enamadCode?: string;
  @IsOptional() @IsString() zarinpalCode?: string;
  // برند فوتر به‌جای «ساخته‌شده با نکس‌کارت» — طبق پلن؛ خالی = پیش‌فرض
  @IsOptional() @IsString() @MaxLength(60) footerBrandText?: string;
  @IsOptional() @IsString() @MaxLength(200) footerBrandUrl?: string;
  @IsOptional() @IsString() @MaxLength(300) footerBrandImageUrl?: string;
  @IsOptional() @IsBoolean() reviewsNeedApproval?: boolean;
  @IsOptional() @IsBoolean() loyaltyEnabled?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(100) loyaltyPercent?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100) taxPercent?: number;
  // پیامک سفارش جدید به فروشنده؛ نرمال‌سازی و اعتبارسنجی شماره‌ها در سرویس
  @IsOptional() @IsBoolean() orderSmsEnabled?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3, { message: 'حداکثر ۳ شماره برای اعلان سفارش مجاز است' })
  @IsString({ each: true })
  orderSmsPhones?: string[];
  // نحوه‌ی کار فروشگاه — در سرویس با normalizeCatalogSettings پاک‌سازی می‌شود
  @IsOptional() @IsObject() catalogSettings?: Record<string, unknown>;
}

class UpdateProfileDto {
  @IsOptional() @IsString() fullName?: string;
  @IsOptional() @IsString() phone?: string;
}

class UpdateTorobPayDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  // خالی = مقدار ذخیره‌شده‌ی قبلی (اسرار هیچ‌وقت به فرانت برنمی‌گردند)
  @IsOptional() @IsString() @Length(0, 200) clientId?: string;
  @IsOptional() @IsString() @Length(0, 500) clientSecret?: string;
  @IsOptional() @IsString() @Length(0, 200) username?: string;
  @IsOptional() @IsString() @Length(0, 500) password?: string;
}

class UpdateDigiPayDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  // خالی = مقدار ذخیره‌شده‌ی قبلی (اسرار هیچ‌وقت به فرانت برنمی‌گردند)
  @IsOptional() @IsString() @Length(0, 200) clientId?: string;
  @IsOptional() @IsString() @Length(0, 500) clientSecret?: string;
  @IsOptional() @IsString() @Length(0, 200) username?: string;
  @IsOptional() @IsString() @Length(0, 500) password?: string;
  /** محیط آزمایشی دیجی‌پی (uat) */
  @IsOptional() @IsBoolean() sandbox?: boolean;
}

class UpdateSnappPayDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  /** آدرس API که اسنپ‌پی همراه مشخصات می‌دهد (استیج/پروداکشن) */
  @IsOptional() @IsString() @Length(0, 200) baseUrl?: string;
  // خالی = مقدار ذخیره‌شده‌ی قبلی (اسرار هیچ‌وقت به فرانت برنمی‌گردند)
  @IsOptional() @IsString() @Length(0, 200) clientId?: string;
  @IsOptional() @IsString() @Length(0, 500) clientSecret?: string;
  @IsOptional() @IsString() @Length(0, 200) username?: string;
  @IsOptional() @IsString() @Length(0, 500) password?: string;
}

class UpdateCardPaymentDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  /** ۱۶ رقم (ارقام فارسی/فاصله پذیرفته و سمت سرور نرمال می‌شود) */
  @IsOptional() @IsString() @Length(0, 40) cardNumber?: string;
  @IsOptional() @IsString() @Length(0, 80) holderName?: string;
  @IsOptional() @IsString() @Length(0, 60) bankName?: string;
  @IsOptional() @IsString() @Length(0, 300) note?: string;
  @IsOptional() @IsInt() @Min(1) @Max(168) expireHours?: number;
}

class TestPaymentDto {
  @IsOptional() @IsString() gateway?: string;
  @IsOptional() @IsString() @Length(0, 100) merchantId?: string;
}

class UpdatePaymentDto {
  /** ZARINPAL | ZIBAL | PAYEXA */
  @IsOptional() @IsString() gateway?: string;
  @IsOptional() @IsString() @Length(0, 100) merchantId?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() testMode?: boolean;
  /** درگاه پیش‌فرض در صفحه‌ی پرداخت (فقط یکی؛ باید فعال باشد) */
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(99) sortOrder?: number;
}

@Controller()
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly torobpay: TorobPayService,
    private readonly digipay: DigiPayService,
    private readonly snappay: SnappPayService,
    private readonly cardToCard: CardToCardService,
    private readonly cls: ClsService,
  ) {}

  // تنظیمات فروشگاه نیاز به tenant دارد
  @UseGuards(TenantOwnershipGuard)
  @Get('settings/store')
  getStore() {
    return this.settingsService.getSettings();
  }

  @UseGuards(TenantOwnershipGuard)
  @Patch('settings/store')
  updateStore(@Body() dto: UpdateSettingsDto) {
    return this.settingsService.updateSettings(dto);
  }

  /** مدیریت مزیت‌های صفحه اصلی فروشگاه */
  @UseGuards(TenantOwnershipGuard)
  @Get('settings/store-benefits')
  getStoreBenefits() {
    return this.settingsService.getStoreBenefits();
  }

  @UseGuards(TenantOwnershipGuard)
  @NoImpersonation()
  @Patch('settings/store-benefits')
  updateStoreBenefits(@Body() body: { items: unknown; position?: 'top' | 'bottom' | 'hidden' }) {
    return this.settingsService.updateStoreBenefits(body);
  }

  /** ارسال پیامک آزمایشی به شماره‌های اعلان سفارش (ذخیره‌شده) */
  @UseGuards(TenantOwnershipGuard)
  @Post('settings/order-sms/test')
  @HttpCode(200)
  testOrderSms() {
    return this.settingsService.testOrderSms();
  }

  // تنظیمات درگاه پرداخت (نیاز به tenant)
  @UseGuards(TenantOwnershipGuard)
  @Get('settings/payment')
  getPayment() {
    return this.settingsService.getPayment();
  }

  @UseGuards(TenantOwnershipGuard)
  @Patch('settings/payment')
  updatePayment(@Body() dto: UpdatePaymentDto) {
    return this.settingsService.updatePayment(dto);
  }

  // تست اتصال درگاه (مرچنت ذخیره‌شده یا ارسالی) — پولی گرفته نمی‌شود
  @UseGuards(TenantOwnershipGuard)
  @Post('settings/payment/test')
  @HttpCode(200)
  testPayment(@Body() dto: TestPaymentDto) {
    return this.settingsService.testPayment(dto);
  }

  // کارت‌به‌کارت — شماره کارت = مقصد پول مشتری‌ها → در جانشینی (impersonation) مسدود
  @UseGuards(TenantOwnershipGuard)
  @Get('settings/payment/card')
  getCardPayment() {
    return this.cardToCard.getSettings(this.cls.get<string>('tenantId'));
  }

  @UseGuards(TenantOwnershipGuard)
  @NoImpersonation()
  @Patch('settings/payment/card')
  updateCardPayment(@Body() dto: UpdateCardPaymentDto, @CurrentUser() user: AuthUser) {
    return this.cardToCard.saveSettings(this.cls.get<string>('tenantId'), dto, {
      userId: user?.userId,
      email: user?.email,
      role: user?.role,
    });
  }

  // ترب‌پی (خرید اعتباری) — اسرار مرچنت جابه‌جایی پول است → در جانشینی مسدود
  @UseGuards(TenantOwnershipGuard)
  @Get('settings/payment/torobpay')
  getTorobPay() {
    return this.torobpay.publicSettings(this.cls.get<string>('tenantId'));
  }

  @UseGuards(TenantOwnershipGuard)
  @NoImpersonation()
  @RequiresFeature('TOROBPAY')
  @Patch('settings/payment/torobpay')
  updateTorobPay(@Body() dto: UpdateTorobPayDto) {
    return this.torobpay.saveSettings(this.cls.get<string>('tenantId'), dto);
  }

  @UseGuards(TenantOwnershipGuard)
  @RequiresFeature('TOROBPAY')
  @Post('settings/payment/torobpay/test')
  @HttpCode(200)
  testTorobPay() {
    return this.torobpay.testConnection(this.cls.get<string>('tenantId'));
  }

  // دیجی‌پی — اسرار مرچنت جابه‌جایی پول است → در جانشینی مسدود
  @UseGuards(TenantOwnershipGuard)
  @Get('settings/payment/digipay')
  getDigiPay() {
    return this.digipay.publicSettings(this.cls.get<string>('tenantId'));
  }

  @UseGuards(TenantOwnershipGuard)
  @NoImpersonation()
  @RequiresFeature('DIGIPAY')
  @Patch('settings/payment/digipay')
  updateDigiPay(@Body() dto: UpdateDigiPayDto) {
    return this.digipay.saveSettings(this.cls.get<string>('tenantId'), dto);
  }

  @UseGuards(TenantOwnershipGuard)
  @RequiresFeature('DIGIPAY')
  @Post('settings/payment/digipay/test')
  @HttpCode(200)
  testDigiPay() {
    return this.digipay.testConnection(this.cls.get<string>('tenantId'));
  }

  // اسنپ‌پی — اسرار مرچنت جابه‌جایی پول است → در جانشینی مسدود
  @UseGuards(TenantOwnershipGuard)
  @Get('settings/payment/snappay')
  getSnappPay() {
    return this.snappay.publicSettings(this.cls.get<string>('tenantId'));
  }

  @UseGuards(TenantOwnershipGuard)
  @NoImpersonation()
  @RequiresFeature('SNAPPPAY')
  @Patch('settings/payment/snappay')
  updateSnappPay(@Body() dto: UpdateSnappPayDto) {
    return this.snappay.saveSettings(this.cls.get<string>('tenantId'), dto);
  }

  @UseGuards(TenantOwnershipGuard)
  @RequiresFeature('SNAPPPAY')
  @Post('settings/payment/snappay/test')
  @HttpCode(200)
  testSnappPay() {
    return this.snappay.testConnection(this.cls.get<string>('tenantId'));
  }

  // پروفایل نیاز به tenant ندارد، فقط کاربر لاگین‌شده
  @Get('settings/profile')
  getProfile(@CurrentUser() user: AuthUser) {
    return this.settingsService.getProfile(user.userId);
  }

  // تغییر شماره‌ی موبایل یعنی گرفتن کنترل ورود با OTP و بازیابی رمز —
  // یعنی تصاحب کامل حساب. در حالت جانشینی مسدود.
  @NoImpersonation()
  @Patch('settings/profile')
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.settingsService.updateProfile(user.userId, dto);
  }
}
