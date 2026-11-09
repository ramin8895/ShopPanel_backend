import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { isIP } from 'net';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { scannerRule } from './scanner-paths';

const WINDOW_MS = 10 * 60_000;
const THRESHOLD = Number(process.env.SECURITY_AUTOBLOCK_THRESHOLD) || 5; // مجموع وزن‌ها در ۱۰ دقیقه
const BASE_HOURS = Number(process.env.SECURITY_AUTOBLOCK_HOURS) || 24;
const RELOAD_MS = 15_000;
const FLUSH_MS = 5_000;

export interface ReportInput {
  ip: string;
  source: 'api' | 'storefront' | 'panel' | 'admin';
  path: string;
  host?: string;
  method?: string;
  userAgent?: string;
}

/** IP خصوصی/loopback هرگز بلاک نمی‌شود (SSR، health-check، خود سرور) */
export function isPrivateIp(ip: string): boolean {
  const v = ip.replace(/^::ffff:/i, '');
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  const l = v.toLowerCase();
  return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
}

export function normalizeIp(ip: string): string {
  return ip.trim().replace(/^::ffff:/i, '');
}

@Injectable()
export class SecurityService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Security');
  /** ip → زمان انقضا (ms) یا null = دائمی */
  private blocked = new Map<string, number | null>();
  private allowed = new Set<string>();
  private hits = new Map<string, { t: number; w: number }[]>();
  private eventBuf: any[] = [];
  private blockedHits = new Map<string, number>();
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit() {
    await this.reload().catch((e) => this.log.error(`initial reload failed: ${e?.message}`));
    this.timers.push(setInterval(() => this.reload().catch(() => undefined), RELOAD_MS));
    this.timers.push(setInterval(() => this.flush().catch(() => undefined), FLUSH_MS));
  }

  async onModuleDestroy() {
    this.timers.forEach(clearInterval);
    await this.flush().catch(() => undefined);
  }

  // ---------- بررسی سریع (حافظه) ----------
  isBlocked(rawIp: string | undefined): boolean {
    if (!rawIp) return false;
    const ip = normalizeIp(rawIp);
    if (isPrivateIp(ip) || this.allowed.has(ip)) return false;
    if (!this.blocked.has(ip)) return false;
    const exp = this.blocked.get(ip);
    return exp === null || (exp as number) > Date.now();
  }

  noteBlockedHit(rawIp: string) {
    const ip = normalizeIp(rawIp);
    this.blockedHits.set(ip, (this.blockedHits.get(ip) ?? 0) + 1);
  }

  /** مسیر را بررسی می‌کند؛ اگر اسکنر بود ثبت می‌کند و true برمی‌گرداند */
  inspect(i: ReportInput): boolean {
    const hit = scannerRule(i.path);
    if (!hit) return false;
    this.record(i, hit.rule, hit.weight);
    return true;
  }

  private record(i: ReportInput, rule: string, weight: number) {
    const ip = normalizeIp(i.ip);
    if (!isIP(ip) || isPrivateIp(ip) || this.allowed.has(ip)) return;

    this.eventBuf.push({
      ip,
      source: i.source,
      rule,
      host: i.host?.slice(0, 200),
      method: i.method?.slice(0, 10),
      path: i.path.slice(0, 300),
      userAgent: i.userAgent?.slice(0, 300),
    });
    if (this.eventBuf.length > 2000) this.eventBuf.splice(0, this.eventBuf.length - 2000);

    const now = Date.now();
    const arr = (this.hits.get(ip) ?? []).filter((h) => now - h.t < WINDOW_MS);
    arr.push({ t: now, w: weight });
    this.hits.set(ip, arr);
    if (this.hits.size > 20_000) this.hits.clear(); // سقف حافظه

    if (!this.isBlocked(ip) && arr.reduce((s, h) => s + h.w, 0) >= THRESHOLD) {
      this.autoBlock(ip, `اسکنر: ${rule}`).catch((e) => this.log.error(`autoBlock failed: ${e?.message}`));
    }
  }

  private async autoBlock(ip: string, reason: string) {
    const prev = await this.prisma.blockedIp.findUnique({ where: { ip } });
    const strikes = (prev?.strikes ?? 0) + 1;
    // ۲۴ ساعت، بار دوم ۷ روز، بار سوم به بعد ۳۰ روز
    const hours = strikes <= 1 ? BASE_HOURS : strikes === 2 ? 24 * 7 : 24 * 30;
    const expiresAt = new Date(Date.now() + hours * 3_600_000);
    await this.prisma.blockedIp.upsert({
      where: { ip },
      create: { ip, reason, source: 'AUTO', strikes, expiresAt },
      update: { reason, source: 'AUTO', strikes, expiresAt },
    });
    this.blocked.set(ip, expiresAt.getTime());
    this.log.warn(`auto-blocked ${ip} for ${hours}h (${reason})`);
    await this.audit.log({
      action: 'security.autoblock',
      targetType: 'ip',
      targetId: ip,
      meta: { reason, hours, strikes },
    });
  }

  // ---------- ذخیره/بارگذاری ----------
  async reload() {
    const [blocks, allow] = await Promise.all([
      this.prisma.blockedIp.findMany({
        where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        select: { ip: true, expiresAt: true },
      }),
      this.prisma.allowedIp.findMany({ select: { ip: true } }),
    ]);
    this.blocked = new Map(blocks.map((b) => [b.ip, b.expiresAt ? b.expiresAt.getTime() : null]));
    this.allowed = new Set(allow.map((a) => a.ip));
  }

  async flush() {
    if (this.eventBuf.length) {
      const batch = this.eventBuf.splice(0, this.eventBuf.length);
      await this.prisma.securityEvent.createMany({ data: batch }).catch((e) => {
        this.log.error(`event flush failed: ${e?.message}`);
      });
    }
    if (this.blockedHits.size) {
      const m = this.blockedHits;
      this.blockedHits = new Map();
      for (const [ip, n] of m) {
        await this.prisma.blockedIp
          .updateMany({ where: { ip }, data: { hits: { increment: n }, lastHitAt: new Date() } })
          .catch(() => undefined);
      }
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async cleanup() {
    const events = new Date(Date.now() - 14 * 86_400_000);
    const expired = new Date(Date.now() - 60 * 86_400_000);
    await this.prisma.securityEvent.deleteMany({ where: { createdAt: { lt: events } } });
    await this.prisma.blockedIp.deleteMany({ where: { expiresAt: { lt: expired } } });
  }

  // ---------- API ادمین ----------
  async overview(hours: number) {
    await this.flush();
    const since = new Date(Date.now() - hours * 3_600_000);
    const [groups, byRule, total, uniq] = await Promise.all([
      this.prisma.securityEvent.groupBy({
        by: ['ip'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        _min: { createdAt: true },
        _max: { createdAt: true },
        orderBy: { _count: { ip: 'desc' } },
        take: 50,
      }),
      this.prisma.securityEvent.groupBy({
        by: ['rule'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        orderBy: { _count: { rule: 'desc' } },
        take: 10,
      }),
      this.prisma.securityEvent.count({ where: { createdAt: { gte: since } } }),
      this.prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(DISTINCT "ip")::int AS n FROM "SecurityEvent" WHERE "createdAt" >= ${since}`,
    ]);

    const ips = groups.map((g) => g.ip);
    const samples = ips.length
      ? await this.prisma.securityEvent.findMany({
          where: { ip: { in: ips }, createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          take: 1500,
          select: { ip: true, path: true, rule: true, source: true, host: true, userAgent: true },
        })
      : [];
    const byIp = new Map<string, { paths: Map<string, number>; rules: Set<string>; sources: Set<string>; hosts: Set<string>; ua?: string }>();
    for (const s of samples) {
      const e: { paths: Map<string, number>; rules: Set<string>; sources: Set<string>; hosts: Set<string>; ua?: string } =
        byIp.get(s.ip) ?? { paths: new Map(), rules: new Set(), sources: new Set(), hosts: new Set() };
      e.paths.set(s.path, (e.paths.get(s.path) ?? 0) + 1);
      e.rules.add(s.rule);
      e.sources.add(s.source);
      if (s.host) e.hosts.add(s.host);
      e.ua ??= s.userAgent ?? undefined;
      byIp.set(s.ip, e);
    }

    const suspicious = groups.map((g) => {
      const e = byIp.get(g.ip);
      return {
        ip: g.ip,
        count: g._count._all,
        firstSeen: g._min.createdAt,
        lastSeen: g._max.createdAt,
        topPaths: e ? [...e.paths.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([p]) => p) : [],
        rules: e ? [...e.rules] : [],
        sources: e ? [...e.sources] : [],
        hosts: e ? [...e.hosts].slice(0, 3) : [],
        userAgent: e?.ua ?? null,
        blocked: this.isBlocked(g.ip),
        allowed: this.allowed.has(g.ip),
      };
    });

    return {
      hours,
      totals: {
        events: total,
        uniqueIps: uniq[0]?.n ?? 0,
        blockedNow: [...this.blocked.entries()].filter(([, e]) => e === null || e > Date.now()).length,
      },
      topRules: byRule.map((r) => ({ rule: r.rule, count: r._count._all })),
      suspicious,
    };
  }

  listBlocked() {
    return this.prisma.blockedIp.findMany({
      where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  async block(
    ip: string,
    opts: { reason?: string; hours?: number },
    actor: { userId?: string; email?: string },
    actorIp?: string,
  ) {
    const clean = normalizeIp(ip);
    if (!isIP(clean)) throw new Error('INVALID_IP');
    if (isPrivateIp(clean)) throw new Error('PRIVATE_IP');
    if (this.allowed.has(clean)) throw new Error('ALLOWLISTED');
    if (actorIp && normalizeIp(actorIp) === clean) throw new Error('SELF_BLOCK');
    const expiresAt = opts.hours ? new Date(Date.now() + opts.hours * 3_600_000) : null;
    const row = await this.prisma.blockedIp.upsert({
      where: { ip: clean },
      create: { ip: clean, reason: opts.reason, source: 'MANUAL', expiresAt, createdById: actor.userId, createdByEmail: actor.email },
      update: { reason: opts.reason, source: 'MANUAL', expiresAt, createdById: actor.userId, createdByEmail: actor.email },
    });
    this.blocked.set(clean, expiresAt ? expiresAt.getTime() : null);
    await this.audit.log({ actorId: actor.userId, actorEmail: actor.email, role: 'SUPER_ADMIN', action: 'security.block', targetType: 'ip', targetId: clean, meta: { reason: opts.reason, hours: opts.hours ?? null } });
    return row;
  }

  async unblock(id: string, actor: { userId?: string; email?: string }) {
    const row = await this.prisma.blockedIp.findUnique({ where: { id } });
    if (!row) return { ok: true };
    await this.prisma.blockedIp.delete({ where: { id } });
    this.blocked.delete(row.ip);
    this.hits.delete(row.ip);
    await this.audit.log({ actorId: actor.userId, actorEmail: actor.email, role: 'SUPER_ADMIN', action: 'security.unblock', targetType: 'ip', targetId: row.ip });
    return { ok: true };
  }

  listAllowed() {
    return this.prisma.allowedIp.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async allow(ip: string, label: string | undefined, actor: { userId?: string; email?: string }) {
    const clean = normalizeIp(ip);
    if (!isIP(clean)) throw new Error('INVALID_IP');
    const row = await this.prisma.allowedIp.upsert({ where: { ip: clean }, create: { ip: clean, label }, update: { label } });
    // لیست سفید قوی‌تر از بلاک است: اگر بلاک بود برداشته شود
    await this.prisma.blockedIp.deleteMany({ where: { ip: clean } });
    this.blocked.delete(clean);
    this.allowed.add(clean);
    await this.audit.log({ actorId: actor.userId, actorEmail: actor.email, role: 'SUPER_ADMIN', action: 'security.allow', targetType: 'ip', targetId: clean, meta: { label } });
    return row;
  }

  async removeAllowed(id: string, actor: { userId?: string; email?: string }) {
    const row = await this.prisma.allowedIp.findUnique({ where: { id } });
    if (!row) return { ok: true };
    await this.prisma.allowedIp.delete({ where: { id } });
    this.allowed.delete(row.ip);
    await this.audit.log({ actorId: actor.userId, actorEmail: actor.email, role: 'SUPER_ADMIN', action: 'security.allow.remove', targetType: 'ip', targetId: row.ip });
    return { ok: true };
  }

  /** برای استورفرانت/پنل و اسکریپت nginx */
  async exportBlocklist() {
    const now = Date.now();
    return {
      ips: [...this.blocked.entries()].filter(([, e]) => e === null || e > now).map(([ip]) => ip).filter((ip) => !this.allowed.has(ip)),
      allow: [...this.allowed],
    };
  }
}
