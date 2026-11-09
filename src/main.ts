import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import * as compression from 'compression';
import { join } from 'path';
import { AppModule } from './app.module';
import { PrismaService } from './prisma/prisma.service';
import { createCorsOriginChecker } from './common/cors';
import { SecurityService } from './modules/security/security.service';
import { securityMiddleware } from './modules/security/security.middleware';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);

  // پشت nginx هستیم. بدون این، ThrottlerGuard آدرس همه‌ی درخواست‌ها را
  // 127.0.0.1 می‌بیند و سقف نرخ بین همه‌ی کاربران مشترک می‌شود.
  // هر چهار کانفیگ nginx هدر X-Forwarded-For را ست می‌کنند.
  app.set('trust proxy', 1);

  app.setGlobalPrefix('api');

  // اولین لایه: IP بلاک‌شده و مسیرهای اسکنر (/.env، /wp-login.php، ...) قبل از هر پردازشی
  app.use(securityMiddleware(app.get(SecurityService)));

  app.use(
    helmet({
      // CSP عمداً خاموش است: enamadCode و zarinpalCode در StoreSettings
      // قطعه‌HTML ای هستند که خود فروشنده وارد می‌کند و در فوتر استورفرانت
      // رندر می‌شوند؛ CSP نماد اعتماد فروشنده‌ها را می‌شکند.
      // با Content-Security-Policy-Report-Only شروع کن، بعد سفت کن.
      contentSecurityPolicy: false,
      // بدون این، تصاویر /uploads روی دامنه‌ی فروشگاه بلاک می‌شوند
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(compression());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // *.nexcart.ir + دامنه‌های اختصاصیِ تأییدشده (با کش ۵ دقیقه‌ای)
  app.enableCors({
    origin: createCorsOriginChecker(app.get(PrismaService)),
    credentials: true,
  });

  // سرو فایل‌های آپلودشده: /uploads/xxx.jpg
  // (در production nginx مستقیم از دیسک سرو می‌کند و این مسیر fallback است)
  app.useStaticAssets(join(process.cwd(), 'uploads'), {
    prefix: '/uploads/',
    maxAge: '30d',
    immutable: true,
  });

  // فونت فاکتورهای HTML (لینک عمومی فاکتور روی دامنه‌ی API باز می‌شود)
  app.useStaticAssets(join(process.cwd(), 'assets', 'fonts'), {
    prefix: '/api/public/fonts/',
    maxAge: '365d',
    immutable: true,
  });

  const port = config.get<number>('port') ?? 4000;
  await app.listen(port);
  console.log(`🚀 Backend running on http://localhost:${port}/api`);
}
bootstrap();
