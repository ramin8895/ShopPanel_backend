import {
  Injectable,
  ConflictException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { AddDomainDto } from './dto/domain.dto';
import { Resolver } from 'dns/promises';
import { execFile } from 'child_process';
import { promisify } from 'util';

// execFile به‌جای exec: هیچ shell‌ای باز نمی‌شود، پس آرگومان‌ها هرگز
// به‌عنوان دستور تفسیر نمی‌شوند (لایه‌ی اول دفاع در برابر injection).
const execFileAsync = promisify(execFile);

/** فرمت معتبر hostname — زیرخط (_) مجاز نیست، مطابق اسکریپت‌های سرور */
const DOMAIN_RE = /^([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/;

/** حداکثر تلاش برای صدور SSL قبل از رها کردن (سقف Let's Encrypt: ۵ شکست در ساعت) */
const MAX_SSL_ATTEMPTS = 5;
/** فاصله‌ی بین تلاش‌ها برای SSL — عمداً بسیار بیشتر از دوره‌ی ۵ دقیقه‌ای scheduler */
const SSL_RETRY_DELAY_MS = 30 * 60 * 1000;

@Injectable()
export class DomainsService {
  private readonly logger = new Logger(DomainsService.name);

  /**
   * resolver مستقل با DNS عمومی.
   *
   * چرا نه dns.resolve4 پیش‌فرض؟ چون از resolver سیستم استفاده می‌کند که
   * ممکن است پاسخ‌های قدیمی را با TTL طولانی کش کرده باشد. فروشنده رکورد را
   * درست می‌گذارد ولی ما تا دقایق بعد همان NXDOMAIN قبلی را می‌بینیم.
   */
  private readonly resolver = new Resolver();

  /**
   * backoff برای تلاش‌های SSL — در حافظه نگه داشته می‌شود تا نیاز به
   * migration نباشد. با ری‌استارت اپ صفر می‌شود که اشکالی ندارد:
   * یعنی حداکثر یک تلاش اضافه بعد از هر deploy.
   */
  private readonly sslAttempts = new Map<
    string,
    { count: number; lastTry: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    this.resolver.setServers(['1.1.1.1', '8.8.8.8']);
  }

  /** کاربر دامین خود را اضافه می‌کند؛ رکورد PENDING_DNS ساخته می‌شود */
  async addDomain(tenantId: string, dto: AddDomainDto) {
    const domain = dto.domain.toLowerCase().trim().replace(/\.$/, '');

    if (!DOMAIN_RE.test(domain)) {
      throw new ConflictException('فرمت دامین معتبر نیست');
    }

    // اجازه نده کسی ساب‌دامین خودِ پلتفرم را به‌عنوان دامین اختصاصی ثبت کند؛
    // resolveTenant آن‌ها را از مسیر subdomain می‌خواند و این دو با هم تداخل می‌کنند.
    const platformDomain = this.config.get<string>('PLATFORM_DOMAIN');
    if (
      platformDomain &&
      (domain === platformDomain || domain.endsWith(`.${platformDomain}`))
    ) {
      throw new ConflictException(
        'برای ساب‌دامین پلتفرم از بخش تنظیمات فروشگاه استفاده کنید',
      );
    }

    const existing = await this.prisma.domain.findUnique({ where: { domain } });
    if (existing) {
      throw new ConflictException('این دامین قبلاً ثبت شده است');
    }

    const record = await this.prisma.domain.create({
      data: { tenantId, domain, status: 'PENDING_DNS', sslStatus: 'PENDING' },
    });

    return {
      ...record,
      // راهنمای DNS برای نمایش به کاربر
      dnsInstructions: this.buildDnsInstructions(domain),
    };
  }

  /**
   * راهنمای رکوردهای DNS.
   *
   * host باید بخش زیردامنه باشد، نه همیشه `@`:
   *   example.com        → host = @
   *   shop.example.com   → host = shop
   * چون در پنل ثبت‌کننده، مقدارِ host نسبی به دامین ریشه وارد می‌شود.
   */
  private buildDnsInstructions(domain: string) {
    const serverIp = this.config.get<string>('SERVER_IP');
    const platformDomain = this.config.get<string>('PLATFORM_DOMAIN');

    const parts = domain.split('.');
    const isApex = parts.length <= 2;
    const host = isApex ? '@' : parts.slice(0, parts.length - 2).join('.');

    return {
      optionA: {
        type: 'A',
        host,
        value: serverIp,
        note: 'رکورد A را به آی‌پی سرور اشاره دهید (روش پیشنهادی)',
      },
      // CNAME روی apex در DNS استاندارد مجاز نیست، پس برای apex
      // گزینه‌ی دوم را www می‌گذاریم نه CNAME.
      optionB: isApex
        ? {
            type: 'A',
            host: 'www',
            value: serverIp,
            note: 'اختیاری ولی توصیه‌شده: تا www هم به فروشگاه برسد',
          }
        : {
            type: 'CNAME',
            host,
            value: `verify.${platformDomain}`,
            note: 'جایگزین رکورد A',
          },
    };
  }

  async listForTenant(tenantId: string) {
    const domains = await this.prisma.domain.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
    });
    // راهنمای DNS را برای دامنه‌های هنوز تأییدنشده ضمیمه کن تا کاربر همیشه ببیند
    return domains.map((d) => ({
      ...d,
      dnsInstructions:
        d.status === 'VERIFIED'
          ? undefined
          : this.buildDnsInstructions(d.domain),
    }));
  }

  /** بررسی دستی DNS با کنترل مالکیت دامنه توسط tenant */
  async verifyForTenant(tenantId: string, domainId: string) {
    const record = await this.prisma.domain.findUnique({
      where: { id: domainId },
    });
    if (!record || record.tenantId !== tenantId) {
      throw new NotFoundException('دامین پیدا نشد');
    }

    // بررسی دستی یعنی کاربر منتظر است؛ backoff را صفر کن تا
    // یک تلاش SSL همین حالا انجام شود.
    this.sslAttempts.delete(domainId);

    const verified = await this.verifyDns(domainId);
    return { verified };
  }

  /**
   * حذف دامین: اول کانفیگ Nginx و گواهی پاک می‌شود، بعد رکورد دیتابیس.
   *
   * ترتیب مهم است. اگر اول رکورد را پاک کنیم و deprovision شکست بخورد،
   * یک کانفیگ یتیم در Nginx می‌ماند که دیگر هیچ‌جا ردش را نداریم و
   * certbot renew هم برای همیشه برایش تلاش (و fail) می‌کند.
   */
  async remove(tenantId: string, domainId: string) {
    const record = await this.prisma.domain.findUnique({
      where: { id: domainId },
    });
    if (!record || record.tenantId !== tenantId) {
      throw new NotFoundException('دامین پیدا نشد');
    }

    await this.deprovision(record.domain);
    this.sslAttempts.delete(domainId);

    return this.prisma.domain.delete({ where: { id: domainId } });
  }

  /** حذف کانفیگ Nginx + گواهی از طریق اسکریپت محدودشده در sudoers */
  private async deprovision(domain: string) {
    const scriptPath = this.config.get<string>('DEPROVISION_SCRIPT');
    if (!scriptPath) {
      this.logger.warn(
        `DEPROVISION_SCRIPT تنظیم نشده؛ کانفیگ Nginx برای ${domain} دستی باید پاک شود`,
      );
      return;
    }
    if (!DOMAIN_RE.test(domain)) return;

    try {
      await execFileAsync('sudo', [scriptPath, domain], { timeout: 60_000 });
      this.logger.log(`Deprovisioned ${domain}`);
    } catch (e) {
      // عمداً throw نمی‌کنیم: اگر پاک‌سازی سرور شکست بخورد، کاربر نباید
      // گیر کند و نتواند دامینش را از پنل حذف کند. لاگ برای پیگیری کافی است.
      this.logger.error(`deprovision failed for ${domain}: ${e.message}`);
    }
  }

  /**
   * چک DNS برای یک دامین. توسط job دوره‌ای فراخوانی می‌شود.
   * اگر A record به IP سرور یا CNAME صحیح اشاره کند => VERIFIED
   */
  async verifyDns(domainId: string): Promise<boolean> {
    const record = await this.prisma.domain.findUnique({
      where: { id: domainId },
    });
    if (!record) return false;

    const serverIp = this.config.get<string>('SERVER_IP');
    if (!serverIp) {
      this.logger.warn('SERVER_IP not configured; cannot verify A record');
      return false;
    }

    let verified = false;

    try {
      const addresses = await this.resolver.resolve4(record.domain);
      if (addresses.includes(serverIp)) verified = true;
      else if (addresses.length) {
        // پیام واضح‌تر از یک fail خاموش. مورد رایج: Cloudflare با ابر نارنجی
        // که آی‌پی خودش را برمی‌گرداند نه آی‌پی ما.
        this.logger.warn(
          `${record.domain} به ${addresses.join(', ')} اشاره می‌کند، انتظار ${serverIp}`,
        );
      }
    } catch {
      // ممکن است A record نباشد؛ CNAME را امتحان کن
    }

    if (!verified) {
      try {
        const platformDomain = this.config.get<string>('PLATFORM_DOMAIN');
        const cnames = await this.resolver.resolveCname(record.domain);
        if (cnames.some((c) => c.includes(`verify.${platformDomain}`))) {
          verified = true;
        }
      } catch {
        /* noop */
      }
    }

    if (!verified) return false;

    if (record.status !== 'VERIFIED') {
      await this.prisma.domain.update({
        where: { id: domainId },
        data: { status: 'VERIFIED', verifiedAt: new Date() },
      });
    }

    // پس از verify، صدور SSL را آغاز کن
    await this.provisionSsl(domainId).catch((e) =>
      this.logger.error(`SSL provisioning failed: ${e.message}`),
    );

    return true;
  }

  /**
   * صدور SSL و ساخت کانفیگ Nginx از طریق یک اسکریپت محدود با دسترسی sudo.
   * اسکریپت provision-domain.sh مسئول اجرای certbot و reload nginx است.
   *
   * امنیت: اپ مستقیماً certbot/nginx را اجرا نمی‌کند؛ فقط یک اسکریپت
   * مشخص با آرگومان دامین را صدا می‌زند که در sudoers محدود شده است.
   */
  async provisionSsl(domainId: string) {
    const record = await this.prisma.domain.findUnique({
      where: { id: domainId },
    });
    if (!record || record.status !== 'VERIFIED') return;
    if (record.sslStatus === 'ISSUED') return;

    // اعتبارسنجی مجدد فرمت دامین قبل از پاس‌دادن به اسکریپت
    if (!DOMAIN_RE.test(record.domain)) {
      throw new Error('Invalid domain format');
    }

    // backoff: Let's Encrypt سقف ۵ شکست اعتبارسنجی در ساعت دارد.
    // بدون این، scheduler هر ۵ دقیقه تلاش می‌کند و ظرف نیم‌ساعت
    // دامین را برای یک ساعت کامل بلاک می‌کند.
    const attempt = this.sslAttempts.get(domainId);
    if (attempt) {
      if (attempt.count >= MAX_SSL_ATTEMPTS) {
        this.logger.warn(
          `${record.domain}: سقف تلاش SSL پر شد؛ نیاز به بررسی دستی`,
        );
        return;
      }
      if (Date.now() - attempt.lastTry < SSL_RETRY_DELAY_MS) return;
    }

    this.sslAttempts.set(domainId, {
      count: (attempt?.count ?? 0) + 1,
      lastTry: Date.now(),
    });

    const scriptPath = this.config.get<string>('PROVISION_SCRIPT');
    if (!scriptPath) {
      throw new Error('PROVISION_SCRIPT تنظیم نشده است');
    }

    try {
      // اسکریپت با sudo و فقط با آرگومان دامین اجرا می‌شود
      await execFileAsync('sudo', [scriptPath, record.domain], {
        timeout: 180_000, // certbot گاهی کند است؛ ۲ دقیقه‌ی قبلی تنگ بود
      });
      await this.prisma.domain.update({
        where: { id: domainId },
        data: { sslStatus: 'ISSUED' },
      });
      this.sslAttempts.delete(domainId);
      this.logger.log(`SSL issued for ${record.domain}`);
    } catch (e) {
      await this.prisma.domain.update({
        where: { id: domainId },
        data: { sslStatus: 'FAILED' },
      });
      // stderr اسکریپت مهم‌ترین سرنخ است؛ حتماً لاگش کن
      this.logger.error(
        `provision failed for ${record.domain}: ${e.stderr || e.message}`,
      );
      throw e;
    }
  }

  /**
   * کارهای معوق برای job دوره‌ای.
   *
   * دو دسته:
   *  - PENDING_DNS  → هنوز باید DNS چک شود
   *  - VERIFIED ولی SSL صادر نشده → فقط صدور گواهی دوباره تلاش شود
   *
   * قبلاً فقط دسته‌ی اول برمی‌گشت، پس یک SSL شکست‌خورده تا ابد گیر می‌کرد.
   */
  pendingDomains() {
    return this.prisma.domain.findMany({
      where: {
        OR: [
          { status: 'PENDING_DNS' },
          {
            status: 'VERIFIED',
            sslStatus: { in: ['PENDING', 'FAILED'] },
          },
        ],
      },
      select: { id: true, status: true, domain: true },
    });
  }
}