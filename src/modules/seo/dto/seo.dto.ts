import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class SeoSettingsDto {
  @IsOptional() @IsString() @MaxLength(300) productTitleTemplate?: string;
  @IsOptional() @IsString() @MaxLength(300) productDescTemplate?: string;
  @IsOptional() @IsString() @MaxLength(300) categoryTitleTemplate?: string;
  @IsOptional() @IsString() @MaxLength(300) categoryDescTemplate?: string;
  @IsOptional() @IsString() @MaxLength(300) blogTitleTemplate?: string;
  @IsOptional() @IsString() @MaxLength(4000) robotsExtra?: string;
  @IsOptional() @IsBoolean() noindexFilters?: boolean;
  @IsOptional() @IsBoolean() autoRedirectOnSlugChange?: boolean;
  @IsOptional() @IsBoolean() redirectDeletedToCategory?: boolean;
}

export class TrackingSettingsDto {
  @IsOptional() @IsString() @MaxLength(20) gaMeasurementId?: string;
  @IsOptional() @IsString() @MaxLength(20) gtmContainerId?: string;
  @IsOptional() @IsString() @MaxLength(20) googleAdsId?: string;
  @IsOptional() @IsString() @MaxLength(40) adsPurchaseLabel?: string;
  @IsOptional() @IsString() @MaxLength(40) adsAddToCartLabel?: string;
  @IsOptional() @IsBoolean() enhancedConversions?: boolean;
}

export class RedirectDto {
  @IsString() @MaxLength(1000) from: string;
  @IsString() @MaxLength(1000) to: string;
  @IsOptional() @IsIn([301, 302]) code?: number;
}

export class ImportRedirectsDto {
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => RedirectDto)
  rows: RedirectDto[];
}

export class PathDto {
  @IsString() @MaxLength(500) path: string;
}
