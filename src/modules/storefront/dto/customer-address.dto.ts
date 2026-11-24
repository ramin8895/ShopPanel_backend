import { IsBoolean, IsNumber, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * آدرس ذخیره‌شده‌ی مشتری. اعتبارسنجی دقیق (کدپستی، موبایل، مختصات داخل ایران)
 * در normalizeAddress انجام می‌شود؛ اینجا فقط نوع و سقف طول بررسی می‌شود.
 */
export class CustomerAddressDto {
  @IsOptional() @IsString() @MaxLength(40) title?: string;
  @IsString() @MaxLength(80) recipientName: string;
  @IsString() @MaxLength(20) recipientPhone: string;
  @IsString() @MaxLength(60) province: string;
  @IsString() @MaxLength(60) city: string;
  @IsString() @MaxLength(20) postalCode: string;
  @IsString() @MaxLength(600) address: string;
  @IsOptional() @IsNumber() lat?: number | null;
  @IsOptional() @IsNumber() lng?: number | null;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}
