import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { ClsService } from 'nestjs-cls';
import { normalizePhone } from '../auth/otp.service';
import { isPlaceholderEmail, sellerPlaceholderEmail } from '../../common/utils/seller-email';
import { PrismaService } from '../../prisma/prisma.service';
import { PlanAccessService } from '../plans/plan-access.service';

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly access: PlanAccessService,
    private readonly config: ConfigService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  /** فهرست کارمندان فروشگاه فعلی */
  async list() {
    const members = await this.prisma.tenantMember.findMany({
      where: { tenantId: this.tenantId() },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        role: true,
        createdAt: true,
        user: { select: { id: true, email: true, fullName: true, phone: true } },
      },
    });
    return members.map((m) => ({
      id: m.id,
      role: m.role,
      createdAt: m.createdAt,
      email: isPlaceholderEmail(m.user.email) ? null : m.user.email,
      phone: m.user.phone,
      fullName: m.user.fullName,
    }));
  }

  /**
   * افزودن کارمند با شماره موبایل. اگر حسابی با این شماره نیست ساخته می‌شود؛
   * کارمند بعداً خودش با همان شماره و کد پیامکی وارد پنل می‌شود (رمزی در کار نیست).
   */
  async add(dto: { phone: string; fullName?: string; role?: string }) {
    const tenantId = this.tenantId();
    const phone = normalizePhone(
      String(dto.phone ?? '').replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))),
    );
    if (!/^09\d{9}$/.test(phone)) {
      throw new BadRequestException('شماره موبایل معتبر نیست (مثال: 09123456789)');
    }

    // سقف کاربر پنل طبق پلن (مالک هم یک کاربر حساب می‌شود)
    const maxUsers = (await this.access.get(tenantId)).limits.users;
    if (maxUsers != null) {
      const members = await this.prisma.tenantMember.count({ where: { tenantId } });
      if (members + 1 >= maxUsers) throw PlanAccessService.limitError('users', maxUsers);
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { ownerId: true },
    });

    let user = await this.prisma.user.findUnique({ where: { phone } });
    if (user?.role === 'SUPER_ADMIN') {
      throw new BadRequestException('این شماره قابل افزودن نیست');
    }
    if (!user) {
      const domain = this.config.get<string>('PLATFORM_DOMAIN') ?? this.config.get<string>('platformDomain') ?? 'nexcart.ir';
      user = await this.prisma.user.create({
        data: {
          email: sellerPlaceholderEmail(phone, domain),
          phone,
          passwordHash: await bcrypt.hash(randomBytes(24).toString('hex'), 10),
          fullName: dto.fullName?.trim() || null,
          role: 'OWNER',
        },
      });
    }

    if (user.id === tenant?.ownerId) {
      throw new BadRequestException('مالک فروشگاه از قبل دسترسی کامل دارد');
    }

    const existing = await this.prisma.tenantMember.findUnique({
      where: { tenantId_userId: { tenantId, userId: user.id } },
    });
    if (existing) throw new BadRequestException('این کاربر قبلاً کارمند است');

    const member = await this.prisma.tenantMember.create({
      data: { tenantId, userId: user.id, role: dto.role ?? 'STAFF' },
    });
    return { id: member.id, phone: user.phone, fullName: user.fullName, role: member.role };
  }

  async remove(id: string) {
    const member = await this.prisma.tenantMember.findFirst({
      where: { id, tenantId: this.tenantId() },
    });
    if (!member) throw new NotFoundException('کارمند پیدا نشد');
    await this.prisma.tenantMember.delete({ where: { id } });
    return { ok: true };
  }
}
