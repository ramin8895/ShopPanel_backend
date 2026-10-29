import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/** بازدید یک صفحه از ویترین (ارسال از مرورگر). همه‌ی مقادیر در سرور دوباره پاک‌سازی می‌شوند. */
export class TrackViewDto {
  @IsString()
  @MaxLength(300)
  path!: string;

  /** document.referrer (فقط در صفحه‌ی ورود نشست) */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  referrer?: string;

  /** فقط utm_* و gclid از کوئری صفحه */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  qs?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  visitorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  sessionId?: string;

  @IsOptional()
  @IsBoolean()
  entry?: boolean;
}
