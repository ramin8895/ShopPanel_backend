import {
  MaxLength,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  Max,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { normalizeBarcode } from '../../../common/utils/barcode';
import { sanitizeProductDescription } from '../../../common/utils/sanitize-product-description';

export class ProductImageDto {
  @IsString()
  url: string;

  @IsOptional() @IsString() alt?: string;
  @IsOptional() @IsInt() sortOrder?: number;
}

export class ProductAttributeDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  value: string;
}

export class ProductVariantDto {
  /**
   * شناسه‌ی تنوعِ موجود. با آن، ویرایش محصول همان تنوع را به‌روز می‌کند (نه
   * حذف و ساخت دوباره) تا شناسه‌اش در سبد مشتری‌ها، سفارش در انتظار پرداخت و
   * لینک‌های ترب ثابت بماند.
   */
  @IsOptional() @IsString() id?: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsOptional()
  options?: Record<string, string>;

  @IsOptional() @IsString() sku?: string;
  @IsOptional() @IsNumber() @Min(0) price?: number;
  @IsOptional() @IsInt() @Min(0) stock?: number;
  @IsOptional() @IsString() imageUrl?: string;
  @IsOptional() @IsInt() sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsNotEmpty()
  slug: string;

  @IsOptional() @IsString() sku?: string;
  @IsOptional()
  @Transform(({ value }) => normalizeBarcode(value))
  @Matches(/^\d{8,14}$/, { message: 'بارکد باید ۸ تا ۱۴ رقم باشد.' })
  barcode?: string | null;
  @IsOptional() @IsString() shortDescription?: string;
  @IsOptional() @IsString() @Transform(({ value }) => typeof value === 'string' ? sanitizeProductDescription(value) : value) description?: string;

  // سئو — خالی بماند، از عنوان/توضیح کوتاهِ محصول استفاده می‌شود
  @IsOptional() @IsString() metaTitle?: string;
  @IsOptional() @IsString() metaDescription?: string;
  @IsOptional() @IsString() @MaxLength(80) focusKeyword?: string;
  @IsOptional() @IsBoolean() noindex?: boolean;

  @IsNumber()
  @Min(0)
  price: number;

  @IsOptional() @IsNumber() @Min(0) compareAtPrice?: number;
  @IsOptional() @IsInt() @Min(0) stock?: number;
  @IsOptional() @IsInt() @Min(0) weight?: number;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsString() brandId?: string;

  // کالای فایلی: بدون ارسال و موجودی؛ فایل‌ها با /products/:id/files آپلود می‌شوند
  @IsOptional() @IsBoolean() isDigital?: boolean;
  /** سقف دفعات دانلود هر فایل در هر خرید (null = نامحدود) */
  @IsOptional() @IsInt() @Min(1) @Max(1000) downloadLimit?: number | null;
  /** اعتبار لینک دانلود به روز (null = همیشگی) */
  @IsOptional() @IsInt() @Min(1) @Max(3650) downloadExpiryDays?: number | null;

  // ساخت سفارشی (null = پیروی از تنظیم فروشگاه)
  @IsOptional() @IsBoolean() customOrder?: boolean | null;
  @IsOptional() @IsString() @MaxLength(600) customInstructions?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(90) leadTimeDays?: number | null;
  // «جهت قیمت تماس بگیرید»
  @IsOptional() @IsBoolean() priceOnRequest?: boolean;

  @IsOptional()
  @IsEnum(['ACTIVE', 'DRAFT', 'ARCHIVED'])
  status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductImageDto)
  images?: ProductImageDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductAttributeDto)
  attributes?: ProductAttributeDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductVariantDto)
  variants?: ProductVariantDto[];
}

export class UpdateProductDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() slug?: string;
  @IsOptional() @IsString() sku?: string;
  @IsOptional()
  @Transform(({ value }) => normalizeBarcode(value))
  @Matches(/^\d{8,14}$/, { message: 'بارکد باید ۸ تا ۱۴ رقم باشد.' })
  barcode?: string | null;
  @IsOptional() @IsString() shortDescription?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() metaTitle?: string;
  @IsOptional() @IsString() metaDescription?: string;
  @IsOptional() @IsString() @MaxLength(80) focusKeyword?: string;
  @IsOptional() @IsBoolean() noindex?: boolean;
  @IsOptional() @IsNumber() @Min(0) price?: number;
  @IsOptional() @IsNumber() @Min(0) compareAtPrice?: number;
  @IsOptional() @IsInt() @Min(0) stock?: number;
  @IsOptional() @IsInt() @Min(0) weight?: number;
  @IsOptional() @IsString() categoryId?: string;
  @IsOptional() @IsString() brandId?: string;

  // کالای فایلی: بدون ارسال و موجودی؛ فایل‌ها با /products/:id/files آپلود می‌شوند
  @IsOptional() @IsBoolean() isDigital?: boolean;
  /** سقف دفعات دانلود هر فایل در هر خرید (null = نامحدود) */
  @IsOptional() @IsInt() @Min(1) @Max(1000) downloadLimit?: number | null;
  /** اعتبار لینک دانلود به روز (null = همیشگی) */
  @IsOptional() @IsInt() @Min(1) @Max(3650) downloadExpiryDays?: number | null;

  // ساخت سفارشی (null = پیروی از تنظیم فروشگاه)
  @IsOptional() @IsBoolean() customOrder?: boolean | null;
  @IsOptional() @IsString() @MaxLength(600) customInstructions?: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(90) leadTimeDays?: number | null;
  // «جهت قیمت تماس بگیرید»
  @IsOptional() @IsBoolean() priceOnRequest?: boolean;

  @IsOptional()
  @IsEnum(['ACTIVE', 'DRAFT', 'ARCHIVED'])
  status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductImageDto)
  images?: ProductImageDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductAttributeDto)
  attributes?: ProductAttributeDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductVariantDto)
  variants?: ProductVariantDto[];
}
