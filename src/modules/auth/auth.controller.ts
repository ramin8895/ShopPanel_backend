import { Body, Controller, Get, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsNotEmpty, IsString } from 'class-validator';
import { AuthService } from './auth.service';
import { ImpersonationService } from './impersonation.service';
import { LoginDto, LoginVerifyDto, PhoneStartDto, PhoneVerifyDto, SellerRegisterDto, SellerRegisterStartDto, SetCredentialsDto, GoogleLoginDto } from './dto/auth.dto';
import {
  Public,
  NoImpersonation,
} from '../../common/decorators/auth.decorators';
import {
  CurrentUser,
  AuthUser,
} from '../../common/decorators/current-user.decorator';

// سقف‌های نرخ. یادآوری: این سقف‌ها بر اساس IP اند و nginx هم لایه‌ی جلوترش
// است (deploy/nginx/conf.d/nexcart-limits.conf). سقف بر اساس *شماره* داخل
// OtpService است، چون IP قابل چرخاندن است ولی هر پیامک پول خرج می‌کند.
const LOGIN_LIMIT = { default: { limit: 10, ttl: 600_000 } }; // ۱۰ در ۱۰ دقیقه
// شروع ورود با موبایل: کمی بازتر از OTP_LIMIT تا اشتباه‌تایپی/ارسال دوباره قفل نکند
// (سقف واقعی پیامک‌ها بر اساس شماره در OtpService است: ۵ در روز، ۶۰ ثانیه فاصله)
const PHONE_START_LIMIT = { default: { limit: 6, ttl: 3_600_000 } };

class ImpersonateExchangeDto {
  @IsString()
  @IsNotEmpty()
  code: string;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly impersonation: ImpersonationService,
  ) {}

  // ---------- فروشنده: فقط موبایل (ورود و ثبت‌نام یکی است) ----------

  @Public()
  @Throttle(PHONE_START_LIMIT)
  @Post('phone/start')
  phoneStart(@Body() dto: PhoneStartDto) {
    return this.authService.phoneStart(dto);
  }

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('phone/verify')
  phoneVerify(@Body() dto: PhoneVerifyDto) {
    return this.authService.phoneVerify(dto);
  }

  // ---------- ثبت‌نام کامل فروشنده ----------

  @Public()
  @Throttle(PHONE_START_LIMIT)
  @Post('register/start')
  sellerRegisterStart(@Body() dto: SellerRegisterStartDto) {
    return this.authService.sellerRegisterStart(dto);
  }

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('register/verify')
  sellerRegister(@Body() dto: SellerRegisterDto) {
    return this.authService.sellerRegister(dto);
  }

  /** تکمیل ایمیل/نام کاربری/رمز برای فروشندگان قدیمی که قبلاً فقط OTP داشتند */
  @NoImpersonation()
  @Throttle(LOGIN_LIMIT)
  @Post('credentials/complete')
  setCredentials(@CurrentUser() user: AuthUser, @Body() dto: SetCredentialsDto) {
    return this.authService.setCredentials(user.userId, dto);
  }

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('google')
  googleLogin(@Body() dto: GoogleLoginDto) {
    return this.authService.googleLogin(dto.idToken);
  }

  // ---------- سوپرادمین: ایمیل + رمز (+ کد پیامکی) ----------
  // ثبت‌نام با ایمیل، ورود با ایمیل/رمز برای فروشنده و بازیابی رمز حذف شدند.

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('login/verify')
  verifyLogin(@Body() dto: LoginVerifyDto) {
    return this.authService.verifyLogin(dto);
  }

  // ---------- جانشینی ----------

  /**
   * تعویض کد یک‌بارمصرفِ صادرشده در پنل سوپرادمین با توکن کوتاه‌عمر.
   * عمومی است چون در این لحظه هنوز هیچ توکنی در داشبورد وجود ندارد؛
   * امنیتش به تصادفی‌بودن و یک‌بارمصرف‌بودن کد است.
   */
  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('impersonate/exchange')
  exchangeImpersonation(@Body() dto: ImpersonateExchangeDto) {
    return this.impersonation.exchange(dto.code);
  }

  // ---------- تغییر شماره (کاربر واردشده؛ نه در حالت جانشینی) ----------

  @NoImpersonation()
  @Throttle(PHONE_START_LIMIT)
  @Post('phone/change/request')
  changePhoneRequest(@CurrentUser() user: AuthUser, @Body() dto: PhoneStartDto) {
    return this.authService.changePhoneRequest(user.userId, dto.phone);
  }

  @NoImpersonation()
  @Throttle(LOGIN_LIMIT)
  @Post('phone/change/verify')
  changePhoneVerify(@CurrentUser() user: AuthUser, @Body() dto: PhoneVerifyDto) {
    return this.authService.changePhoneVerify(user.userId, dto.phone, dto.code);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  /**
   * تمدید توکن برای کاربرِ همچنان معتبر (بدون نیاز به ورود دوباره).
   *
   * در حالت جانشینی مسدود است: وگرنه ادمین می‌توانست توکن نیم‌ساعته را با یک
   * درخواست به توکن ۳۰روزه‌ی کاملِ فروشنده تبدیل کند و کل محدودیت زمانی
   * جانشینی بی‌معنا می‌شد.
   */
  @NoImpersonation()
  @Post('refresh')
  refresh(@CurrentUser() user: AuthUser) {
    return this.authService.refresh(user.userId);
  }
}
