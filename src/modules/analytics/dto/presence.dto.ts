import { IsOptional, IsString, MaxLength } from 'class-validator';

/** ضربان حضور بازدیدکننده روی یک صفحه (هر ~۲۵ ثانیه تا وقتی تب دیده می‌شود) */
export class PresenceDto {
  @IsString()
  @MaxLength(300)
  path!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  visitorId?: string;
}
