import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/** ایمیل یا نام کاربری + رمز؛ برای فروشنده و سوپرادمین */
export class LoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  identifier: string;

  @IsNotEmpty()
  @IsString()
  password: string;
}

/** مرحله‌ی دوم ورود سوپرادمین: تأیید کد پیامکی */
export class LoginVerifyDto {
  @IsEmail()
  email: string;

  @IsString()
  @Length(6, 6, { message: 'کد تأیید باید ۶ رقم باشد' })
  code: string;
}

/** تکمیل اطلاعات ورود فروشنده پس از احراز مالکیت شماره با OTP */
export class CompleteCredentialsDto {
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{3,30}$/, {
    message: 'نام کاربری باید ۳ تا ۳۰ کاراکتر و شامل حروف انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد',
  })
  username: string;

  @IsString()
  @MinLength(8)
  @MaxLength(100)
  password: string;
}

/** ورود فروشنده با موبایل — مرحله‌ی ۱: ارسال کد */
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


/** ورود فروشنده با Google ID Token */
export class GoogleLoginDto {
  @IsString()
  @IsNotEmpty()
  idToken: string;
}

/** تأیید اتصال حساب گوگل فروشنده پس از احراز شماره موبایل */
export class GoogleLinkVerifyDto {
  @IsString()
  @Length(6, 6, { message: 'کد تأیید باید ۶ رقم باشد' })
  code: string;

  @IsString()
  @IsNotEmpty()
  idToken: string;
}
