import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClsService } from 'nestjs-cls';
import { Prisma } from '@prisma/client';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { PlanAccessService } from '../plans/plan-access.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  absoluteAssetUrl,
  resolveStoreBaseUrl,
} from '../../common/utils/store-url';
import {
  InvoiceBuyer,
  InvoiceRequest,
  InvoiceSeller,
  InvoiceSettings,
  cleanBuyer,
  readInvoiceSettings,
} from './invoice.types';
import { buildInvoice } from './invoice-builder';
import { renderInvoiceHtml } from './invoice-template';
import { PdfRendererService } from './pdf-renderer.service';
import { digitsOnly, faNumber } from './iran';

const GATEWAY_FA: Record<string, string> = {
  CARD_TO_CARD: 'کارت به کارت',
  ZARINPAL: 'آنلاین (زرین‌پال)',
  ZIBAL: 'آنلاین (زیبال)',
  PAYEXA: 'کارت به کارت هوشمند (پی‌اکسا)',
  TOROBPAY: 'اقساطی (ترب‌پی)',
  DIGIPAY: 'آنلاین (دیجی‌پی)',
  SNAPPPAY: 'اقساطی (اسنپ‌پی)',
  TEST: 'آنلاین (درگاه تست)',
};

export interface Actor {
  userId?: string;
  email?: string;
  impersonated?: boolean;
}

