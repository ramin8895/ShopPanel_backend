import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** مشخصات خریدار — اعتبارسنجی دقیق (کد ملی، کدپستی، …) در cleanBuyer */
export class InvoiceBuyerDto {
  @IsIn(['INDIVIDUAL', 'COMPANY']) type: 'INDIVIDUAL' | 'COMPANY';
  @IsString() @MaxLength(150) name: string;
  @IsOptional() @IsString() @MaxLength(20) nationalCode?: string;
  @IsOptional() @IsString() @MaxLength(20) nationalId?: string;
  @IsOptional() @IsString() @MaxLength(20) economicCode?: string;
  @IsOptional() @IsString() @MaxLength(30) registrationNumber?: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @IsString() @MaxLength(20) postalCode: string;
  @IsString() @MaxLength(400) address: string;
  @IsOptional() @IsString() @MaxLength(60) province?: string;
  @IsOptional() @IsString() @MaxLength(60) city?: string;
}

export class InvoiceSettingsDto {
  @IsOptional() @IsBoolean() formalEnabled?: boolean;
  @IsOptional() @IsBoolean() informalEnabled?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(365) requestWindowDays?: number;
  @IsOptional() @IsBoolean() autoIssue?: boolean;
  @IsOptional() @IsIn(['INDIVIDUAL', 'COMPANY']) sellerType?: 'INDIVIDUAL' | 'COMPANY';
  @IsOptional() @IsString() @MaxLength(150) legalName?: string;
  @IsOptional() @IsString() @MaxLength(20) economicCode?: string;
  @IsOptional() @IsString() @MaxLength(20) nationalId?: string;
  @IsOptional() @IsString() @MaxLength(30) registrationNumber?: string;
  @IsOptional() @IsString() @MaxLength(400) address?: string;
  @IsOptional() @IsString() @MaxLength(20) postalCode?: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @IsOptional() @IsString() @MaxLength(300) sealImageUrl?: string;
  @IsOptional() @IsString() @MaxLength(12) numberPrefix?: string;
  @IsOptional() @IsInt() @Min(1) @Max(99_999_999) startNumber?: number;
  @IsOptional() @IsIn(['RIAL', 'TOMAN']) currency?: 'RIAL' | 'TOMAN';
  @IsOptional() @IsString() @MaxLength(500) footerNote?: string;
}

export class IssueInvoiceDto {
  /** خالی = همان مشخصاتی که مشتری درخواست داده */
  @IsOptional() @IsObject() buyer?: InvoiceBuyerDto;
}

export class CancelInvoiceDto {
  @IsString() @MaxLength(300) reason: string;
}

export class ReissueInvoiceDto {
  @IsOptional() @IsObject() buyer?: InvoiceBuyerDto;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
