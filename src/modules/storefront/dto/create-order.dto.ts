import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
  ArrayMinSize,
  Matches,
  IsIn,
  MaxLength,
  IsObject,
  IsNumber,
  IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';

export class OrderItemDto {
  @IsString()
  @IsNotEmpty()
  productId: string;

  @IsOptional()
  @IsString()
  variantId?: string;

  @IsInt()
  @Min(1)
  quantity: number;
}

export class CreateStorefrontOrderDto {
  @IsString()
  @IsNotEmpty()
  fullName: string;

  @IsString()
  @Matches(/^09\d{9}$/, { message: 'شماره موبایل معتبر نیست (مثال: 09123456789)' })
  phone: string;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  address?: string;

  /**
   * موقعیت تحویل روی نقشه. برای سفارشی که ارسال فیزیکی دارد اجباری است
   * (در createOrder همراه آدرس، استان، شهر و کدپستی بررسی می‌شود).
   */
  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;

  /** ذخیره‌ی این آدرس در حساب مشتری برای خرید بعدی */
  @IsOptional()
  @IsBoolean()
  saveAddress?: boolean;

  /** عنوان آدرس ذخیره‌شده (مثلاً «خانه») */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  addressTitle?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  /** مشتری باید در صورت فعال بودن شرایط خرید آن را بپذیرد. */
  @IsOptional()
  @IsBoolean()
  purchaseTermsAccepted?: boolean;
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  purchaseTermsText?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  usePoints?: number;

  @IsOptional()
  @IsString()
  shippingMethodId?: string;

  @IsOptional()
  @IsString()
  couponCode?: string;

  /**
   * درگاه انتخابی مشتری. خالی = رفتار قبلی (زرین‌پال اگر فعال باشد، وگرنه در محل).
   * TOROBPAY نیاز به province/city/postalCode دارد.
   */
  @IsOptional()
  @IsIn(['ZARINPAL', 'ZIBAL', 'PAYEXA', 'TOROBPAY', 'DIGIPAY', 'SNAPPPAY', 'CARD_TO_CARD'])
  gateway?: 'ZARINPAL' | 'ZIBAL' | 'PAYEXA' | 'TOROBPAY' | 'DIGIPAY' | 'SNAPPPAY' | 'CARD_TO_CARD';

  @IsOptional()
  @IsString()
  @MaxLength(60)
  province?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  city?: string;

  /** کدپستی ۱۰ رقمی (ارقام فارسی سمت سرور به انگلیسی تبدیل می‌شوند) */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string;

  /**
   * درخواست فاکتور رسمی (اختیاری). اعتبارسنجی دقیق (کد ملی، شناسه‌ی ملی،
   * کدپستی) در InvoicesService.checkoutRequest → cleanBuyer انجام می‌شود.
   */
  @IsOptional()
  @IsObject()
  invoice?: Record<string, unknown>;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items: OrderItemDto[];
}
