import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  MinLength,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';

export class LoginDto {
  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  identifier?: string;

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

export class SellerRegisterStartDto {
  @IsString()
  @IsNotEmpty()
  phone: string;
}

export class SellerRegisterDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  fullName: string;

  @IsEmail()
  email: string;

  @IsString()
  @Length(3, 30)
  username: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;

  @IsString()
  @IsNotEmpty()
  phone: string;

  @IsString()
  @Length(6, 6)
  code: string;
}

export class SetCredentialsDto {
  @IsEmail()
  email: string;

  @IsString()
  @Length(3, 30)
  username: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;
}

export class GoogleLoginDto {
  @IsString()
  @IsNotEmpty()
  idToken: string;
}
