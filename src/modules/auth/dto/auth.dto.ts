import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل ۸ کاراکتر باشد' })
  password: string;

  @IsOptional()
  @IsString()
  fullName?: string;

  @IsString()
  @IsNotEmpty({ message: 'شماره موبایل الزامی است' })
  phone: string;

  // کد تأیید پیامکی (purpose = REGISTER)؛ فقط وقتی OTP فعال است لازم می‌شود
  @IsOptional()
  @IsString()
  @Length(6, 6, { message: 'کد تأیید باید ۶ رقم باشد' })
  code?: string;
}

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

/** درخواست ارسال کد یک‌بارمصرف */
export class RequestOtpDto {
  @IsString()
  @IsNotEmpty()
  phone: string;

  @IsIn(['LOGIN', 'REGISTER', 'RESET'])
  purpose: 'LOGIN' | 'REGISTER' | 'RESET';
}

/** ورود با کد یک‌بارمصرف */
export class LoginOtpDto {
  @IsString()
  @IsNotEmpty()
  phone: string;

  @IsString()
  @Length(6, 6, { message: 'کد تأیید باید ۶ رقم باشد' })
  code: string;
}

/** بازیابی رمز با کد یک‌بارمصرف */
export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  phone: string;

  @IsString()
  @Length(6, 6, { message: 'کد تأیید باید ۶ رقم باشد' })
  code: string;

  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل ۸ کاراکتر باشد' })
  newPassword: string;
}
