import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';

export class LoginDto {
  @IsEmail()
  email: string;

  @IsNotEmpty()
  @IsString()
  password: string;
}

/** مرحله‌ی دوم ورود با رمز: تأیید کد پیامکی (۲مرحله‌ای) */
export class LoginVerifyDto {
  @IsEmail()
  email: string;

  @IsString()
  @Length(6, 6, { message: 'کد تأیید باید ۶ رقم باشد' })
  code: string;
}

/** ورود/ثبت‌نام فروشنده با موبایل — مرحله‌ی ۱: ارسال کد */
export class PhoneStartDto {
  @IsString()
  @IsNotEmpty({ message: 'شماره موبایل الزامی است' })
  phone: string;
}

/** مرحله‌ی ۲: تأیید کد (برای حساب تازه، نام اختیاری) */
export class PhoneVerifyDto {
  @IsString()
  @IsNotEmpty({ message: 'شماره موبایل الزامی است' })
  phone: string;

  @IsString()
  @Length(6, 6, { message: 'کد تأیید باید ۶ رقم باشد' })
  code: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  fullName?: string;
}
