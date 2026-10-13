import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
import { Public } from '../../common/decorators/auth.decorators';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { privateRoot } from '../digital/digital.constants';
import {
  CUSTOM_MAX_BYTES,
  CUSTOM_SUBDIR,
  CustomOrdersService,
  CustomStatus,
  UploadedCustomFile,
} from './custom-orders.service';

const upload = FileInterceptor('file', {
  storage: diskStorage({
    destination: (_req, _file, cb) => {
      const dir = join(privateRoot(), CUSTOM_SUBDIR);
      mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => cb(null, `${randomUUID()}${extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: CUSTOM_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!CustomOrdersService.isAllowed(file.originalname)) {
      return cb(new BadRequestException('فقط عکس (JPG، PNG، WEBP، HEIC) یا PDF'), false);
    }
    cb(null, true);
  },
});

/** مشتری: صفحه‌ی آپلود طرح با لینک امضاشده (بدون ورود) */
@Public()
@Controller('storefront/custom-orders')
export class CustomOrdersPublicController {
  constructor(private readonly svc: CustomOrdersService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':orderId')
  view(@Param('orderId') orderId: string, @Query('s') sig: string) {
    return this.svc.publicView(orderId, sig);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Post(':orderId/items/:itemId/files')
  @UseInterceptors(upload)
  add(
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Query('s') sig: string,
    @UploadedFile() file: UploadedCustomFile,
  ) {
    if (!file) throw new BadRequestException('فایلی ارسال نشد');
    return this.svc.customerAddFile(orderId, sig, itemId, file);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Delete(':orderId/items/:itemId/files/:fileId')
  remove(
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Param('fileId') fileId: string,
    @Query('s') sig: string,
  ) {
    return this.svc.customerRemoveFile(orderId, sig, itemId, fileId);
  }

  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @Patch(':orderId/items/:itemId')
  note(
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Query('s') sig: string,
    @Body() body: { note?: string },
  ) {
    return this.svc.customerNote(orderId, sig, itemId, body?.note ?? '');
  }

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @Post(':orderId/submit')
  @HttpCode(200)
  submit(@Param('orderId') orderId: string, @Query('s') sig: string) {
    return this.svc.customerSubmit(orderId, sig);
  }
}

/** فایل طرح با لینک زمان‌دار امضاشده — هم برای پنل فروشنده هم مشتری */
@Public()
@Controller('public/custom-files')
export class CustomFilesController {
  constructor(private readonly svc: CustomOrdersService) {}

  @Throttle({ default: { limit: 240, ttl: 60_000 } })
  @Get(':fileId')
  async file(
    @Param('fileId') fileId: string,
    @Query('e') exp: string,
    @Query('s') sig: string,
    @Query('download') download: string,
    @Res() res: Response,
  ) {
    const f = await this.svc.servableFile(fileId, exp, sig);
    const ascii = f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'design';
    const disp = f.inline && !download ? 'inline' : 'attachment';
    res.setHeader('Content-Disposition', `${disp}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
    res.sendFile(f.abs, { headers: { 'Content-Type': f.mimeType }, dotfiles: 'deny' }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ message: 'فایل روی سرور پیدا نشد' });
    });
  }
}

/** فروشنده: وضعیت ساخت و فایل‌های طرح هر قلم */
@UseGuards(TenantOwnershipGuard)
@Controller('orders/:orderId/items/:itemId/custom')
export class CustomOrdersSellerController {
  constructor(private readonly svc: CustomOrdersService) {}

  private tid(req: Request) {
    return String(req.headers['x-tenant-id'] ?? '');
  }

  @Patch()
  status(
    @Req() req: Request,
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Body() body: { status: CustomStatus },
  ) {
    return this.svc.sellerSetStatus(this.tid(req), orderId, itemId, body?.status);
  }

  @Post('files')
  @UseInterceptors(upload)
  add(
    @Req() req: Request,
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @UploadedFile() file: UploadedCustomFile,
  ) {
    if (!file) throw new BadRequestException('فایلی ارسال نشد');
    return this.svc.sellerAddFile(this.tid(req), orderId, itemId, file);
  }

  @Delete('files/:fileId')
  remove(
    @Req() req: Request,
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Param('fileId') fileId: string,
  ) {
    return this.svc.sellerRemoveFile(this.tid(req), orderId, itemId, fileId);
  }
}
