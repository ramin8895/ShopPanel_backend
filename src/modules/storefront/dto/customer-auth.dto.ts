import {
  IsEmail, IsNotEmpty, IsObject, IsOptional, IsString, Matches,
  MaxLength, MinLength, ValidateIf,
} from 'class-validator';

export class CustomerRegisterDto {
  @IsString()
  @Matches(/^09\d{9}$/, { message: 'شماره موبایل معتبر نیست (مثال: 09123456789)' })
  phone: string;

  @IsString()
  @MinLength(6, { message: 'رمز عبور باید حداقل ۶ کاراکتر باشد' })
  password: string;

  @IsOptional()
  @IsEmail({}, { message: 'ایمیل معتبر نیست' })
  email?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9_.-]{3,30}$/, { message: 'نام کاربری باید ۳ تا ۳۰ نویسه و شامل حروف انگلیسی یا عدد باشد' })
  username?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  fullName?: string;
}

export class CustomerLoginDto {
  @IsString()
  @IsNotEmpty({ message: 'ایمیل یا نام کاربری را وارد کنید' })
  identifier: string;

  @IsString()
  @IsNotEmpty({ message: 'رمز عبور را وارد کنید' })
  password: string;
}

export class CustomerSmsStartDto {
  @IsString()
  @Matches(/^09\d{9}$/, { message: 'شماره موبایل معتبر نیست' })
  phone: string;
}

export class CustomerSmsVerifyDto extends CustomerSmsStartDto {
  @IsString()
  @Matches(/^\d{6}$/, { message: 'کد تأیید باید ۶ رقم باشد' })
  code: string;
}

export class UpdateCustomerProfileDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80) fullName?: string;
  @IsOptional()
  @ValidateIf((o) => o.email !== '')
  @IsEmail({}, { message: 'ایمیل معتبر نیست' })
  email?: string;
  @IsOptional() @IsObject() address?: Record<string, unknown>;
}
