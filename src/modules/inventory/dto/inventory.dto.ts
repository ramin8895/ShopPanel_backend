import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const MAX_INT = 2_000_000_000;

export class AdjustStockDto {
  @IsString() @IsNotEmpty() productId: string;
  @IsOptional() @IsString() variantId?: string;

  /** تغییر نسبی (+/−). یا delta یا newStock */
  @IsOptional() @IsInt() @Min(-MAX_INT) @Max(MAX_INT) delta?: number;
  /** موجودی جدید (مطلق) */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_INT) newStock?: number;

  @IsOptional() @IsIn(['ADJUSTMENT', 'DAMAGE', 'INITIAL']) type?: 'ADJUSTMENT' | 'DAMAGE' | 'INITIAL';
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class CountLineDto {
  @IsString() @IsNotEmpty() productId: string;
  @IsOptional() @IsString() variantId?: string;
  @IsInt() @Min(0) @Max(MAX_INT) counted: number;
}

/** انبارگردانی: موجودی شمارش‌شده‌ی چند کالا یک‌جا ثبت می‌شود */
export class StockCountDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500)
  @ValidateNested({ each: true }) @Type(() => CountLineDto)
  lines: CountLineDto[];
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class UpdateItemCostDto {
  /** null = پاک کردن */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_INT) costPrice?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(100000) lowStockThreshold?: number | null;
}

export class MovementsQueryDto {
  @IsOptional() @IsString() productId?: string;
  @IsOptional() @IsIn(['INITIAL', 'SALE', 'SALE_CANCEL', 'PURCHASE', 'ADJUSTMENT', 'COUNT', 'DAMAGE']) type?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
}

export class ItemsQueryDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsIn(['all', 'low', 'out']) status?: 'all' | 'low' | 'out';
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
}

// ───────────── تأمین‌کننده و فاکتور خرید ─────────────

export class SupplierDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class UpdateSupplierDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PurchaseItemDto {
  @IsString() @IsNotEmpty() productId: string;
  @IsOptional() @IsString() variantId?: string;
  @IsInt() @Min(1) @Max(1_000_000) quantity: number;
  @IsInt() @Min(0) @Max(MAX_INT) unitCost: number;
}

export class CreatePurchaseDto {
  @IsOptional() @IsString() supplierId?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200)
  @ValidateNested({ each: true }) @Type(() => PurchaseItemDto)
  items: PurchaseItemDto[];
}

export class UpdatePurchaseDto {
  @IsOptional() @IsString() supplierId?: string;
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsDateString() dueDate?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200)
  @ValidateNested({ each: true }) @Type(() => PurchaseItemDto)
  items?: PurchaseItemDto[];
}

export class PurchasePaymentDto {
  @IsInt() @Min(1) @Max(MAX_INT) amount: number;
  @IsOptional() @IsDateString() paidAt?: string;
  @IsOptional() @IsString() @MaxLength(40) method?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class PurchasesQueryDto {
  @IsOptional() @IsIn(['DRAFT', 'RECEIVED', 'CANCELLED']) status?: string;
  @IsOptional() @IsString() supplierId?: string;
  /** 'true' = فقط فاکتورهای دارای مانده‌ی پرداخت‌نشده (رشته: تبدیل ضمنی Boolean('false') درست می‌شد) */
  @IsOptional() @IsIn(['true', 'false']) unpaid?: string;
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
}
