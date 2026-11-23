import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PLAN_SLUGS, PlanSlug } from '../../plans/plans.config';

const SUBDOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const SUBDOMAIN_MSG =
  'ساب‌دامین فقط می‌تواند شامل حروف کوچک انگلیسی، عدد و خط تیره باشد';

// ───────────── بخش‌های فرم ساخت فروشگاه ─────────────

/** مالک فروشگاه: یا کاربر موجود (userId) یا ساخت کاربر جدید */
export class OwnerInputDto {
  @IsIn(['new', 'existing'])
  mode: 'new' | 'existing';

  @ValidateIf((o) => o.mode === 'existing')
  @IsString()
  @IsNotEmpty({ message: 'کاربر مالک را انتخاب کنید' })
  userId?: string;

  @ValidateIf((o) => o.mode === 'new')
  @IsString()
  @IsNotEmpty({ message: 'نام مالک الزامی است' })
  @MaxLength(100)
  fullName?: string;

  @ValidateIf((o) => o.mode === 'new')
  @IsString()
  @IsNotEmpty({ message: 'شماره موبایل مالک الزامی است' })
  phone?: string;

  /** خالی = ایمیل جایگزین از روی شماره ساخته می‌شود */
  @IsOptional()
  @ValidateIf((o) => !!o.email)
  @IsEmail({}, { message: 'ایمیل معتبر نیست' })
  email?: string;

  /** خالی = رمز تصادفی ساخته و یک‌بار در پاسخ برگردانده می‌شود */
  @IsOptional()
  @ValidateIf((o) => !!o.password)
  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل ۸ کاراکتر باشد' })
  password?: string;
}

export class StoreInputDto {
  @IsString()
  @IsNotEmpty({ message: 'نام فروشگاه الزامی است' })
  @MaxLength(100)
  name: string;

  @IsString()
  @MinLength(3, { message: 'ساب‌دامین حداقل ۳ کاراکتر است' })
  @MaxLength(40)
  @Matches(SUBDOMAIN_RE, { message: SUBDOMAIN_MSG })
  subdomain: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'PENDING', 'SUSPENDED'])
  status?: 'ACTIVE' | 'PENDING' | 'SUSPENDED';

  @IsOptional()
  @IsString()
  logoUrl?: string;

  /** با normalizeThemeSettings پاک‌سازی می‌شود */
  @IsOptional()
  @IsObject()
  themeSettings?: Record<string, any>;
}

/** زیرمجموعه‌ای از StoreSettings که ادمین هنگام ساخت/ویرایش پر می‌کند */
export class StoreSettingsInputDto {
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(100) instagram?: string;
  @IsOptional() @IsString() @MaxLength(100) telegram?: string;
  @IsOptional() @IsString() @MaxLength(30) whatsapp?: string;
  /** ایمیل تماس فروشگاه (نمایش در فوتر)؛ خالی = پاک‌کردن */
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsOptional() @IsString() @MaxLength(120) metaTitle?: string;
  @IsOptional() @IsString() @MaxLength(320) metaDescription?: string;
  @IsOptional() @IsString() @MaxLength(300) announcement?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) taxPercent?: number;
  @IsOptional() @IsBoolean() reviewsNeedApproval?: boolean;
  @IsOptional() @IsBoolean() chatEnabled?: boolean;
  @IsOptional() @IsString() @MaxLength(300) chatGreeting?: string;
  @IsOptional() @IsBoolean() loyaltyEnabled?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(100) loyaltyPercent?: number;
  @IsOptional() @IsBoolean() orderSmsEnabled?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3, { message: 'حداکثر ۳ شماره برای اعلان سفارش مجاز است' })
  @IsString({ each: true })
  orderSmsPhones?: string[];
}

export class ShippingInputDto {
  @IsString()
  @IsNotEmpty({ message: 'نام روش ارسال الزامی است' })
  @MaxLength(100)
  name: string;

  @IsOptional() @IsIn(['FLAT', 'FREE_ABOVE']) type?: 'FLAT' | 'FREE_ABOVE';
  @IsOptional() @IsNumber() @Min(0) cost?: number;
  @IsOptional() @IsNumber() @Min(0) freeAbove?: number | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}

export class UpdateShippingInputDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) name?: string;
  @IsOptional() @IsIn(['FLAT', 'FREE_ABOVE']) type?: 'FLAT' | 'FREE_ABOVE';
  @IsOptional() @IsNumber() @Min(0) cost?: number;
  @IsOptional() @IsNumber() @Min(0) freeAbove?: number | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}

export class PaymentInputDto {
  @IsOptional() @IsString() gateway?: string;
  @IsOptional() @IsString() @MaxLength(100) merchantId?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() testMode?: boolean;
  /** درگاه پیش‌فرض در صفحه‌ی پرداخت (فقط یکی؛ باید فعال باشد) */
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(99) sortOrder?: number;
}

export class SubscriptionInputDto {
  /** trial = ۱۴ روز آزمایشی (TRIAL_DAYS) | months = اشتراک پولی/هدیه | none = بدون اشتراک */
  @IsIn(['trial', 'months', 'none'])
  mode: 'trial' | 'months' | 'none';

  @ValidateIf((o) => o.mode === 'months')
  @IsInt()
  @IsIn([1, 3, 6, 12])
  months?: number;

  /** مبلغ دریافتی خارج از درگاه (تومان)؛ اگر > 0 باشد در درآمد ثبت می‌شود */
  @IsOptional()
  @IsNumber()
  @Min(0)
  paidAmount?: number;

