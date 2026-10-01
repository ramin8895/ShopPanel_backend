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
  MaxLength,
} from 'class-validator';

export class BlogPostDto {
  @IsString() @IsNotEmpty() @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(200) slug?: string;
  @IsOptional() @IsString() @MaxLength(500) excerpt?: string;
  @IsOptional() @IsString() @MaxLength(200_000) content?: string;
  @IsOptional() @IsString() @MaxLength(300) coverImageUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(80) authorName?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() categoryId?: string | null;
  @IsOptional() @IsIn(['DRAFT', 'SCHEDULED', 'PUBLISHED']) status?: 'DRAFT' | 'SCHEDULED' | 'PUBLISHED';
  @IsOptional() @IsDateString() publishedAt?: string | null;
  @IsOptional() @IsString() @MaxLength(120) metaTitle?: string;
  @IsOptional() @IsString() @MaxLength(320) metaDescription?: string;
  @IsOptional() @IsString() @MaxLength(80) focusKeyword?: string;
  @IsOptional() @IsBoolean() noindex?: boolean;
}

export class UpdateBlogPostDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(200) slug?: string;
  @IsOptional() @IsString() @MaxLength(500) excerpt?: string;
  @IsOptional() @IsString() @MaxLength(200_000) content?: string;
  @IsOptional() @IsString() @MaxLength(300) coverImageUrl?: string | null;
  @IsOptional() @IsString() @MaxLength(80) authorName?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) tags?: string[];
  @IsOptional() @IsString() categoryId?: string | null;
  @IsOptional() @IsIn(['DRAFT', 'SCHEDULED', 'PUBLISHED']) status?: 'DRAFT' | 'SCHEDULED' | 'PUBLISHED';
  @IsOptional() @IsDateString() publishedAt?: string | null;
  @IsOptional() @IsString() @MaxLength(120) metaTitle?: string;
  @IsOptional() @IsString() @MaxLength(320) metaDescription?: string;
  @IsOptional() @IsString() @MaxLength(80) focusKeyword?: string;
  @IsOptional() @IsBoolean() noindex?: boolean;
}

export class BlogCategoryDto {
  @IsString() @IsNotEmpty() @MaxLength(80) name: string;
  @IsOptional() @IsString() @MaxLength(120) slug?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(120) metaTitle?: string;
  @IsOptional() @IsString() @MaxLength(320) metaDescription?: string;
  @IsOptional() @IsInt() sortOrder?: number;
}
