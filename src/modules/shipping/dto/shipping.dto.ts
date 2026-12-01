import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { SHIPPING_CARRIERS, ShippingCarrier } from '../../../common/utils/shipment';

/**
 * FLAT        هزینه‌ی ثابت
 * FREE_ABOVE  رایگان وقتی جمع کالاها از آستانه بیشتر شود
 * ON_DELIVERY پس‌کرایه: هزینه‌ی ارسال آنلاین گرفته نمی‌شود و مشتری هنگام
 *             تحویل به مأمور پست/پیک می‌پردازد (در فروشگاه «پس‌کرایه» نوشته
 *             می‌شود، نه «رایگان»)
 */
export const SHIPPING_TYPES = ['FLAT', 'FREE_ABOVE', 'ON_DELIVERY'] as const;
export type ShippingType = (typeof SHIPPING_TYPES)[number];

export class CreateShippingMethodDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsOptional()
  @IsIn(SHIPPING_TYPES)
  type?: ShippingType;

  /** null = تشخیص خودکار از روی نام */
  @IsOptional()
  @IsIn(SHIPPING_CARRIERS)
  carrier?: ShippingCarrier | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  cost?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  freeAbove?: number;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateShippingMethodDto {
  @IsOptional() @IsString() @MaxLength(100) name?: string;
  @IsOptional() @IsIn(SHIPPING_TYPES) type?: ShippingType;
  @IsOptional() @IsIn(SHIPPING_CARRIERS) carrier?: ShippingCarrier | null;
  @IsOptional() @IsNumber() @Min(0) cost?: number;
  @IsOptional() @IsNumber() @Min(0) freeAbove?: number;
  @IsOptional() @IsString() @MaxLength(160) description?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}