  /** پلن اشتراک؛ پیش‌فرض: تریال → رشد، اشتراک ماهانه → شروع */
  @IsOptional()
  @IsIn(PLAN_SLUGS as unknown as string[], { message: 'پلن نامعتبر است' })
  plan?: PlanSlug;
}

export class NotifyInputDto {
  /** پیامک خوش‌آمد به مالک */
  @IsOptional() @IsBoolean() welcomeSms?: boolean;
  /** رمز عبور هم داخل پیامک باشد؟ (پیش‌فرض خیر) */
  @IsOptional() @IsBoolean() includePassword?: boolean;
}

export class CreateStoreDto {
  @ValidateNested() @Type(() => OwnerInputDto) owner: OwnerInputDto;
  @ValidateNested() @Type(() => StoreInputDto) store: StoreInputDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => StoreSettingsInputDto)
  settings?: StoreSettingsInputDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ShippingInputDto)
  shipping?: ShippingInputDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => PaymentInputDto)
  payment?: PaymentInputDto;

  @ValidateNested()
  @Type(() => SubscriptionInputDto)
  subscription: SubscriptionInputDto;

  /** ساخت صفحات پایه (درباره ما، تماس، قوانین، سوالات متداول) */
  @IsOptional() @IsBoolean() starterPages?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => NotifyInputDto)
  notify?: NotifyInputDto;

  /** یادداشت داخلی ادمین (در تاریخچه‌ی فروشگاه ثبت می‌شود) */
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}

// ───────────── ویرایش‌ها ─────────────

export class UpdateStoreDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100) name?: string;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(40)
  @Matches(SUBDOMAIN_RE, { message: SUBDOMAIN_MSG })
  subdomain?: string;

  /** رشته‌ی خالی = حذف لوگو */
  @IsOptional() @IsString() logoUrl?: string;
  @IsOptional() @IsObject() themeSettings?: Record<string, any>;

  /** انتقال مالکیت به کاربر دیگر */
  @IsOptional() @IsString() ownerId?: string;
}

export class UpdateSubscriptionDto {
  @IsOptional()
  @IsDateString({}, { message: 'تاریخ انقضا معتبر نیست' })
  expiresAt?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'EXPIRED', 'CANCELLED'])
  status?: 'ACTIVE' | 'EXPIRED' | 'CANCELLED';

  /** تغییر پلن بدون تغییر تاریخ‌ها */
  @IsOptional()
  @IsIn(PLAN_SLUGS as unknown as string[], { message: 'پلن نامعتبر است' })
  plan?: PlanSlug;
}

export class GrantSubscriptionDto {
  @IsInt()
  @IsIn([1, 3, 6, 12])
  months: number;

  /** پلن؛ اگر نیاید پلن فعلی می‌ماند. پلن متفاوت: باقی‌مانده‌ی دوره به نسبت قیمت تبدیل می‌شود */
  @IsOptional()
  @IsIn(PLAN_SLUGS as unknown as string[], { message: 'پلن نامعتبر است' })
  plan?: PlanSlug;

  @IsOptional() @IsNumber() @Min(0) paidAmount?: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class CreateNoteDto {
  @IsString()
  @IsNotEmpty({ message: 'متن یادداشت خالی است' })
  @MaxLength(2000)
  text: string;
}

export class CreateUserDto {
  @IsString() @IsNotEmpty({ message: 'نام الزامی است' }) @MaxLength(100) fullName: string;
  @IsString() @IsNotEmpty({ message: 'شماره موبایل الزامی است' }) phone: string;

  @IsOptional()
  @ValidateIf((o) => !!o.email)
  @IsEmail({}, { message: 'ایمیل معتبر نیست' })
  email?: string;

  @IsOptional()
  @ValidateIf((o) => !!o.password)
  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل ۸ کاراکتر باشد' })
  password?: string;
}

export class UpdateUserDto {
  @IsOptional() @IsString() @MaxLength(100) fullName?: string;
  @IsOptional() @IsString() phone?: string;

  @IsOptional()
  @ValidateIf((o) => !!o.email)
  @IsEmail({}, { message: 'ایمیل معتبر نیست' })
  email?: string;
}

export class ResetPasswordDto {
  /** خالی = رمز تصادفی */
  @IsOptional()
  @ValidateIf((o) => !!o.password)
  @IsString()
  @MinLength(8, { message: 'رمز عبور باید حداقل ۸ کاراکتر باشد' })
  password?: string;

  /** رمز جدید با پیامک برای کاربر فرستاده شود؟ */
  @IsOptional() @IsBoolean() sendSms?: boolean;
}

/** دوره‌ی آزمایشی ۱۴ روزه برای فروشگاه‌های انتخاب‌شده (دستی، از پنل ادمین) */
export class BulkTrialDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  ids: string[];

  /** پیامک «فروشگاهت فعال شد و ۱۴ روز رایگان داری» به مالک */
  @IsOptional() @IsBoolean() notify?: boolean;

  /** فروشگاه‌های «در انتظار» همزمان فعال شوند (معلق‌ها دست نمی‌خورند) */
  @IsOptional() @IsBoolean() activatePending?: boolean;
}

export class BulkStatusDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  ids: string[];

  @IsIn(['ACTIVE', 'SUSPENDED'])
  status: 'ACTIVE' | 'SUSPENDED';
}
