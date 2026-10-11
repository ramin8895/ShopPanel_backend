import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const TICKET_CATEGORIES = ['BUG', 'BILLING', 'QUESTION', 'FEATURE', 'OTHER'] as const;
export const TICKET_PRIORITIES = ['NORMAL', 'URGENT'] as const;
export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'RESOLVED'] as const;

/** فقط فایل‌هایی که از /uploads/image خودمان آمده‌اند */
const UPLOAD_URL = /^(\/uploads\/|https:\/\/)[\w\-./%]+$/;

export class CreateTicketDto {
  @IsString()
  @MinLength(3, { message: 'موضوع تیکت خیلی کوتاه است' })
  @MaxLength(150, { message: 'موضوع تیکت حداکثر ۱۵۰ کاراکتر' })
  subject: string;

  @IsIn(TICKET_CATEGORIES as unknown as string[], { message: 'دسته‌ی تیکت نامعتبر است' })
  category: (typeof TICKET_CATEGORIES)[number];

  @IsOptional()
  @IsIn(TICKET_PRIORITIES as unknown as string[])
  priority?: (typeof TICKET_PRIORITIES)[number];

  @IsString()
  @MinLength(5, { message: 'توضیح مشکل را کامل‌تر بنویسید' })
  @MaxLength(5000, { message: 'متن حداکثر ۵۰۰۰ کاراکتر' })
  body: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5, { message: 'حداکثر ۵ تصویر' })
  @IsString({ each: true })
  @Matches(UPLOAD_URL, { each: true, message: 'آدرس پیوست نامعتبر است' })
  attachments?: string[];
}

export class ReplyTicketDto {
  @IsString()
  @MinLength(1, { message: 'متن پیام خالی است' })
  @MaxLength(5000, { message: 'متن حداکثر ۵۰۰۰ کاراکتر' })
  body: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5, { message: 'حداکثر ۵ تصویر' })
  @IsString({ each: true })
  @Matches(UPLOAD_URL, { each: true, message: 'آدرس پیوست نامعتبر است' })
  attachments?: string[];
}

export class AdminReplyTicketDto extends ReplyTicketDto {
  /** پیامک «پاسخ تیکت ثبت شد» به مالک فروشگاه */
  @IsOptional()
  @IsBoolean()
  notifySms?: boolean;

  /** وضعیت بعد از پاسخ؛ پیش‌فرض IN_PROGRESS */
  @IsOptional()
  @IsIn(TICKET_STATUSES as unknown as string[])
  status?: (typeof TICKET_STATUSES)[number];
}

export class AdminUpdateTicketDto {
  @IsOptional()
  @IsIn(TICKET_STATUSES as unknown as string[])
  status?: (typeof TICKET_STATUSES)[number];

  @IsOptional()
  @IsIn(TICKET_PRIORITIES as unknown as string[])
  priority?: (typeof TICKET_PRIORITIES)[number];

  @IsOptional()
  @IsIn(TICKET_CATEGORIES as unknown as string[])
  category?: (typeof TICKET_CATEGORIES)[number];
}

export class ListTicketsQuery {
  @IsOptional() @IsIn([...TICKET_STATUSES, 'ACTIVE']) status?: string;
  @IsOptional() @IsIn(['ASSISTANT', 'SELLER']) source?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() tenantId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}
