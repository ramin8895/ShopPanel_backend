import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  SAFE_LINK_RE,
  SLIDE_TEXT_POSITIONS,
  SLIDE_TEXT_TONES,
} from '../../../common/utils/slider-settings';

const LINK_MSG = 'لینک باید با / یا # یا http(s):// شروع شود';

/**
 * فیلدهای مشترک ایجاد و ویرایش.
 * IsOptional هم undefined و هم null را می‌پذیرد؛ پنل برای پاک‌کردن یک فیلد null می‌فرستد
 * (قبلاً مقدار خالی حذف می‌شد و عنوان/لینک قبلی هیچ‌وقت پاک نمی‌شد).
 */
class SlideBaseDto {
  @IsOptional() @IsString() @MaxLength(500) mobileImageUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(160) altText?: string | null;

  @IsOptional() @IsString() @MaxLength(120) title?: string | null;
  @IsOptional() @IsString() @MaxLength(250) subtitle?: string | null;
  @IsOptional() @IsString() @MaxLength(500) @Matches(SAFE_LINK_RE, { message: LINK_MSG })
  link?: string | null;
  @IsOptional() @IsString() @MaxLength(60) ctaText?: string | null;
  @IsOptional() @IsBoolean() openInNewTab?: boolean;

  @IsOptional() @IsIn(SLIDE_TEXT_POSITIONS as unknown as string[]) textPosition?: string;
  @IsOptional() @IsIn(SLIDE_TEXT_TONES as unknown as string[]) textTone?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) overlay?: number;

  @IsOptional() @IsDateString() startsAt?: string | null;
  @IsOptional() @IsDateString() endsAt?: string | null;

  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}

export class CreateSlideDto extends SlideBaseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  imageUrl: string;
}

export class UpdateSlideDto extends SlideBaseDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(500) imageUrl?: string;
}

export class ReorderSlidesDto {
  @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) ids!: string[];
}
