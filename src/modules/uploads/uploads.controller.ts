import {
  Controller,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { randomUUID } from 'crypto';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

const ALLOWED = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

@UseGuards(TenantOwnershipGuard)
@Controller('uploads')
export class UploadsController {
  @Post('image')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: './uploads',
        filename: (_req, file, cb) => {
          const ext = extname(file.originalname).toLowerCase();
          cb(null, `${randomUUID()}${ext}`);
        },
      }),
      limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
      fileFilter: (_req, file, cb) => {
        const ext = extname(file.originalname).toLowerCase();
        if (!ALLOWED.includes(ext)) {
          return cb(
            new BadRequestException('فقط فرمت‌های تصویری مجاز هستند'),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  uploadImage(@UploadedFile() file: { filename: string; originalname: string }) {
    if (!file) throw new BadRequestException('فایلی ارسال نشد');
    // آدرس عمومی فایل (در main.ts پوشه uploads به صورت static سرو می‌شود)
    return { url: `/uploads/${file.filename}` };
  }
}
