import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * فیلتر سراسری خطا: هر استثنایی که به بیرون درز کند اینجا گرفته می‌شود،
 * پاسخ استاندارد به کاربر برمی‌گرداند (بدون تغییر رفتار قبلی) و هم‌زمان
 * یک رکورد در جدول ErrorLog می‌سازد تا در پنل سوپرادمین برای پشتیبانی و
 * عیب‌یابی قابل مشاهده باشد: کدام مسیر، چه کاربری، چه خطایی.
 *
 * ثبت لاگ «آتش‌کن-و-فراموش‌کن» است؛ اگر نوشتن در دیتابیس خطا بدهد، هرگز
 * پاسخ اصلی کاربر را خراب نمی‌کند.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('AllExceptionsFilter');

  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly prisma: PrismaService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse();

    const isHttp = exception instanceof HttpException;
    const status = isHttp
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    // بدنه‌ی پاسخ: برای HttpException همان شکل پیش‌فرض Nest؛ برای بقیه ۵۰۰ عمومی
    const body = isHttp
      ? exception.getResponse()
      : { statusCode: status, message: 'خطای داخلی سرور' };

    // ثبت لاگ فقط برای خطاها (۴xx و ۵xx)؛ جدا و ایمن از مسیر پاسخ
    // ۴۲۹ روی endpointهای بیکن (vitals/404-report) فقط نویز است: داده‌ی اندازه‌گیری غیرحیاتی
    // که اگر یک نمونه از دست برود اتفاقی نمی‌افتد؛ در ErrorLog ثبت نمی‌شود.
    const noisy429 =
      status === HttpStatus.TOO_MANY_REQUESTS &&
      /\/storefront\/seo\/(vitals|404)(\?|$)/.test(req.originalUrl || req.url || '');
    if (status >= 400 && !noisy429) {
      this.record(exception, req, status).catch((e) =>
        this.logger.error(`ثبت ErrorLog ناموفق بود: ${e?.message ?? e}`),
      );
    }

    httpAdapter.reply(res, body, status);
  }

  private async record(
    exception: unknown,
    req: Request,
    status: number,
  ): Promise<void> {
    const user = (req as any).user as
      | { userId?: string; email?: string }
      | undefined;
    const tenantId = req.headers['x-tenant-id'];

    const message =
      exception instanceof HttpException
        ? this.extractMessage(exception.getResponse())
        : exception instanceof Error
          ? exception.message
          : String(exception);

    await this.prisma.errorLog.create({
      data: {
        statusCode: status,
        method: req.method,
        path: (req.originalUrl || req.url || '').slice(0, 500),
        message: (message || '').slice(0, 1000),
        name: exception instanceof Error ? exception.name : null,
        // ردپا فقط برای خطاهای سرور (۵xx) که واقعاً باگ‌اند
        stack:
          status >= 500 && exception instanceof Error
            ? (exception.stack ?? '').slice(0, 5000)
            : null,
        tenantId: typeof tenantId === 'string' ? tenantId : null,
        userId: user?.userId ?? null,
        userEmail: user?.email ?? null,
        // req.ip (trust proxy 1) = آدرسی که nginx دیده. اولین عضو X-Forwarded-For را
        // کلاینت خودش می‌تواند بنویسد؛ با آن، IP لاگ قابل جعل بود.
        ip: req.ip || null,
        userAgent: (req.headers['user-agent'] ?? '').slice(0, 300) || null,
      },
    });
  }

  /** پیام خطا را از پاسخِ HttpException (رشته یا آبجکت) بیرون می‌کشد. */
  private extractMessage(resp: string | object): string {
    if (typeof resp === 'string') return resp;
    const m = (resp as any)?.message;
    if (Array.isArray(m)) return m.join('؛ ');
    return m ?? (resp as any)?.error ?? 'خطا';
  }
}
