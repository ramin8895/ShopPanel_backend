import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsDateString,
  MaxLength,
} from 'class-validator';

const POST_KINDS = ['POST', 'STORY', 'CAROUSEL'] as const;
// وضعیت‌هایی که کاربر می‌تواند ست کند (PUBLISHED فقط با mark-published)
const SETTABLE_STATUS = ['DRAFT', 'SCHEDULED'] as const;
const SNIPPET_KINDS = ['CAPTION', 'HASHTAG_SET'] as const;

export class CreateSocialPostDto {
  @IsOptional() @IsIn(POST_KINDS) kind?: (typeof POST_KINDS)[number];
  @IsOptional() @IsString() @MaxLength(2200) caption?: string;
  @IsOptional() @IsString() @MaxLength(1000) hashtags?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) images?: string[];
  @IsOptional() @IsString() productId?: string;
  @IsOptional() @IsDateString() scheduledAt?: string;
  @IsOptional() @IsIn(SETTABLE_STATUS)
  status?: (typeof SETTABLE_STATUS)[number];
}

export class UpdateSocialPostDto extends CreateSocialPostDto {}

export class CreateSnippetDto {
  @IsIn(SNIPPET_KINDS) kind!: (typeof SNIPPET_KINDS)[number];
  @IsString() @MaxLength(120) title!: string;
  @IsString() @MaxLength(2200) body!: string;
}
