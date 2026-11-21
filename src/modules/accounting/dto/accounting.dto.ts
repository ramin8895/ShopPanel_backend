import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const EXPENSE_CATEGORIES = ['RENT', 'SALARY', 'ADS', 'SHIPPING', 'UTILITIES', 'SOFTWARE', 'TAX', 'OTHER'] as const;

export class RangeQueryDto {
  /** ISO (مثلاً 2026-11-01). پیش‌فرض: ۳۰ روز اخیر */
  @IsOptional() @IsDateString() from?: string;
  /** پایان بازه (شامل همان روز اگر فقط تاریخ باشد) */
  @IsOptional() @IsDateString() to?: string;
}

export class TopProductsQueryDto extends RangeQueryDto {
  @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
}

export class CreateExpenseDto {
  @IsString() @IsNotEmpty() @MaxLength(150) title: string;
  @IsInt() @Min(1) @Max(2_000_000_000) amount: number;
  @IsOptional() @IsIn(EXPENSE_CATEGORIES as unknown as string[]) category?: (typeof EXPENSE_CATEGORIES)[number];
  @IsDateString() date: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class UpdateExpenseDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(150) title?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) amount?: number;
  @IsOptional() @IsIn(EXPENSE_CATEGORIES as unknown as string[]) category?: (typeof EXPENSE_CATEGORIES)[number];
  @IsOptional() @IsDateString() date?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ExpensesQueryDto extends RangeQueryDto {
  @IsOptional() @IsIn(EXPENSE_CATEGORIES as unknown as string[]) category?: string;
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) limit?: number;
}
