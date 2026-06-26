import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class NotifyStockDto {
  @IsOptional()
  @IsEmail({}, { message: 'ایمیل معتبر نیست' })
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;
}
