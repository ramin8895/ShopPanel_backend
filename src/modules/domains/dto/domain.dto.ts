import { IsString, Matches } from 'class-validator';

export class AddDomainDto {
  @IsString()
  @Matches(/^(?!:\/\/)([a-zA-Z0-9-_]+\.)+[a-zA-Z]{2,}$/, {
    message: 'فرمت دامین معتبر نیست (مثال: myshop.com)',
  })
  domain: string;
}
