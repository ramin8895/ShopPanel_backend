import { IsOptional, IsString, Length, Matches } from 'class-validator';

export class LumiereSmsDto {
  @Matches(/^09\d{9}$/, { message: 'شماره موبایل معتبر نیست.' })
  to: string;

  @IsString()
  @Length(1, 400)
  text: string;

  /** کد یک‌بارمصرف؛ اگر باشد و الگو تنظیم باشد، با الگو ارسال می‌شود */
  @IsOptional()
  @Matches(/^\d{4,8}$/)
  code?: string;
}
