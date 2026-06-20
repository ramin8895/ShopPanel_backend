import { IsNotEmpty, IsOptional, IsString, Matches, MinLength } from 'class-validator';

export class CustomerRegisterDto {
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
