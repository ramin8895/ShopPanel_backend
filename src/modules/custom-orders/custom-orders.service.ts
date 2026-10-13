import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHmac, timingSafeEqual } from 'crypto';
import { promises as fs } from 'fs';
import { extname, resolve, sep } from 'path';
import { PrismaService } from '../../prisma/prisma.service';
import { SmsService } from '../sms/sms.service';
import { resolveStoreBaseUrl } from '../../common/utils/store-url';
import {
  CatalogSettings,
  normalizeCatalogSettings,
} from '../../common/utils/catalog-settings';
import { privateRoot } from '../digital/digital.constants';

/** وضعیت‌های قلم سفارشی به ترتیب */
export const CUSTOM_STATUSES = ['AWAITING', 'RECEIVED', 'IN_PRODUCTION', 'READY'] as const;
export type CustomStatus = (typeof CUSTOM_STATUSES)[number];

export const CUSTOM_STATUS_FA: Record<CustomStatus, string> = {
  AWAITING: 'منتظر طرح مشتری',
  RECEIVED: 'طرح دریافت شد',
  IN_PRODUCTION: 'در حال ساخت',
  READY: 'آماده‌ی ارسال',
};

export const CUSTOM_SUBDIR = 'custom';
export const CUSTOM_MAX_BYTES = 20 * 1024 * 1024;
/** عکس، PDF و عکس آیفون؛ SVG عمداً نیست (اسکریپت داخلش اجرا می‌شود) */
export const CUSTOM_ALLOWED_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.pdf'];
/** فقط این‌ها inline سرو می‌شوند (پیش‌نمایش در <img>)؛ بقیه دانلود */
const INLINE_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export interface UploadedCustomFile {
  filename: string;
  originalname: string;
  mimetype: string;
  size: number;
}

type OrderLite = {
  id: string;
  tenantId: string;
  orderNumber: number;
  status: string;
  paymentStatus: string;
  paymentGateway: string | null;
};

function decodeName(name: string) {
  try {
    const fixed = Buffer.from(name, 'latin1').toString('utf8');
    return fixed.includes('�') ? name : fixed;
  } catch {
    return name;
  }
}

/**
 * ساخت سفارشی: مشتری بعد از پرداخت برای هر قلم سفارشی طرح/عکس خودش را
 * آپلود می‌کند (محصول ۱ ← عکس ۱، محصول ۲ ← عکس ۲)، فروشنده در جزئیات سفارش
 * می‌بیند، می‌سازد و وضعیت را جلو می‌برد.
 *
 * دسترسی مشتری با لینک امضاشده (بدون ورود — مشتری مهمان هم می‌تواند).
 * فایل‌ها خصوصی‌اند و فقط با لینک زمان‌دار امضاشده سرو می‌شوند.
 */
