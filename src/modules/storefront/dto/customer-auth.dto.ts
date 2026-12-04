import {
  IsEmail,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CustomerRegisterDto {
  @IsEmail({}, { message: 'ایمیل معتبر نیست' })
  email: string;

  @IsString()
  @Matches(/^09\d{9}$/, { message: 'شماره موبایل معتبر نیست (مثال: 09123456789)' })
  phone: string;

  @IsString()
  @MinLength(6, { message: 'رمز عبور باید حداقل ۶ کاراکتر باشد' })
  password: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  fullName?: string;
}

export class CustomerLoginDto {
  @IsString()
  @Matches(/^09\d{9}$/, { message: 'شماره موبایل معتبر نیست' })
  phone: string;

  @IsString()
  @IsNotEmpty({ message: 'رمز عبور را وارد کنید' })
  password: string;
}

export class UpdateCustomerProfileDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80) fullName?: string;
  // رشته‌ی خالی = پاک‌کردن ایمیل؛ در غیر این‌صورت باید ایمیل معتبر باشد
  @IsOptional()
  @ValidateIf((o) => o.email !== '')
  @IsEmail({}, { message: 'ایمیل معتبر نیست' })
  email?: string;
  // آدرس ذخیره‌شده: { fullName, phone, address, postalCode }
  @IsOptional() @IsObject() address?: Record<string, unknown>;
}

export class CustomerGoogleLoginDto {
  @IsString()
  @IsNotEmpty()
  idToken: string;

  @IsOptional()
  @IsString()
  @Matches(/^09\d{9}$/, { message: 'شماره موبایل معتبر نیست (مثال: 09123456789)' })
  phone?: string;
}
