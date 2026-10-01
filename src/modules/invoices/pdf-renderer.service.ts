import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'fs';

/**
 * رندر PDF فاکتور با Chromium سیستم (playwright-core، بدون دانلود مرورگر).
 *
 * اختیاری است: فقط وقتی INVOICE_CHROMIUM_PATH در .env به فایل اجرایی
 * Chromium اشاره کند فعال می‌شود. در غیر این صورت available() = false و
 * کاربر نسخه‌ی HTML چاپی را می‌گیرد (دکمه‌ی «ذخیره به PDF» مرورگر).
 *
 * یک مرورگر اشتراکی نگه داشته می‌شود (راه‌اندازی هر بار ~۱ ثانیه است) و بعد
 * از ۵ دقیقه بیکاری بسته می‌شود تا ~۲۰۰MB رم VPS بی‌دلیل اشغال نماند.
 * صف ساده با حداکثر ۲ رندر هم‌زمان.
 */
@Injectable()
export class PdfRendererService implements OnModuleDestroy {
  private readonly logger = new Logger('InvoicePdf');
  private browser: any = null;
  private launching: Promise<any> | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private running = 0;
  private readonly queue: (() => void)[] = [];
  private static readonly MAX_CONCURRENT = 2;
  private static readonly IDLE_MS = 5 * 60_000;

  constructor(private readonly config: ConfigService) {}

  private chromiumPath(): string | null {
    const p = this.config.get<string>('INVOICE_CHROMIUM_PATH');
    return p && existsSync(p) ? p : null;
  }

  available(): boolean {
    if (!this.chromiumPath()) return false;
    try {
      require.resolve('playwright-core');
      return true;
    } catch {
      return false;
    }
  }

  private async getBrowser() {
    if (this.browser) return this.browser;
    if (!this.launching) {
      // require پویا: اگر بسته نصب نباشد، بقیه‌ی برنامه بدون مشکل بالا می‌آید
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { chromium } = require('playwright-core');
      this.launching = chromium
        .launch({
          executablePath: this.chromiumPath()!,
          args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'],
        })
        .then((b: any) => {
          this.browser = b;
          b.on?.('disconnected', () => (this.browser = null));
          return b;
        })
        .finally(() => (this.launching = null));
    }
    return this.launching;
  }

  private scheduleIdleClose() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.running === 0 && this.browser) {
        void this.browser.close().catch(() => undefined);
        this.browser = null;
      }
    }, PdfRendererService.IDLE_MS);
  }

  private async slot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= PdfRendererService.MAX_CONCURRENT) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.queue.shift()?.();
      this.scheduleIdleClose();
    }
  }

  /** HTML کامل (با فونت جاسازی‌شده) → بافر PDF در اندازه‌ی A4 */
  render(html: string): Promise<Buffer> {
    return this.slot(async () => {
      const browser = await this.getBrowser();
      const page = await browser.newPage();
      try {
        // شبکه بسته: فاکتور فقط به فونت جاسازی‌شده و تصویر مهر (data/URL) نیاز دارد
        await page.setContent(html, { waitUntil: 'networkidle', timeout: 15_000 });
        const pdf = await page.pdf({
          format: 'A4',
          printBackground: true,
          preferCSSPageSize: true,
        });
        return Buffer.from(pdf);
      } catch (e) {
        this.logger.error(`PDF render failed: ${(e as Error).message}`);
        throw e;
      } finally {
        await page.close().catch(() => undefined);
      }
    });
  }

  async onModuleDestroy() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    await this.browser?.close().catch(() => undefined);
  }
}