@Injectable()
export class CustomOrdersService {
  private readonly logger = new Logger('CustomOrders');
  private readonly catalogCache = new Map<string, { at: number; v: CatalogSettings }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly sms: SmsService,
  ) {}

  // ───────────── تنظیمات فروشگاه (با کش کوتاه) ─────────────

  async catalog(tenantId: string): Promise<CatalogSettings> {
    const hit = this.catalogCache.get(tenantId);
    if (hit && Date.now() - hit.at < 30_000) return hit.v;
    const s = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { catalogSettings: true },
    });
    const v = normalizeCatalogSettings(s?.catalogSettings);
    this.catalogCache.set(tenantId, { at: Date.now(), v });
    return v;
  }

  invalidateCatalog(tenantId: string) {
    this.catalogCache.delete(tenantId);
  }

  // ───────────── امضا و لینک ─────────────

  private secret() {
    return (
      this.config.get<string>('CUSTOM_LINK_SECRET') ||
      this.config.get<string>('INVOICE_LINK_SECRET') ||
      this.config.get<string>('JWT_SECRET') ||
      'nexcart-dev-secret'
    );
  }

  private hmac(data: string) {
    return createHmac('sha256', this.secret()).update(data).digest('base64url').slice(0, 32);
  }

  private same(a: string, b: string) {
    const x = Buffer.from(a);
    const y = Buffer.from(String(b ?? ''));
    return x.length === y.length && timingSafeEqual(x, y);
  }

  uploadSig(orderId: string) {
    return this.hmac(`custom:${orderId}`);
  }

  /** صفحه‌ی آپلود طرح روی دامنه‌ی خود فروشگاه */
  async uploadPageUrl(order: { id: string; tenantId: string }) {
    const base = await resolveStoreBaseUrl(this.prisma, this.config, order.tenantId);
    return `${base}/order/design?o=${order.id}&s=${this.uploadSig(order.id)}`;
  }

  private apiPublicBase() {
    const base = (this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000').replace(/\/+$/, '');
    return `${base}/api/public`;
  }

  /** لینک زمان‌دار فایل (۶ ساعت؛ به ساعت گرد می‌شود تا مرورگر کش کند) */
  fileUrl(fileId: string) {
    const exp = Math.ceil(Date.now() / 3_600_000) * 3600 + 6 * 3600;
    return `${this.apiPublicBase()}/custom-files/${fileId}?e=${exp}&s=${this.hmac(`file:${fileId}:${exp}`)}`;
  }

  absPath(storageKey: string) {
    const root = privateRoot();
    const abs = resolve(root, storageKey);
    if (!abs.startsWith(root + sep)) throw new NotFoundException('فایل پیدا نشد');
    return abs;
  }

  async servableFile(fileId: string, exp: string, sig: string) {
    const e = Number(exp);
    if (!/^[0-9a-f-]{36}$/i.test(fileId ?? '') || !Number.isFinite(e) || e * 1000 < Date.now()) {
      throw new NotFoundException('لینک فایل منقضی شده؛ صفحه را دوباره باز کنید');
    }
    if (!this.same(this.hmac(`file:${fileId}:${e}`), sig)) throw new NotFoundException('لینک معتبر نیست');
    const f = await this.prisma.orderItemFile.findUnique({ where: { id: fileId } });
    if (!f) throw new NotFoundException('فایل پیدا نشد');
    return {
      abs: this.absPath(f.storageKey),
      fileName: f.fileName,
      inline: INLINE_MIME.includes(f.mimeType),
      mimeType: INLINE_MIME.includes(f.mimeType) ? f.mimeType : 'application/octet-stream',
    };
  }

  // ───────────── قواعد ─────────────

  /** آپلود باز است؟ پرداخت آنلاین موفق، یا سفارش دستی (کارت‌به‌کارت/در محل) همان لحظه */
  static unlocked(o: Pick<OrderLite, 'status' | 'paymentStatus' | 'paymentGateway'>) {
    if (o.status === 'CANCELLED') return false;
    return o.paymentStatus === 'SUCCESS' || !o.paymentGateway;
  }

  /** مشتری تا قبل از «در حال ساخت» می‌تواند فایل را عوض کند */
  static editable(status: string | null) {
    return status === 'AWAITING' || status === 'RECEIVED' || status == null;
  }

  private async orderBySig(orderId: string, sig: string) {
    if (!/^[0-9a-f-]{36}$/i.test(orderId ?? '') || !this.same(this.uploadSig(orderId), sig)) {
      throw new NotFoundException('لینک آپلود معتبر نیست');
    }
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        tenantId: true,
        orderNumber: true,
        status: true,
        paymentStatus: true,
        paymentGateway: true,
        tenant: { select: { name: true } },
      },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    return order;
  }

  private itemSelect = {
    id: true,
    quantity: true,
    variantName: true,
    isCustom: true,
    customStatus: true,
    customNote: true,
    customSubmittedAt: true,
    product: {
      select: {
        title: true,
        slug: true,
        customInstructions: true,
        leadTimeDays: true,
        images: { orderBy: { sortOrder: 'asc' as const }, take: 1, select: { url: true } },
      },
    },
    files: {
      orderBy: { createdAt: 'asc' as const },
      select: { id: true, fileName: true, mimeType: true, size: true, uploadedBy: true, createdAt: true },
    },
  };

  private mapFiles(files: { id: string; fileName: string; mimeType: string; size: number; uploadedBy: string; createdAt: Date }[]) {
    return files.map((f) => ({
      id: f.id,
      name: f.fileName,
      size: f.size,
      mime: f.mimeType,
      isImage: INLINE_MIME.includes(f.mimeType),
      uploadedBy: f.uploadedBy,
      createdAt: f.createdAt,
      url: this.fileUrl(f.id),
    }));
  }

  // ───────────── مشتری (لینک امضاشده) ─────────────

  async publicView(orderId: string, sig: string) {
    const order = await this.orderBySig(orderId, sig);
    const catalog = await this.catalog(order.tenantId);
    const items = await this.prisma.orderItem.findMany({
      where: { orderId, isCustom: true },
      select: this.itemSelect,
      orderBy: { id: 'asc' },
    });
    const unlocked = CustomOrdersService.unlocked(order);
    return {
      orderNumber: order.orderNumber,
      storeName: order.tenant?.name ?? '',
      unlocked,
      cancelled: order.status === 'CANCELLED',
      maxFiles: catalog.customMaxFiles,
      instructions: catalog.customInstructions,
      leadDays: catalog.customLeadDays,
      items: items.map((it) => ({
        id: it.id,
        title: it.product?.title ?? 'کالا',
        slug: it.product?.slug ?? null,
        image: it.product?.images?.[0]?.url ?? null,
        variantName: it.variantName,
        quantity: it.quantity,
        status: (it.customStatus ?? 'AWAITING') as CustomStatus,
        statusLabel: CUSTOM_STATUS_FA[(it.customStatus ?? 'AWAITING') as CustomStatus],
        editable: unlocked && CustomOrdersService.editable(it.customStatus),
        instructions: it.product?.customInstructions || null,
        leadDays: it.product?.leadTimeDays ?? catalog.customLeadDays,
        note: it.customNote ?? '',
        submittedAt: it.customSubmittedAt,
        files: this.mapFiles(it.files),
      })),
    };
  }

  private async editableItem(orderId: string, itemId: string, tenantId: string) {
    const it = await this.prisma.orderItem.findFirst({
      where: { id: itemId, orderId, isCustom: true, order: { tenantId } },
      select: { id: true, customStatus: true, _count: { select: { files: true } } },
    });
    if (!it) throw new NotFoundException('این قلم سفارشی نیست');
    return it;
  }

  async customerAddFile(orderId: string, sig: string, itemId: string, file: UploadedCustomFile) {
    const storageKey = `${CUSTOM_SUBDIR}/${file.filename}`;
    try {
      const order = await this.orderBySig(orderId, sig);
      if (!CustomOrdersService.unlocked(order)) {
        throw new ForbiddenException('آپلود بعد از تأیید پرداخت باز می‌شود');
      }
      const it = await this.editableItem(orderId, itemId, order.tenantId);
      if (!CustomOrdersService.editable(it.customStatus)) {
        throw new BadRequestException('ساخت این کالا شروع شده؛ برای تغییر طرح با فروشگاه تماس بگیرید');
      }
      const { customMaxFiles } = await this.catalog(order.tenantId);
      if (it._count.files >= customMaxFiles) {
        throw new BadRequestException(`حداکثر ${customMaxFiles.toLocaleString('fa-IR')} فایل برای هر کالا`);
      }
      const f = await this.prisma.orderItemFile.create({
        data: {
          tenantId: order.tenantId,
          orderId,
          orderItemId: itemId,
          storageKey,
          fileName: decodeName(file.originalname).slice(0, 200),
          mimeType: file.mimetype || 'application/octet-stream',
          size: file.size,
          uploadedBy: 'CUSTOMER',
        },
        select: { id: true, fileName: true, mimeType: true, size: true, uploadedBy: true, createdAt: true },
      });
      return this.mapFiles([f])[0];
    } catch (e) {
      await fs.unlink(this.absPath(storageKey)).catch(() => undefined);
      throw e;
    }
  }

  async customerRemoveFile(orderId: string, sig: string, itemId: string, fileId: string) {
    const order = await this.orderBySig(orderId, sig);
    const it = await this.editableItem(orderId, itemId, order.tenantId);
    if (!CustomOrdersService.unlocked(order) || !CustomOrdersService.editable(it.customStatus)) {
      throw new BadRequestException('این طرح دیگر قابل تغییر نیست');
    }
    const f = await this.prisma.orderItemFile.findFirst({ where: { id: fileId, orderItemId: itemId } });
    if (!f) throw new NotFoundException('فایل پیدا نشد');
    await this.prisma.orderItemFile.delete({ where: { id: f.id } });
    await fs.unlink(this.absPath(f.storageKey)).catch(() => undefined);
    // آخرین فایل حذف شد → دوباره «منتظر طرح»
    const left = await this.prisma.orderItemFile.count({ where: { orderItemId: itemId } });
    if (!left && it.customStatus === 'RECEIVED') {
      await this.prisma.orderItem.update({ where: { id: itemId }, data: { customStatus: 'AWAITING', customSubmittedAt: null } });
    }
    return { ok: true };
  }

  async customerNote(orderId: string, sig: string, itemId: string, note: string) {
    const order = await this.orderBySig(orderId, sig);
    const it = await this.editableItem(orderId, itemId, order.tenantId);
    if (!CustomOrdersService.unlocked(order) || !CustomOrdersService.editable(it.customStatus)) {
      throw new BadRequestException('این طرح دیگر قابل تغییر نیست');
    }
    await this.prisma.orderItem.update({
      where: { id: itemId },
      data: { customNote: String(note ?? '').trim().slice(0, 1000) || null },
    });
    return { ok: true };
  }

  /**
   * «ارسال برای فروشنده»: اقلامی که فایل دارند «طرح دریافت شد» می‌شوند و
   * فروشنده پیامک می‌گیرد (فقط اگر قلم تازه‌ای ثبت شده باشد).
   */
  async customerSubmit(orderId: string, sig: string) {
    const order = await this.orderBySig(orderId, sig);
    if (!CustomOrdersService.unlocked(order)) throw new ForbiddenException('آپلود بعد از تأیید پرداخت باز می‌شود');
    const items = await this.prisma.orderItem.findMany({
      where: { orderId, isCustom: true },
      select: { id: true, customStatus: true, _count: { select: { files: true } } },
    });
    const missing = items.filter((i) => !i._count.files && CustomOrdersService.editable(i.customStatus));
    if (missing.length) {
      throw new BadRequestException(
        missing.length === items.length
          ? 'اول طرح را آپلود کنید'
          : `برای ${missing.length.toLocaleString('fa-IR')} کالا هنوز طرحی آپلود نشده`,
      );
    }
    const fresh = items.filter((i) => (i.customStatus ?? 'AWAITING') === 'AWAITING').map((i) => i.id);
    if (fresh.length) {
      await this.prisma.orderItem.updateMany({
        where: { id: { in: fresh } },
        data: { customStatus: 'RECEIVED', customSubmittedAt: new Date() },
      });
      void this.notifySeller(order, `طرح مشتری برای سفارش ${order.orderNumber} رسید (${fresh.length.toLocaleString('fa-IR')} کالا). از جزئیات سفارش در پنل ببینید.`);
    }
    return this.publicView(orderId, sig);
  }

  // ───────────── فروشنده ─────────────

  /** اقلام سفارشی برای جزئیات سفارش در پنل */
  async sellerItems(order: OrderLite) {
    const items = await this.prisma.orderItem.findMany({
      where: { orderId: order.id, isCustom: true },
      select: { id: true, customStatus: true, customNote: true, customSubmittedAt: true, files: { orderBy: { createdAt: 'asc' }, select: { id: true, fileName: true, mimeType: true, size: true, uploadedBy: true, createdAt: true } } },
    });
    return {
      uploadUrl: await this.uploadPageUrl(order),
      unlocked: CustomOrdersService.unlocked(order),
      items: new Map(
        items.map((it) => [
          it.id,
          {
            status: (it.customStatus ?? 'AWAITING') as CustomStatus,
            note: it.customNote,
            submittedAt: it.customSubmittedAt,
            files: this.mapFiles(it.files),
          },
        ]),
      ),
    };
  }

  private async sellerItem(tenantId: string, orderId: string, itemId: string) {
    const it = await this.prisma.orderItem.findFirst({
      where: { id: itemId, orderId, isCustom: true, order: { tenantId } },
      select: {
        id: true,
        customStatus: true,
        product: { select: { title: true } },
        order: {
          select: { id: true, tenantId: true, orderNumber: true, status: true, paymentStatus: true, paymentGateway: true, customer: { select: { phone: true } }, tenant: { select: { name: true } } },
        },
      },
    });
    if (!it) throw new NotFoundException('قلم سفارشی پیدا نشد');
    return it;
  }

  async sellerSetStatus(tenantId: string, orderId: string, itemId: string, status: CustomStatus) {
    if (!CUSTOM_STATUSES.includes(status)) throw new BadRequestException('وضعیت نامعتبر است');
    const it = await this.sellerItem(tenantId, orderId, itemId);
    if (it.customStatus === status) return { status };
    await this.prisma.orderItem.update({
      where: { id: itemId },
      data: {
        customStatus: status,
        ...(status === 'RECEIVED' && (it.customStatus ?? 'AWAITING') === 'AWAITING' ? { customSubmittedAt: new Date() } : {}),
      },
    });
    // مشتری فقط در دو لحظه‌ی مهم پیامک می‌گیرد
    const phone = it.order.customer?.phone;
    const store = it.order.tenant?.name || 'فروشگاه';
    if (phone && status === 'IN_PRODUCTION') {
      void this.sms.send(phone, `ساخت «${it.product?.title ?? 'سفارش'}» شما در ${store} شروع شد (سفارش ${it.order.orderNumber}).`);
    }
    if (phone && status === 'READY') {
      void this.sms.send(phone, `«${it.product?.title ?? 'سفارش'}» شما در ${store} آماده شد و به‌زودی ارسال می‌شود (سفارش ${it.order.orderNumber}).`);
    }
    if (phone && status === 'AWAITING' && it.customStatus && it.customStatus !== 'AWAITING') {
      const url = await this.uploadPageUrl(it.order);
      void this.sms.send(phone, `${store}: لطفاً طرح سفارش ${it.order.orderNumber} را دوباره آپلود کنید:\n${url}`);
    }
    return { status };
  }

  /** فروشنده طرحی را که مشتری از راه دیگری فرستاده (واتس‌اپ…) خودش اضافه می‌کند */
  async sellerAddFile(tenantId: string, orderId: string, itemId: string, file: UploadedCustomFile) {
    const storageKey = `${CUSTOM_SUBDIR}/${file.filename}`;
    try {
      const it = await this.sellerItem(tenantId, orderId, itemId);
      const f = await this.prisma.orderItemFile.create({
        data: {
          tenantId,
          orderId,
          orderItemId: itemId,
          storageKey,
          fileName: decodeName(file.originalname).slice(0, 200),
          mimeType: file.mimetype || 'application/octet-stream',
          size: file.size,
          uploadedBy: 'SELLER',
        },
        select: { id: true, fileName: true, mimeType: true, size: true, uploadedBy: true, createdAt: true },
      });
      if ((it.customStatus ?? 'AWAITING') === 'AWAITING') {
        await this.prisma.orderItem.update({ where: { id: itemId }, data: { customStatus: 'RECEIVED', customSubmittedAt: new Date() } });
      }
      return this.mapFiles([f])[0];
    } catch (e) {
      await fs.unlink(this.absPath(storageKey)).catch(() => undefined);
      throw e;
    }
  }

  async sellerRemoveFile(tenantId: string, orderId: string, itemId: string, fileId: string) {
    await this.sellerItem(tenantId, orderId, itemId);
    const f = await this.prisma.orderItemFile.findFirst({ where: { id: fileId, orderItemId: itemId } });
    if (!f) throw new NotFoundException('فایل پیدا نشد');
    await this.prisma.orderItemFile.delete({ where: { id: f.id } });
    await fs.unlink(this.absPath(f.storageKey)).catch(() => undefined);
    return { ok: true };
  }

  // ───────────── اعلان‌ها ─────────────

  /** پیامک به فروشنده: شماره‌های «پیامک سفارش جدید»، وگرنه موبایل مالک */
  private async notifySeller(order: { tenantId: string }, text: string) {
    try {
      const t = await this.prisma.tenant.findUnique({
        where: { id: order.tenantId },
        select: { owner: { select: { phone: true } }, settings: { select: { orderSmsEnabled: true, orderSmsPhones: true } } },
      });
      const phones = t?.settings?.orderSmsEnabled && t.settings.orderSmsPhones.length
        ? t.settings.orderSmsPhones
        : t?.owner?.phone
          ? [t.owner.phone]
          : [];
      await Promise.all(phones.map((p) => this.sms.send(p, text)));
    } catch (e) {
      this.logger.warn(`seller notify failed: ${(e as Error).message}`);
    }
  }

  /**
   * یادآوری خودکار به مشتری‌ای که پرداخت کرده ولی طرح نفرستاده:
   * ۲۴ ساعت بعد یک بار، ۷۲ ساعت بعد بار دوم (+ خبر به فروشنده که خودش تماس بگیرد).
   */
  @Cron(CronExpression.EVERY_HOUR)
  async remind() {
    const now = Date.now();
    const orders = await this.prisma.order.findMany({
      where: {
        hasCustom: true,
        customReminders: { lt: 2 },
        status: { not: 'CANCELLED' },
        createdAt: { lt: new Date(now - 24 * 3_600_000), gt: new Date(now - 14 * 86_400_000) },
        OR: [{ paymentStatus: 'SUCCESS' }, { paymentGateway: null }],
        items: { some: { isCustom: true, customStatus: 'AWAITING', files: { none: {} } } },
      },
      select: {
        id: true, tenantId: true, orderNumber: true, createdAt: true, customReminders: true,
        customer: { select: { phone: true } },
        tenant: { select: { name: true } },
      },
      take: 200,
    });
    for (const o of orders) {
      const age = now - o.createdAt.getTime();
      const due = o.customReminders === 0 ? age > 24 * 3_600_000 : age > 72 * 3_600_000;
      if (!due) continue;
      // شمارنده اول بالا می‌رود تا اجرای هم‌زمان (چند پروسه) دو پیامک نفرستد
      const claimed = await this.prisma.order.updateMany({
        where: { id: o.id, customReminders: o.customReminders },
        data: { customReminders: { increment: 1 } },
      });
      if (!claimed.count || !o.customer?.phone) continue;
      const url = await this.uploadPageUrl(o);
      const store = o.tenant?.name || 'فروشگاه';
      void this.sms.send(o.customer.phone, `${store}: برای شروع ساخت سفارش ${o.orderNumber}، طرح یا عکس خودتان را آپلود کنید:\n${url}`);
      if (o.customReminders === 1) {
        void this.notifySeller(o, `مشتری سفارش ${o.orderNumber} بعد از ۳ روز هنوز طرحی نفرستاده؛ لطفاً تماس بگیرید.`);
      }
    }
  }

  static isAllowed(name: string) {
    return CUSTOM_ALLOWED_EXT.includes(extname(name).toLowerCase());
  }
}
