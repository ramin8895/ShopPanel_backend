import {
  Injectable,
  ConflictException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { AddDomainDto } from './dto/domain.dto';
import { promises as dns } from 'dns';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

@Injectable()
export class DomainsService {
  private readonly logger = new Logger(DomainsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** کاربر دامین خود را اضافه می‌کند؛ رکورد PENDING_DNS ساخته می‌شود */
  async addDomain(tenantId: string, dto: AddDomainDto) {
    const domain = dto.domain.toLowerCase();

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

  private buildDnsInstructions(domain: string) {
    const serverIp = this.config.get<string>('SERVER_IP');
    const platformDomain = this.config.get<string>('PLATFORM_DOMAIN');
    return {
      optionA: {
        type: 'A',
        host: '@',
        value: serverIp,
        note: 'رکورد A را به آی‌پی سرور اشاره دهید',
      },
      optionB: {
        type: 'CNAME',
        host: 'www',
        value: `verify.${platformDomain}`,
        note: 'یا از CNAME استفاده کنید',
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
    const verified = await this.verifyDns(domainId);
    return { verified };
  }

  async remove(tenantId: string, domainId: string) {
    const record = await this.prisma.domain.findUnique({
      where: { id: domainId },
    });
    if (!record || record.tenantId !== tenantId) {
      throw new NotFoundException('دامین پیدا نشد');
    }
    // نکته: حذف کانفیگ Nginx مربوطه هم باید اینجا انجام شود (در provision script)
    return this.prisma.domain.delete({ where: { id: domainId } });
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
    let verified = false;

    if (!serverIp) {
      this.logger.warn('SERVER_IP not configured; cannot verify A record');
    }

    try {
      const addresses = await dns.resolve4(record.domain);
      if (serverIp && addresses.includes(serverIp)) verified = true;
    } catch {
      // ممکن است A record نباشد؛ CNAME را امتحان کن
    }

    if (!verified) {
      try {
        const platformDomain = this.config.get<string>('PLATFORM_DOMAIN');
        const cnames = await dns.resolveCname(record.domain);
        if (cnames.some((c) => c.includes(`verify.${platformDomain}`))) {
          verified = true;
        }
      } catch {
        /* noop */
      }
    }

    if (verified) {
      await this.prisma.domain.update({
        where: { id: domainId },
        data: { status: 'VERIFIED', verifiedAt: new Date() },
      });
      // پس از verify، صدور SSL را آغاز کن
      await this.provisionSsl(domainId).catch((e) =>
        this.logger.error(`SSL provisioning failed: ${e.message}`),
      );
    }

    return verified;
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

    const scriptPath = this.config.get<string>('PROVISION_SCRIPT');

    // اعتبارسنجی مجدد فرمت دامین قبل از پاس‌دادن به shell (جلوگیری از injection)
    if (!/^([a-zA-Z0-9-_]+\.)+[a-zA-Z]{2,}$/.test(record.domain)) {
      throw new Error('Invalid domain format');
    }

    try {
      // اسکریپت با sudo و فقط با آرگومان دامین اجرا می‌شود
      await execAsync(`sudo ${scriptPath} ${record.domain}`, {
        timeout: 120_000,
      });
      await this.prisma.domain.update({
        where: { id: domainId },
        data: { sslStatus: 'ISSUED' },
      });
      this.logger.log(`SSL issued for ${record.domain}`);
    } catch (e) {
      await this.prisma.domain.update({
        where: { id: domainId },
        data: { sslStatus: 'FAILED' },
      });
      throw e;
    }
  }

  /** دامین‌های منتظر تایید (برای job دوره‌ای) */
  pendingDomains() {
    return this.prisma.domain.findMany({
      where: { status: 'PENDING_DNS' },
      select: { id: true },
    });
  }
}
