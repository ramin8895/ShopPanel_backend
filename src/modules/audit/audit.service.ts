import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

export interface AuditEntry {
  actorId?: string;
  actorEmail?: string;
  role?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  tenantId?: string;
  meta?: Record<string, any>;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** ثبت یک رویداد. خطای لاگ نباید جریان اصلی را بشکند. */
  async log(entry: AuditEntry) {
    try {
      await this.prisma.auditLog.create({ data: entry as any });
    } catch {
      /* noop */
    }
  }

  list(limit = 100) {
    return this.prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }
}
