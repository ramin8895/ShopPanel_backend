import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DomainsService } from './domains.service';

/**
 * هر ۵ دقیقه دامین‌های PENDING_DNS را بررسی می‌کند.
 * برای فعال‌سازی باید @nestjs/schedule نصب و ScheduleModule.forRoot()
 * در AppModule import شود.
 *
 * در محیط واقعی بهتر است این کار با BullMQ (صف + retry) انجام شود
 * تا روی چند instance هم‌زمان اجرا نشود.
 */
@Injectable()
export class DomainsScheduler {
  private readonly logger = new Logger(DomainsScheduler.name);

  constructor(private readonly domainsService: DomainsService) {}

  @Interval(5 * 60 * 1000)
  async checkPendingDomains() {
    const pending = await this.domainsService.pendingDomains();
    if (pending.length === 0) return;

    this.logger.log(`Checking ${pending.length} pending domain(s)`);
    for (const d of pending) {
      try {
        await this.domainsService.verifyDns(d.id);
      } catch (e) {
        this.logger.error(`verifyDns failed for ${d.id}: ${e.message}`);
      }
    }
  }
}
