import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

const SECTION_TYPES = [
  'STORIES',
  'AMAZING',
  'BANNER_GRID',
  'BRAND_STRIP',
  'CATEGORY_BOXES',
  'BEST_SELLERS',
] as const;

export class CreateHomeSectionDto {
  @IsIn(SECTION_TYPES) type!: (typeof SECTION_TYPES)[number];
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  // null/غایب = صفحه‌ی اصلی؛ مقداردار = صفحه‌ی همان دسته‌بندی
  @IsOptional() @IsString() categoryId?: string;
}

export class UpdateHomeSectionDto {
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
}

export class CreateSectionItemDto {
  @IsOptional() @IsString() imageUrl?: string;
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsOptional() @IsString() @MaxLength(200) subtitle?: string;
  @IsOptional() @IsString() @MaxLength(500) link?: string;
  @IsOptional() @IsInt() sortOrder?: number;
}

export class ReorderDto {
  @IsArray() @IsString({ each: true }) ids!: string[];
}
