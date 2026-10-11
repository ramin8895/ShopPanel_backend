import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export const ANNOUNCEMENT_LEVELS = ['INFO', 'UPDATE', 'WARNING', 'MAINTENANCE'] as const;
export const SMS_AUDIENCES = ['ALL', 'ACTIVE', 'SUBSCRIBED'] as const;

export class CreateAnnouncementDto {
  @IsString()
  @MinLength(3, { message: 'عنوان خیلی کوتاه است' })
  @MaxLength(150, { message: 'عنوان حداکثر ۱۵۰ کاراکتر' })
  title: string;

  @IsString()
  @MinLength(3, { message: 'متن اطلاعیه خالی است' })
  @MaxLength(10000)
  body: string;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_LEVELS as unknown as string[])
  level?: (typeof ANNOUNCEMENT_LEVELS)[number];

  @IsOptional() @IsBoolean() pinned?: boolean;

  /** true = همین الان منتشر شود */
  @IsOptional() @IsBoolean() publish?: boolean;

  @IsOptional()
  @ValidateIf((o) => o.linkUrl !== null && o.linkUrl !== '')
  @Matches(/^(\/[\w\-./?=&%#]*|https:\/\/\S+)$/, { message: 'لینک باید با / یا https:// شروع شود' })
  @MaxLength(500)
  linkUrl?: string | null;

  @IsOptional() @IsString() @MaxLength(40) linkLabel?: string | null;
}

export class UpdateAnnouncementDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(150) title?: string;
  @IsOptional() @IsString() @MinLength(3) @MaxLength(10000) body?: string;
  @IsOptional() @IsIn(ANNOUNCEMENT_LEVELS as unknown as string[]) level?: (typeof ANNOUNCEMENT_LEVELS)[number];
  @IsOptional() @IsBoolean() pinned?: boolean;
  /** true = انتشار، false = برگشت به پیش‌نویس */
  @IsOptional() @IsBoolean() published?: boolean;

  @IsOptional()
  @ValidateIf((o) => o.linkUrl !== null && o.linkUrl !== '')
  @Matches(/^(\/[\w\-./?=&%#]*|https:\/\/\S+)$/, { message: 'لینک باید با / یا https:// شروع شود' })
  @MaxLength(500)
  linkUrl?: string | null;

  @IsOptional() @IsString() @MaxLength(40) linkLabel?: string | null;
}

export class AnnouncementSmsDto {
  /** گیرنده‌ها: همه / فروشگاه‌های فعال / دارای اشتراک فعال */
  @IsIn(SMS_AUDIENCES as unknown as string[])
  audience: (typeof SMS_AUDIENCES)[number];

  /** متن دلخواه؛ خالی = عنوان اطلاعیه + لینک پنل. متغیرها: {store} {name} */
  @IsOptional() @IsString() @MaxLength(600) text?: string;

  /** فقط پیش‌نمایش (تعداد گیرنده و بخش) — چیزی ارسال نمی‌شود */
  @IsOptional() @IsBoolean() dryRun?: boolean;

  /** ارسال دوباره وقتی قبلاً پیامک شده */
  @IsOptional() @IsBoolean() force?: boolean;
}
