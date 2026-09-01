import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DomainsService } from './domains.service';

/**
 * هر ۵ دقیقه کارهای معوق دامین‌ها را انجام می‌دهد:
 *  - PENDING_DNS → چک DNS، و در صورت موفقیت صدور SSL
 *  - VERIFIED با SSL ناموفق → فقط تلاش دوباره برای صدور گواهی
 *
 * backoff صدور SSL داخل DomainsService.provisionSsl کنترل می‌شود، نه اینجا؛
 * پس اجرای هر ۵ دقیقه‌ای این job سهمیه‌ی Let's Encrypt را نمی‌سوزاند.
 *
 * در محیط چنداینستنسی باید با BullMQ (صف + قفل) جایگزین شود تا دو worker
 * هم‌زمان برای یک دامین certbot اجرا نکنند. الان PM2 با instances: 1 اجراست.
 */
@Injectable()
export class DomainsScheduler {
  private readonly logger = new Logger(DomainsScheduler.name);

  /** جلوگیری از هم‌پوشانی اجراها اگر یک دور بیش از ۵ دقیقه طول بکشد */
  private running = false;

  constructor(private readonly domainsService: DomainsService) {}

  @Interval(5 * 60 * 1000)
  async checkPendingDomains() {
    if (this.running) {
      this.logger.warn('دور قبلی هنوز تمام نشده؛ این دور رد شد');
      return;
    }
    this.running = true;

    try {
      const pending = await this.domainsService.pendingDomains();
      if (pending.length === 0) return;

      this.logger.log(`Processing ${pending.length} pending domain(s)`);

      for (const d of pending) {
        try {
          if (d.status === 'VERIFIED') {
            // DNS قبلاً تأیید شده؛ فقط گواهی مانده
            await this.domainsService.provisionSsl(d.id);
          } else {
            await this.domainsService.verifyDns(d.id);
          }
        } catch (e) {
          this.logger.error(`${d.domain} failed: ${e.message}`);
        }
      }
    } finally {
      this.running = false;
    }
  }
}

// sss