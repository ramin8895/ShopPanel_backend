import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClsService } from 'nestjs-cls';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { promises as fs } from 'fs';
import { join, resolve, sep } from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import {
  DIGITAL_MAX_FILES,
  DIGITAL_SUBDIR,
  downloadsUnlocked,
  privateRoot,
} from './digital.constants';

export interface UploadedDigitalFile {
  filename: string;
  originalname: string;
  mimetype: string;
  size: number;
}

/** نام اصلی فایل در multer به‌صورت latin1 خوانده می‌شود؛ فارسی را درست برمی‌گرداند */
function decodeName(name: string) {
  try {
    const fixed = Buffer.from(name, 'latin1').toString('utf8');
    return fixed.includes('�') ? name : fixed;
  } catch {
    return name;
  }
}

const fmtSize = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} مگابایت`
    : `${Math.max(1, Math.round(n / 1024)).toLocaleString('fa-IR')} کیلوبایت`;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

@Injectable()
export class DigitalService {
  private readonly logger = new Logger('Digital');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cls: ClsService,
  ) {}

  // ───────────── مسیر و لینک ─────────────

  /** مسیر مطلق فایل؛ از خروج از ریشه (path traversal) جلوگیری می‌کند */
  absPath(storageKey: string) {
    const root = privateRoot();
    const abs = resolve(root, storageKey);
    if (!abs.startsWith(root + sep)) throw new NotFoundException('فایل پیدا نشد');
    return abs;
  }

  private apiPublicBase() {
    const base = (this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000').replace(/\/+$/, '');
    return `${base}/api/public`;
  }

  private secret() {
    return (
      this.config.get<string>('DIGITAL_LINK_SECRET') ||
      this.config.get<string>('INVOICE_LINK_SECRET') ||
      this.config.get<string>('JWT_SECRET') ||
      'nexcart-dev-secret'
    );
  }

  private pageSig(orderId: string) {
    return createHmac('sha256', this.secret()).update(`downloads:${orderId}`).digest('base64url').slice(0, 32);
  }

  verifyPageSig(orderId: string, sig: string) {
    const a = Buffer.from(this.pageSig(orderId));
    const b = Buffer.from(String(sig ?? ''));
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** صفحه‌ی عمومی دانلودهای یک سفارش (برای پیامک، صفحه‌ی نتیجه‌ی پرداخت و حساب مشتری) */
  downloadsPageUrl(orderId: string) {
    return `${this.apiPublicBase()}/downloads/o/${orderId}?sig=${this.pageSig(orderId)}`;
  }

  fileUrl(token: string) {
    return `${this.apiPublicBase()}/downloads/f/${token}`;
  }

  private tenantId() {
    const t = this.cls.get<string>('tenantId');
    if (!t) throw new BadRequestException('فروشگاه مشخص نیست');
    return t;
  }

  // ───────────── پنل فروشنده: فایل‌های محصول ─────────────

  private async ownProduct(productId: string) {
    const tenantId = this.tenantId();
    const p = await this.prisma.product.findFirst({
      where: { id: productId, tenantId, deletedAt: null },
      select: { id: true, tenantId: true, isDigital: true },
    });
    if (!p) throw new NotFoundException('محصول پیدا نشد');
    return p;
  }

  async listFiles(productId: string) {
    await this.ownProduct(productId);
    return this.prisma.productFile.findMany({
      where: { productId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, fileName: true, mimeType: true, size: true, sortOrder: true, createdAt: true },
    });
  }

  async addFile(productId: string, file: UploadedDigitalFile) {
    const storageKey = `${DIGITAL_SUBDIR}/${file.filename}`;
    try {
      const p = await this.ownProduct(productId);
      const count = await this.prisma.productFile.count({ where: { productId } });
      if (count >= DIGITAL_MAX_FILES) {
        throw new BadRequestException(`حداکثر ${DIGITAL_MAX_FILES} فایل برای هر محصول`);
      }
      const created = await this.prisma.productFile.create({
        data: {
          tenantId: p.tenantId,
          productId,
          fileName: decodeName(file.originalname).slice(0, 200),
          storageKey,
          mimeType: file.mimetype || 'application/octet-stream',
          size: file.size,
          sortOrder: count,
        },
        select: { id: true, fileName: true, mimeType: true, size: true, sortOrder: true, createdAt: true },
      });
      // آپلود فایل یعنی محصول فایلی است (فروشنده لازم نیست جدا تیک بزند)
      if (!p.isDigital) {
        await this.prisma.product.update({ where: { id: productId }, data: { isDigital: true } });
      }
      return created;
    } catch (e) {
      // ردیف ساخته نشد → فایل روی دیسک یتیم نماند
      await fs.unlink(this.absPath(storageKey)).catch(() => undefined);
      throw e;
    }
  }

  async renameFile(productId: string, fileId: string, fileName: string) {
    await this.ownProduct(productId);
    const name = String(fileName ?? '').trim().slice(0, 200);
    if (!name) throw new BadRequestException('نام فایل خالی است');
    const res = await this.prisma.productFile.updateMany({ where: { id: fileId, productId }, data: { fileName: name } });
    if (!res.count) throw new NotFoundException('فایل پیدا نشد');
    return { ok: true };
  }

  async removeFile(productId: string, fileId: string) {
    await this.ownProduct(productId);
    const f = await this.prisma.productFile.findFirst({ where: { id: fileId, productId } });
    if (!f) throw new NotFoundException('فایل پیدا نشد');
    await this.prisma.productFile.delete({ where: { id: f.id } });
    await fs.unlink(this.absPath(f.storageKey)).catch(() => undefined);
    return { ok: true };
  }

  /** فایل برای بررسی خود فروشنده */
  async sellerFile(productId: string, fileId: string) {
    await this.ownProduct(productId);
    const f = await this.prisma.productFile.findFirst({ where: { id: fileId, productId } });
    if (!f) throw new NotFoundException('فایل پیدا نشد');
    return { abs: this.absPath(f.storageKey), fileName: f.fileName };
  }

  /** بعد از حذف فیزیکی محصول، فایل‌های دیسک هم پاک شوند */
  async purgeStorage(storageKeys: string[]) {
    await Promise.all(storageKeys.map((k) => fs.unlink(this.absPath(k)).catch(() => undefined)));
  }

  // ───────────── مجوزهای دانلود ─────────────

  private orderSelect = {
    id: true,
    tenantId: true,
    orderNumber: true,
    status: true,
    paymentStatus: true,
    paymentGateway: true,
    tenant: { select: { name: true, logoUrl: true } },
    items: {
      select: {
        quantity: true,
        product: {
          select: {
            id: true,
            title: true,
            isDigital: true,
            downloadLimit: true,
            downloadExpiryDays: true,
            files: {
              orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }],
              select: { id: true, fileName: true, size: true },
            },
          },
        },
      },
    },
  };

  /** آیا سفارش کالای فایلی دارد؟ */
  async orderHasDigital(orderId: string) {
    const n = await this.prisma.orderItem.count({ where: { orderId, product: { isDigital: true } } });
    return n > 0;
  }

  /**
   * فهرست دانلودهای یک سفارش. اگر سفارش قطعی شده باشد، مجوزهای نبوده
   * (مثلاً فایلی که فروشنده بعد از خرید اضافه کرده) همین‌جا ساخته می‌شوند.
   */
  async orderDownloads(orderId: string, tenantId?: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, ...(tenantId ? { tenantId } : {}) },
      select: this.orderSelect,
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');

    const digitalItems = order.items.filter((i) => i.product?.isDigital && i.product.files.length);
    const unlocked = downloadsUnlocked(order);
    if (!digitalItems.length) return { order, unlocked, files: [] as DownloadRow[] };

    let grants = await this.prisma.downloadGrant.findMany({ where: { orderId } });
    if (unlocked) {
      const have = new Set(grants.map((g) => g.fileId));
      const now = Date.now();
      const missing = digitalItems.flatMap((it) =>
        it.product.files
          .filter((f) => !have.has(f.id))
          .map((f) => ({
            tenantId: order.tenantId,
            orderId,
            fileId: f.id,
            token: randomBytes(32).toString('base64url'),
            maxDownloads:
              it.product.downloadLimit != null ? it.product.downloadLimit * Math.max(1, it.quantity) : null,
            expiresAt: it.product.downloadExpiryDays
              ? new Date(now + it.product.downloadExpiryDays * 86_400_000)
              : null,
          })),
      );
      if (missing.length) {
        await this.prisma.downloadGrant.createMany({ data: missing, skipDuplicates: true });
        grants = await this.prisma.downloadGrant.findMany({ where: { orderId } });
      }
    }
    const byFile = new Map(grants.map((g) => [g.fileId, g]));
    const files: DownloadRow[] = digitalItems.flatMap((it) =>
      it.product.files.map((f) => {
        const g = byFile.get(f.id);
        const expired = !!g?.expiresAt && g.expiresAt.getTime() < Date.now();
        const exhausted = g?.maxDownloads != null && g.downloadCount >= g.maxDownloads;
        return {
          fileId: f.id,
          productTitle: it.product.title,
          fileName: f.fileName,
          size: f.size,
          downloadCount: g?.downloadCount ?? 0,
          maxDownloads: g?.maxDownloads ?? null,
          downloadsLeft: g?.maxDownloads != null ? Math.max(0, g.maxDownloads - g.downloadCount) : null,
          expiresAt: g?.expiresAt ?? null,
          available: unlocked && !!g && !expired && !exhausted,
          url: unlocked && g && !expired && !exhausted ? this.fileUrl(g.token) : null,
        };
      }),
    );
    return { order, unlocked, files };
  }

  /** خروجی سبک برای استورفرانت/پنل */
  async summary(orderId: string, tenantId?: string) {
    const r = await this.orderDownloads(orderId, tenantId);
    return {
      unlocked: r.unlocked,
      pageUrl: r.files.length ? this.downloadsPageUrl(orderId) : null,
      files: r.files,
    };
  }

  /** فروشنده: صفر کردن شمارش و تمدید اعتبار (مثلاً مشتری فایل را گم کرده) */
  async resetGrants(orderId: string) {
    const tenantId = this.tenantId();
    const order = await this.prisma.order.findFirst({ where: { id: orderId, tenantId }, select: this.orderSelect });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    const now = Date.now();
    for (const it of order.items) {
      if (!it.product?.isDigital) continue;
      await this.prisma.downloadGrant.updateMany({
        where: { orderId, fileId: { in: it.product.files.map((f) => f.id) } },
        data: {
          downloadCount: 0,
          expiresAt: it.product.downloadExpiryDays
            ? new Date(now + it.product.downloadExpiryDays * 86_400_000)
            : null,
        },
      });
    }
    return this.summary(orderId, tenantId);
  }

  /**
   * اعتبارسنجی توکن و (در صورت درخواست کامل، نه Range ادامه) شمردن دانلود.
   * شمارش اتمیک است تا دو درخواست هم‌زمان از سقف رد نشوند.
   */
  async consume(token: string, count: boolean) {
    if (!/^[A-Za-z0-9_-]{30,64}$/.test(token ?? '')) throw new NotFoundException('لینک دانلود معتبر نیست');
    const g = await this.prisma.downloadGrant.findUnique({
      where: { token },
      include: { file: true },
    });
    if (!g) throw new NotFoundException('لینک دانلود معتبر نیست');
    const order = await this.prisma.order.findUnique({
      where: { id: g.orderId },
      select: { status: true, paymentStatus: true, paymentGateway: true },
    });
    if (!order || !downloadsUnlocked(order)) throw new NotFoundException('این سفارش فعلاً اجازه‌ی دانلود ندارد');
    if (g.expiresAt && g.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('مهلت دانلود این فایل تمام شده؛ با فروشگاه تماس بگیرید');
    }
    if (count) {
      const res = await this.prisma.downloadGrant.updateMany({
        where: {
          id: g.id,
          ...(g.maxDownloads != null ? { downloadCount: { lt: g.maxDownloads } } : {}),
        },
        data: { downloadCount: { increment: 1 }, lastDownloadedAt: new Date() },
      });
      if (!res.count) throw new BadRequestException('تعداد دفعات مجاز دانلود این فایل تمام شده؛ با فروشگاه تماس بگیرید');
    } else if (g.maxDownloads != null && g.downloadCount > g.maxDownloads) {
      throw new BadRequestException('تعداد دفعات مجاز دانلود این فایل تمام شده');
    }
    return { abs: this.absPath(g.file.storageKey), fileName: g.file.fileName };
  }

  // ───────────── صفحه‌ی عمومی دانلود ─────────────

  async renderPage(orderId: string, sig: string) {
    if (!/^[0-9a-f-]{36}$/i.test(orderId ?? '') || !this.verifyPageSig(orderId, sig)) {
      throw new NotFoundException('لینک معتبر نیست');
    }
    const { order, unlocked, files } = await this.orderDownloads(orderId);
    const store = order.tenant?.name ?? 'فروشگاه';
    const rows = files.length
      ? files
          .map((f) => {
            const meta = [
              fmtSize(f.size),
              f.downloadsLeft != null ? `${f.downloadsLeft.toLocaleString('fa-IR')} بار دیگر` : null,
              f.expiresAt ? `تا ${new Date(f.expiresAt).toLocaleDateString('fa-IR')}` : null,
            ]
              .filter(Boolean)
              .join(' · ');
            const btn = f.url
              ? `<a class="btn" href="${esc(f.url)}" rel="nofollow">دانلود</a>`
              : `<span class="off">${unlocked ? 'غیرفعال' : 'در انتظار تأیید'}</span>`;
            return `<li><div class="t"><b>${esc(f.fileName)}</b><small>${esc(f.productTitle)} — ${meta}</small></div>${btn}</li>`;
          })
          .join('')
      : '<li><div class="t">این سفارش فایل دانلودی ندارد.</div></li>';
    const note = unlocked
      ? 'لینک‌ها شخصی‌اند؛ آن‌ها را برای دیگران نفرستید.'
      : 'پرداخت این سفارش هنوز توسط فروشگاه تأیید نشده. بعد از تأیید، دکمه‌های دانلود همین‌جا فعال می‌شوند.';
    return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>دانلود فایل‌های سفارش ${order.orderNumber} — ${esc(store)}</title>
<style>
@font-face{font-family:IRANYekan;src:url(${this.apiPublicBase()}/fonts/iranyekan-regular.woff2) format('woff2');font-weight:400;font-display:swap}
@font-face{font-family:IRANYekan;src:url(${this.apiPublicBase()}/fonts/iranyekan-bold.woff2) format('woff2');font-weight:700;font-display:swap}
*{box-sizing:border-box}body{margin:0;background:#f4f5f7;color:#18181b;font:15px/1.8 IRANYekan,Vazirmatn,Tahoma,sans-serif}
main{max-width:640px;margin:0 auto;padding:24px 16px}
.card{background:#fff;border:1px solid #e4e4e7;border-radius:16px;padding:20px}
h1{font-size:18px;margin:0 0 4px}p{margin:0;color:#52525b;font-size:14px}
ul{list-style:none;margin:16px 0 0;padding:0}li{display:flex;align-items:center;gap:12px;justify-content:space-between;padding:14px 0;border-top:1px solid #f0f0f2}
.t{min-width:0}.t b{display:block;overflow-wrap:anywhere}.t small{color:#71717a;font-size:12px}
.btn{flex-shrink:0;display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:10px;background:#2563eb;color:#fff;text-decoration:none;font-weight:600}
.btn:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}.off{flex-shrink:0;color:#a1a1aa;font-size:13px}
footer{margin-top:16px;text-align:center;color:#a1a1aa;font-size:12px}
</style></head><body><main><div class="card">
<h1>فایل‌های سفارش ${order.orderNumber.toLocaleString('fa-IR')}</h1><p>${esc(store)} — ${note}</p>
<ul>${rows}</ul></div><footer>نکس‌کارت</footer></main></body></html>`;
  }
}

export interface DownloadRow {
  fileId: string;
  productTitle: string;
  fileName: string;
  size: number;
  downloadCount: number;
  maxDownloads: number | null;
  downloadsLeft: number | null;
  expiresAt: Date | null;
  available: boolean;
  url: string | null;
}