type OrderForInvoice = Prisma.OrderGetPayload<{
  include: {
    customer: { select: { fullName: true; phone: true } };
    items: {
      include: { product: { select: { title: true; sku: true } } };
    };
  };
}>;

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger('Invoices');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cls: ClsService,
    private readonly pdf: PdfRendererService,
    private readonly access: PlanAccessService,
  ) {}

  // ───────────── تنظیمات ─────────────

  /**
   * تنظیمات فاکتور. اگر پلن فاکتور رسمی ندارد، formalEnabled مؤثر false است
   * (چک‌اوت گزینه را نشان نمی‌دهد و درخواست بعد از خرید رد می‌شود)؛ فاکتورهای
   * رسمی قبلاً صادرشده همچنان باز می‌شوند.
   */
  async getSettings(tenantId: string): Promise<InvoiceSettings> {
    const s = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { invoiceSettings: true },
    });
    const out = readInvoiceSettings(s?.invoiceSettings);
    if (out.formalEnabled && !(await this.access.has(tenantId, 'FORMAL_INVOICE'))) {
      out.formalEnabled = false;
    }
    return out;
  }

  async saveSettings(tenantId: string, input: Partial<InvoiceSettings>) {
    if (input.formalEnabled === true) await this.access.assert(tenantId, 'FORMAL_INVOICE');
    const current = await this.getSettings(tenantId);
    const next: InvoiceSettings = { ...current, ...input };
    next.legalName = (next.legalName ?? '').trim();
    for (const k of ['economicCode', 'nationalId', 'registrationNumber', 'postalCode', 'phone'] as const) {
      if (next[k] != null) next[k] = digitsOnly(next[k]) || undefined;
    }
    if (next.sealImageUrl && !/^(\/uploads\/|https:\/\/)/.test(next.sealImageUrl)) {
      throw new BadRequestException('آدرس تصویر مهر معتبر نیست');
    }
    if (next.formalEnabled && !next.legalName) {
      throw new BadRequestException(
        'برای فعال‌سازی فاکتور رسمی، نام حقیقی/حقوقی فروشنده را وارد کنید',
      );
    }
    if (next.formalEnabled && !next.economicCode && !next.nationalId) {
      throw new BadRequestException(
        'برای فاکتور رسمی حداقل کد اقتصادی یا شناسه/کد ملی فروشنده لازم است',
      );
    }
    next.requestWindowDays = Math.max(0, Math.min(365, Math.floor(next.requestWindowDays || 0)));
    next.startNumber = Math.max(1, Math.floor(next.startNumber || 1));
    await this.prisma.storeSettings.upsert({
      where: { tenantId },
      create: { tenantId, invoiceSettings: next as any },
      update: { invoiceSettings: next as any },
    });
    return next;
  }

  /** چیزی که استورفرانت از تنظیمات فاکتور لازم دارد */
  async publicOptions(tenantId: string) {
    const s = await this.getSettings(tenantId);
    return {
      formalEnabled: s.formalEnabled,
      informalEnabled: s.informalEnabled,
      requestWindowDays: s.requestWindowDays,
    };
  }

  // ───────────── درخواست فاکتور رسمی ─────────────

  /** اعتبارسنجی درخواست هنگام ثبت سفارش؛ null اگر درخواستی نیست */
  async checkoutRequest(tenantId: string, raw: unknown): Promise<InvoiceRequest | null> {
    if (!raw) return null;
    const s = await this.getSettings(tenantId);
    if (!s.formalEnabled) {
      throw new BadRequestException('این فروشگاه فاکتور رسمی صادر نمی‌کند');
    }
    return { ...cleanBuyer(raw), requestedAt: new Date().toISOString(), source: 'CHECKOUT' };
  }

  /** درخواست بعد از خرید از حساب کاربری مشتری */
  async requestAfterPurchase(
    tenantId: string,
    customerId: string,
    orderId: string,
    raw: unknown,
  ) {
    const s = await this.getSettings(tenantId);
    if (!s.formalEnabled) {
      throw new BadRequestException('این فروشگاه فاکتور رسمی صادر نمی‌کند');
    }
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId, customerId },
      select: {
        id: true,
        createdAt: true,
        status: true,
        paymentStatus: true,
        paymentGateway: true,
        invoices: { where: { status: 'ISSUED' }, select: { id: true } },
      },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    if (!InvoicesService.isConfirmed(order)) {
      throw new BadRequestException('برای سفارش پرداخت‌نشده یا لغوشده فاکتور صادر نمی‌شود');
    }
    if (order.invoices.length) {
      throw new ConflictException('برای این سفارش فاکتور رسمی صادر شده است');
    }
    const ageDays = (Date.now() - order.createdAt.getTime()) / 86_400_000;
    if (ageDays > s.requestWindowDays) {
      throw new BadRequestException(
        s.requestWindowDays
          ? `درخواست فاکتور رسمی فقط تا ${faNumber(s.requestWindowDays)} روز بعد از خرید ممکن است`
          : 'فاکتور رسمی فقط هنگام پرداخت قابل درخواست است',
      );
    }
    const request: InvoiceRequest = {
      ...cleanBuyer(raw),
      requestedAt: new Date().toISOString(),
      source: 'ACCOUNT',
    };
    await this.prisma.order.update({
      where: { id: order.id },
      data: { invoiceRequest: request as any, invoiceRequestedAt: new Date() },
    });
    if (s.autoIssue) {
      await this.issueInternal(tenantId, order.id, {}, { email: 'auto' }).catch((e) =>
        this.logger.warn(`auto issue ${order.id}: ${(e as Error).message}`),
      );
    }
    return { ok: true };
  }

  /** فروشنده مشخصات درخواست را اصلاح/ثبت می‌کند (مثلاً تلفنی گرفته) */
  async sellerSetRequest(orderId: string, raw: unknown) {
    const tenantId = this.cls.get<string>('tenantId');
    const order = await this.prisma.scoped.order.findFirst({
      where: { id: orderId },
      select: { id: true },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    const request: InvoiceRequest = {
      ...cleanBuyer(raw),
      requestedAt: new Date().toISOString(),
      source: 'SELLER',
    };
    await this.prisma.order.update({
      where: { id: order.id },
      data: { invoiceRequest: request as any, invoiceRequestedAt: new Date() },
    });
    return this.forOrder(orderId, tenantId);
  }

  // ───────────── صدور / ابطال ─────────────

  /** سفارش «قطعی»: پرداخت آنلاین موفق یا پرداخت در محلِ لغونشده */
  static isConfirmed(o: { status: string; paymentStatus: string; paymentGateway: string | null }) {
    if (o.status === 'CANCELLED') return false;
    if (o.paymentGateway) return o.paymentStatus === 'SUCCESS';
    return o.paymentStatus !== 'FAILED';
  }

  private loadOrder(tenantId: string, orderId: string) {
    return this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      include: {
        customer: { select: { fullName: true, phone: true } },
        items: { include: { product: { select: { title: true, sku: true } } } },
      },
    });
  }

  private async variantSkus(order: OrderForInvoice) {
    const ids = order.items.map((i) => i.variantId).filter((v): v is string => !!v);
    if (!ids.length) return new Map<string, string | null>();
    const vs = await this.prisma.productVariant.findMany({
      where: { id: { in: ids } },
      select: { id: true, sku: true },
    });
    return new Map(vs.map((v) => [v.id, v.sku]));
  }

  private async compute(order: OrderForInvoice) {
    const skus = await this.variantSkus(order);
    return buildInvoice(
      order.items.map((it) => ({
        title: it.product?.title ?? 'کالا',
        variantName: it.variantName,
        sku: (it.variantId ? skus.get(it.variantId) : null) || it.product?.sku || null,
        quantity: it.quantity,
        unitPrice: Number(it.unitPrice),
        listPrice: it.listPrice != null ? Number(it.listPrice) : null,
      })),
      {
        discountAmount: Number(order.discountAmount),
        taxAmount: Number(order.taxAmount),
        shippingCost: Number(order.shippingCost),
        shippingMethodName: order.shippingMethodName,
        shippingOnDelivery: order.shippingOnDelivery,
        pointsUsed: order.pointsUsed,
        totalAmount: Number(order.totalAmount),
        couponCode: order.couponCode,
      },
    );
  }

  private async sellerSnapshot(tenantId: string, s: InvoiceSettings): Promise<InvoiceSeller> {
    const [tenant, store] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      this.prisma.storeSettings.findUnique({
        where: { tenantId },
        select: { phone: true, address: true },
      }),
    ]);
    const website = await resolveStoreBaseUrl(this.prisma, this.config, tenantId);
    return {
      type: s.sellerType,
      name: s.legalName || tenant?.name || '',
      storeName: tenant?.name || '',
      economicCode: s.economicCode,
      nationalId: s.nationalId,
      registrationNumber: s.registrationNumber,
      address: s.address || store?.address || undefined,
      postalCode: s.postalCode,
      phone: s.phone || digitsOnly(store?.phone) || undefined,
      sealImageUrl: s.sealImageUrl,
      website: website.replace(/^https?:\/\//, ''),
    };
  }

  /** شماره‌ی بعدی فاکتور — اتمیک (INSERT … ON CONFLICT … RETURNING) */
  private async nextNumber(tx: Prisma.TransactionClient, tenantId: string, start: number) {
    const rows = await tx.$queryRaw<{ value: number }[]>`
      INSERT INTO "InvoiceCounter" ("tenantId", "value") VALUES (${tenantId}, ${start})
      ON CONFLICT ("tenantId") DO UPDATE SET "value" = "InvoiceCounter"."value" + 1
      RETURNING "value"`;
    return Number(rows[0].value);
  }

  private async issueInternal(
    tenantId: string,
    orderId: string,
    opts: { buyer?: unknown; replaces?: { id: string; reason: string } },
    actor: Actor,
  ) {
    const s = await this.getSettings(tenantId);
    if (!s.legalName && !s.economicCode) {
      throw new BadRequestException(
        'ابتدا مشخصات فروشنده را در تنظیمات ← فاکتور تکمیل کنید',
      );
    }
    const order = await this.loadOrder(tenantId, orderId);
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    if (!InvoicesService.isConfirmed(order)) {
      throw new BadRequestException('برای سفارش پرداخت‌نشده یا لغوشده فاکتور رسمی صادر نمی‌شود');
    }

    const requested = order.invoiceRequest as unknown as InvoiceBuyer | null;
    const buyerRaw = opts.buyer ?? requested;
    if (!buyerRaw) {
      throw new BadRequestException('مشخصات خریدار برای فاکتور رسمی ثبت نشده است');
    }
    const buyer = cleanBuyer(buyerRaw);
    const { lines, totals } = await this.compute(order);
    const seller = await this.sellerSnapshot(tenantId, s);

    const invoice = await this.prisma.$transaction(async (tx) => {
      // قفل سطح سفارش: دو کلیک هم‌زمان روی «صدور» دو فاکتور معتبر نسازد
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${orderId}))`;
      if (opts.replaces) {
        const cancelled = await tx.invoice.updateMany({
          where: { id: opts.replaces.id, tenantId, status: 'ISSUED' },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: opts.replaces.reason,
          },
        });
        if (!cancelled.count) throw new ConflictException('این فاکتور قبلاً ابطال شده است');
      } else {
        const existing = await tx.invoice.count({
          where: { tenantId, orderId, status: 'ISSUED' },
        });
        if (existing) throw new ConflictException('برای این سفارش فاکتور رسمی معتبر وجود دارد');
      }
      const number = await this.nextNumber(tx, tenantId, s.startNumber ?? 1);
      return tx.invoice.create({
        data: {
          tenantId,
          orderId,
          number,
          seller: seller as any,
          buyer: buyer as any,
          items: lines as any,
          totals: totals as any,
          issuedById: actor.userId ?? null,
          issuedByEmail: actor.email ?? null,
          impersonated: !!actor.impersonated,
          replacesId: opts.replaces?.id ?? null,
          accessKey: randomBytes(24).toString('base64url'),
        },
      });
    });
    return invoice;
  }

  issue(orderId: string, buyer: unknown, actor: Actor) {
    return this.issueInternal(this.cls.get<string>('tenantId'), orderId, { buyer }, actor);
  }

  private async scopedInvoice(id: string) {
    const inv = await this.prisma.scoped.invoice.findFirst({ where: { id } });
    if (!inv) throw new NotFoundException('فاکتور پیدا نشد');
    return inv;
  }

  async cancel(id: string, reason: string) {
    const inv = await this.scopedInvoice(id);
    if (inv.status === 'CANCELLED') throw new ConflictException('این فاکتور قبلاً ابطال شده است');
    const r = (reason ?? '').trim();
    if (r.length < 3) throw new BadRequestException('دلیل ابطال را بنویسید');
    return this.prisma.invoice.update({
      where: { id: inv.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: r.slice(0, 300) },
    });
  }

  /** ابطال + صدور فاکتور جایگزین با مشخصات اصلاح‌شده (اتمیک) */
  async reissue(id: string, buyer: unknown, reason: string, actor: Actor) {
    const inv = await this.scopedInvoice(id);
    if (inv.status === 'CANCELLED') throw new ConflictException('این فاکتور قبلاً ابطال شده است');
    const r = (reason ?? '').trim() || 'اصلاح مشخصات و صدور فاکتور جایگزین';
    return this.issueInternal(
      inv.tenantId,
      inv.orderId,
      { buyer: buyer ?? inv.buyer, replaces: { id: inv.id, reason: r.slice(0, 300) } },
      actor,
    );
  }

  /** لغو سفارش ← ابطال خودکار فاکتورهای رسمی معتبر آن */
  async cancelForOrder(orderId: string) {
    await this.prisma.invoice.updateMany({
      where: { orderId, status: 'ISSUED' },
      data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'لغو سفارش' },
    });
  }

  /** صدور خودکار وقتی سفارش قطعی شد (از NotificationsService.orderConfirmed) */
  async onOrderConfirmed(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { tenantId: true, invoiceRequest: true },
    });
    if (!order?.invoiceRequest) return;
    const s = await this.getSettings(order.tenantId);
    if (!s.formalEnabled || !s.autoIssue) return;
    await this.issueInternal(order.tenantId, orderId, {}, { email: 'auto' }).catch((e) =>
      this.logger.warn(`auto issue ${orderId}: ${(e as Error).message}`),
    );
  }

  // ───────────── فهرست‌ها (پنل) ─────────────

  async list(params: { status?: string; search?: string }) {
    const tenantId = this.cls.get<string>('tenantId');
    const rows = await this.prisma.scoped.invoice.findMany({
      where: {
        ...(params.status === 'ISSUED' || params.status === 'CANCELLED'
          ? { status: params.status }
          : {}),
      },
      orderBy: { number: 'desc' },
      take: 300,
      include: { order: { select: { orderNumber: true, totalAmount: true } } },
    });
    const s = await this.getSettings(tenantId);
    const q = (params.search ?? '').trim();
    return rows
      .map((r) => this.panelView(r, s))
      .filter((r) =>
        !q
          ? true
          : String(r.number).includes(q) ||
            String(r.orderNumber).includes(q) ||
            (r.buyerName ?? '').includes(q),
      );
  }

  private panelView(
    r: Prisma.InvoiceGetPayload<{ include: { order: { select: { orderNumber: true; totalAmount: true } } } }>,
    s: InvoiceSettings,
  ) {
    const buyer = r.buyer as unknown as InvoiceBuyer;
    const totals = r.totals as any;
    return {
      id: r.id,
      number: r.number,
      displayNumber: `${s.numberPrefix ?? ''}${r.number}`,
      status: r.status,
      orderId: r.orderId,
      orderNumber: r.order.orderNumber,
      buyerName: buyer?.name ?? null,
      buyerType: buyer?.type ?? null,
      payable: Number(totals?.payable ?? r.order.totalAmount),
      issuedAt: r.issuedAt,
      issuedByEmail: r.issuedByEmail,
      impersonated: r.impersonated,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      replacesId: r.replacesId,
      url: this.formalUrl(r.accessKey),
    };
  }

  /** سفارش‌هایی که درخواست فاکتور رسمی دارند ولی هنوز صادر نشده */
  async pendingRequests() {
    const rows = await this.prisma.scoped.order.findMany({
      where: {
        invoiceRequestedAt: { not: null },
        status: { not: 'CANCELLED' },
        invoices: { none: { status: 'ISSUED' } },
      },
      orderBy: { invoiceRequestedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        orderNumber: true,
        totalAmount: true,
        status: true,
        paymentStatus: true,
        paymentGateway: true,
        invoiceRequest: true,
        invoiceRequestedAt: true,
        customer: { select: { fullName: true, phone: true } },
      },
    });
    return rows.map((r) => ({
      ...r,
      confirmed: InvoicesService.isConfirmed(r),
    }));
  }

  /** وضعیت فاکتورهای یک سفارش برای مودال سفارش در پنل */
  async forOrder(orderId: string, tenantIdArg?: string) {
    const tenantId = tenantIdArg ?? this.cls.get<string>('tenantId');
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        paymentGateway: true,
        invoiceRequest: true,
        invoiceRequestedAt: true,
        invoices: {
          orderBy: { number: 'desc' },
          include: { order: { select: { orderNumber: true, totalAmount: true } } },
        },
      },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    const s = await this.getSettings(tenantId);
    return {
      confirmed: InvoicesService.isConfirmed(order),
      request: order.invoiceRequest,
      requestedAt: order.invoiceRequestedAt,
      invoices: order.invoices.map((r) => this.panelView(r, s)),
      receiptUrl: this.receiptUrl(order.id),
      settingsReady: !!(s.legalName && (s.economicCode || s.nationalId)),
      formalEnabled: s.formalEnabled,
    };
  }

  // ───────────── لینک‌ها و رندر عمومی ─────────────

  private apiPublicBase() {
    const base = (this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000').replace(/\/+$/, '');
    return `${base}/api/public`;
  }

  formalUrl(accessKey: string) {
    return `${this.apiPublicBase()}/invoices/${accessKey}`;
  }

  private linkSecret() {
    return (
      this.config.get<string>('INVOICE_LINK_SECRET') ||
      this.config.get<string>('JWT_SECRET') ||
      'nexcart-dev-secret'
    );
  }

  receiptSig(orderId: string) {
    return createHmac('sha256', this.linkSecret())
      .update(`receipt:${orderId}`)
      .digest('base64url')
      .slice(0, 32);
  }

  receiptUrl(orderId: string) {
    return `${this.apiPublicBase()}/receipts/${orderId}?sig=${this.receiptSig(orderId)}`;
  }

  private verifySig(orderId: string, sig: string) {
    const expected = Buffer.from(this.receiptSig(orderId));
    const given = Buffer.from(String(sig ?? ''));
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  /** لینک‌های فاکتور یک سفارش برای حساب مشتری */
  async customerLinks(
    tenantId: string,
    orders: { id: string; status: string; paymentStatus: string; paymentGateway: string | null; createdAt: Date; invoiceRequestedAt: Date | null }[],
  ) {
    const s = await this.getSettings(tenantId);
    const invoices = orders.length
      ? await this.prisma.invoice.findMany({
          where: { tenantId, orderId: { in: orders.map((o) => o.id) }, status: 'ISSUED' },
          select: { orderId: true, accessKey: true, number: true },
        })
      : [];
    const byOrder = new Map(invoices.map((i) => [i.orderId, i]));
    return new Map(
      orders.map((o) => {
        const confirmed = InvoicesService.isConfirmed(o);
        const inv = byOrder.get(o.id);
        const ageDays = (Date.now() - o.createdAt.getTime()) / 86_400_000;
        return [
          o.id,
          {
            receiptUrl: confirmed && s.informalEnabled ? this.receiptUrl(o.id) : null,
            formalUrl: inv ? this.formalUrl(inv.accessKey) : null,
            formalNumber: inv ? `${s.numberPrefix ?? ''}${inv.number}` : null,
            formalRequested: !!o.invoiceRequestedAt,
            canRequestFormal:
              s.formalEnabled &&
              confirmed &&
              !inv &&
              !o.invoiceRequestedAt &&
              ageDays <= s.requestWindowDays,
          },
        ] as const;
      }),
    );
  }

  pdfAvailable() {
    return this.pdf.available();
  }

  private sealUrl(url?: string) {
    return absoluteAssetUrl(this.config, url) ?? null;
  }

  /** HTML یا PDF فاکتور رسمی با کلید دسترسی */
  async renderFormal(accessKey: string, format: 'html' | 'pdf') {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(accessKey ?? '')) throw new NotFoundException();
    const inv = await this.prisma.invoice.findUnique({
      where: { accessKey },
      include: {
        order: {
          select: { orderNumber: true, paymentGateway: true, paymentRefId: true, paymentStatus: true },
        },
      },
    });
    if (!inv) throw new NotFoundException('فاکتور پیدا نشد');
    const s = await this.getSettings(inv.tenantId);
    const seller = inv.seller as unknown as InvoiceSeller;
    return this.output(format, `invoice-${inv.number}`, {
      kind: 'FORMAL',
      displayNumber: `${s.numberPrefix ?? ''}${inv.number}`,
      orderNumber: inv.order.orderNumber,
      date: inv.issuedAt,
      seller,
      buyer: inv.buyer as unknown as InvoiceBuyer,
      lines: inv.items as any,
      totals: inv.totals as any,
      currency: s.currency,
      cancelled: inv.status === 'CANCELLED' ? { at: inv.cancelledAt!, reason: inv.cancelReason } : null,
      paymentLabel: inv.order.paymentGateway
        ? GATEWAY_FA[inv.order.paymentGateway] ?? 'آنلاین'
        : 'پرداخت در محل',
      paymentRef: inv.order.paymentRefId,
      footerNote: s.footerNote,
      sealUrl: this.sealUrl(seller.sealImageUrl),
      pdfUrl: this.pdf.available() ? `${this.formalUrl(accessKey)}?format=pdf` : null,
    });
  }

  /** HTML یا PDF فاکتور غیررسمی (رسید فروش) — همیشه از روی سفارش، لینک امضاشده */
  async renderReceipt(orderId: string, sig: string, format: 'html' | 'pdf') {
    if (!/^[0-9a-f-]{36}$/i.test(orderId ?? '') || !this.verifySig(orderId, sig)) {
      throw new ForbiddenException('لینک فاکتور نامعتبر است');
    }
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { fullName: true, phone: true } },
        items: { include: { product: { select: { title: true, sku: true } } } },
      },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    const s = await this.getSettings(order.tenantId);
    if (!s.informalEnabled) throw new ForbiddenException('فاکتور غیررسمی برای این فروشگاه غیرفعال است');
    if (!InvoicesService.isConfirmed(order)) {
      throw new BadRequestException('این سفارش هنوز قطعی نشده است');
    }
    const { lines, totals } = await this.compute(order);
    const seller = await this.sellerSnapshot(order.tenantId, s);
    const addr = (order.shippingAddress ?? {}) as Record<string, string>;
    return this.output(format, `receipt-${order.orderNumber}`, {
      kind: 'INFORMAL',
      displayNumber: faNumber(order.orderNumber),
      orderNumber: order.orderNumber,
      date: order.createdAt,
      seller,
      buyer: {
        name: order.customer.fullName || 'مشتری',
        phone: order.customer.phone,
        address: addr.text,
        province: addr.province,
        city: addr.city,
        postalCode: addr.postalCode,
      },
      lines,
      totals,
      // غیررسمی: همان واحد فروشگاه (تومان)
      currency: 'TOMAN',
      paymentLabel: order.paymentGateway
        ? GATEWAY_FA[order.paymentGateway] ?? 'آنلاین'
        : 'پرداخت در محل',
      paymentRef: order.paymentRefId,
      footerNote: s.footerNote,
      sealUrl: null,
      pdfUrl: this.pdf.available()
        ? `${this.receiptUrl(order.id)}&format=pdf`
        : null,
    });
  }

  private async output(
    format: 'html' | 'pdf',
    filename: string,
    view: Parameters<typeof renderInvoiceHtml>[0],
  ): Promise<{ type: 'html' | 'pdf'; body: string | Buffer; filename: string }> {
    if (format === 'pdf' && this.pdf.available()) {
      const html = renderInvoiceHtml({ ...view, inlineFonts: true, pdfUrl: null });
      return { type: 'pdf', body: await this.pdf.render(html), filename: `${filename}.pdf` };
    }
    return {
      type: 'html',
      body: renderInvoiceHtml({ ...view, fontBaseUrl: `${this.apiPublicBase()}/fonts` }),
      filename: `${filename}.html`,
    };
  }
}
