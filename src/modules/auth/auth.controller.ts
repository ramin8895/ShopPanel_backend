import { Body, Controller, Get, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import {
  RegisterDto,
  LoginDto,
  LoginVerifyDto,
  RequestOtpDto,
  LoginOtpDto,
  ResetPasswordDto,
} from './dto/auth.dto';
import { Public } from '../../common/decorators/auth.decorators';
import {
  CurrentUser,
  AuthUser,
} from '../../common/decorators/current-user.decorator';

// سقف‌های نرخ. یادآوری: این سقف‌ها بر اساس IP اند و nginx هم لایه‌ی جلوترش
// است (deploy/nginx/conf.d/nexcart-limits.conf). سقف بر اساس *شماره* داخل
// OtpService است، چون IP قابل چرخاندن است ولی هر پیامک پول خرج می‌کند.
const OTP_LIMIT = { default: { limit: 3, ttl: 3_600_000 } }; // ۳ در ساعت
const LOGIN_LIMIT = { default: { limit: 10, ttl: 600_000 } }; // ۱۰ در ۱۰ دقیقه

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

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

  // ---------- OTP ----------
  @Public()
  @Throttle(OTP_LIMIT)
  @Post('otp/request')
  requestOtp(@Body() dto: RequestOtpDto) {
    return this.authService.requestOtp(dto);
  }

  @Public()
  @Throttle(LOGIN_LIMIT)
  @Post('otp/login')
  loginWithOtp(@Body() dto: LoginOtpDto) {
    return this.authService.loginWithOtp(dto);
  }

  @Public()
  @Throttle(OTP_LIMIT)
  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  /** تمدید توکن برای کاربرِ همچنان معتبر (بدون نیاز به ورود دوباره) */
  @Post('refresh')
  refresh(@CurrentUser() user: AuthUser) {
    return this.authService.refresh(user.userId);
  }
}
