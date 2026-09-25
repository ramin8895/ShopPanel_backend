import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ChatStatus } from '@prisma/client';

export const MESSAGE_MAX = 2000;

/** فاصله‌های اضافه را می‌بُرد؛ رشته‌ی خالی را undefined می‌کند */
const trimOrUndefined = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  return t.length ? t : undefined;
};

/** ارقام فارسی/عربی را لاتین می‌کند تا 09xx نوشته‌شده با کیبورد فارسی رد نشود */
const normalizeDigits = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const t = value
    .trim()
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  return t.length ? t : undefined;
};

class MessageBody {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'متن پیام خالی است' })
  @IsNotEmpty({ message: 'متن پیام خالی است' })
  @MaxLength(MESSAGE_MAX, { message: `پیام حداکثر ${MESSAGE_MAX} کاراکتر است` })
  body: string;
}

// ───────────── استورفرانت ─────────────

export class StartChatDto extends MessageBody {
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MaxLength(60)
  guestName?: string;

  @IsOptional()
  @Transform(normalizeDigits)
  @Matches(/^09\d{9}$/, {
    message: 'شماره موبایل معتبر نیست (مثال: 09123456789)',
  })
  guestPhone?: string;

  /** مسیر صفحه‌ای که مشتری از آن پیام داده؛ فقط path، بدون دامنه */
  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MaxLength(300)
  @Matches(/^\//, { message: 'pagePath نامعتبر است' })
  pagePath?: string;
}

export class SendChatMessageDto extends MessageBody {}

export class MessagesQueryDto {
  @IsOptional() @IsUUID() before?: string;
  @IsOptional() @IsUUID() after?: string;
}

// ───────────── پنل فروشنده ─────────────

export class SellerSendMessageDto extends MessageBody {}

export class UpdateConversationDto {
  @IsEnum(ChatStatus)
  status: ChatStatus;
}

export class ListConversationsDto {
  @IsOptional() @IsIn(['OPEN', 'CLOSED']) status?: ChatStatus;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  unread?: boolean;

  @IsOptional()
  @Transform(trimOrUndefined)
  @IsString()
  @MaxLength(60)
  q?: string;

  @IsOptional() @IsUUID() cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  take?: number;
}

export class UpdateChatSettingsDto {
  @IsOptional() @IsBoolean() chatEnabled?: boolean;

  /** رشته‌ی خالی یا null = برگشت به پیام پیش‌فرض */
  @IsOptional()
  @ValidateIf((o) => o.chatGreeting !== null)
  @IsString()
  @MaxLength(300)
  chatGreeting?: string | null;
}
