import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export const CAMPAIGN_SCOPES = ['ALL', 'CATEGORIES', 'BRANDS', 'PRODUCTS'] as const;

export class CreateCampaignDto {
  @IsString() @IsNotEmpty() @MaxLength(80) name: string;
  @IsOptional() @IsString() @MaxLength(24) label?: string;
  @IsIn(CAMPAIGN_SCOPES as unknown as string[]) scope: (typeof CAMPAIGN_SCOPES)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) categoryIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) brandIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsString({ each: true }) productIds?: string[];
  @IsIn(['PERCENT', 'FIXED']) discountType: 'PERCENT' | 'FIXED';
  @IsNumber() @Min(1) value: number;
  @IsOptional() @IsNumber() @Min(0) maxDiscount?: number | null;
  @IsDateString() startsAt: string;
  @IsDateString() endsAt: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() skipDiscounted?: boolean;
  @IsOptional() @IsBoolean() allowCoupons?: boolean;
  @IsOptional() @IsBoolean() showCountdown?: boolean;
  @IsOptional() @IsString() @MaxLength(300) bannerImageUrl?: string | null;
}

export class UpdateCampaignDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(24) label?: string;
  @IsOptional() @IsIn(CAMPAIGN_SCOPES as unknown as string[]) scope?: (typeof CAMPAIGN_SCOPES)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) categoryIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) brandIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @IsString({ each: true }) productIds?: string[];
  @IsOptional() @IsIn(['PERCENT', 'FIXED']) discountType?: 'PERCENT' | 'FIXED';
  @IsOptional() @IsNumber() @Min(1) value?: number;
  @IsOptional() @IsNumber() @Min(0) maxDiscount?: number | null;
  @IsOptional() @IsDateString() startsAt?: string;
  @IsOptional() @IsDateString() endsAt?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() skipDiscounted?: boolean;
  @IsOptional() @IsBoolean() allowCoupons?: boolean;
  @IsOptional() @IsBoolean() showCountdown?: boolean;
  @IsOptional() @IsString() @MaxLength(300) bannerImageUrl?: string | null;
}
