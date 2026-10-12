import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { mkdirSync } from 'fs';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import { randomUUID } from 'crypto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { Public } from '../../common/decorators/auth.decorators';
import { DigitalService, UploadedDigitalFile } from './digital.service';
import {
  DIGITAL_MAX_BYTES,
  DIGITAL_SUBDIR,
  isAllowedDigitalFile,
  privateRoot,
} from './digital.constants';

/** Content-Disposition با نام فارسی (RFC 5987) + جایگزین ASCII برای مرورگرهای قدیمی */
function disposition(fileName: string) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'download';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function sendPrivate(res: Response, abs: string, fileName: string) {
  res.setHeader('Content-Disposition', disposition(fileName));
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // sendFile از Range پشتیبانی می‌کند → دانلودِ نیمه‌کاره ادامه پیدا می‌کند
  res.sendFile(abs, { headers: { 'Content-Type': 'application/octet-stream' }, dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ message: 'فایل روی سرور پیدا نشد' });
  });
}

/** پنل فروشنده: فایل‌های کالای فایلی */
@UseGuards(TenantOwnershipGuard)
@Controller('products/:productId/files')
export class DigitalFilesController {
  constructor(private readonly digital: DigitalService) {}

  @Get()
  list(@Param('productId') productId: string) {
    return this.digital.listFiles(productId);
  }

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const dir = join(privateRoot(), DIGITAL_SUBDIR);
          mkdirSync(dir, { recursive: true });
          cb(null, dir);
        },
        filename: (_req, file, cb) => cb(null, `${randomUUID()}${extname(file.originalname).toLowerCase()}`),
      }),
      limits: { fileSize: DIGITAL_MAX_BYTES, files: 1 },
      fileFilter: (_req, file, cb) => {
        if (!isAllowedDigitalFile(file.originalname)) {
          return cb(new BadRequestException('این نوع فایل مجاز نیست (فایل‌های اجرایی و صفحات وب پذیرفته نمی‌شوند)'), false);
        }
        cb(null, true);
      },
    }),
  )
  upload(@Param('productId') productId: string, @UploadedFile() file: UploadedDigitalFile) {
    if (!file) throw new BadRequestException('فایلی ارسال نشد');
    return this.digital.addFile(productId, file);
  }

  @Patch(':fileId')
  rename(
    @Param('productId') productId: string,
    @Param('fileId') fileId: string,
    @Body() body: { fileName?: string },
  ) {
    return this.digital.renameFile(productId, fileId, body?.fileName ?? '');
  }

  @Delete(':fileId')
  remove(@Param('productId') productId: string, @Param('fileId') fileId: string) {
    return this.digital.removeFile(productId, fileId);
  }

  @Get(':fileId/download')
  async download(
    @Param('productId') productId: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ) {
    const f = await this.digital.sellerFile(productId, fileId);
    sendPrivate(res, f.abs, f.fileName);
  }
}

/** پنل فروشنده: دانلودهای یک سفارش */
@UseGuards(TenantOwnershipGuard)
@Controller('orders/:orderId/downloads')
export class OrderDownloadsController {
  constructor(private readonly digital: DigitalService) {}

  @Get()
  get(@Param('orderId') orderId: string, @Req() req: Request) {
    const tenantId = String(req.headers['x-tenant-id'] ?? '');
    return this.digital.summary(orderId, tenantId);
  }

  @Post('reset')
  reset(@Param('orderId') orderId: string) {
    return this.digital.resetGrants(orderId);
  }
}

/** لینک‌های عمومی (بدون ورود): صفحه‌ی دانلود امضاشده + فایل با توکن */
@Public()
@Controller('public/downloads')
export class PublicDownloadsController {
  constructor(private readonly digital: DigitalService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('o/:orderId')
  async page(@Param('orderId') orderId: string, @Query('sig') sig: string, @Res() res: Response) {
    const html = await this.digital.renderPage(orderId, sig);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.type('html').send(html);
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('f/:token')
  async file(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    // ادامه‌ی دانلود (Range از وسط فایل) دوباره شمرده نمی‌شود
    const range = String(req.headers.range ?? '');
    const fresh = !range || /^bytes=0-/.test(range);
    const f = await this.digital.consume(token, fresh);
    sendPrivate(res, f.abs, f.fileName);
  }
}
