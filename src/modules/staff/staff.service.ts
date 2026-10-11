import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import { PlanAccessService } from '../plans/plan-access.service';

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
    private readonly access: PlanAccessService,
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
        user: { select: { id: true, email: true, fullName: true } },
      },
    });
    return members.map((m) => ({
      id: m.id,
      role: m.role,
      createdAt: m.createdAt,
      email: m.user.email,
      fullName: m.user.fullName,
    }));
  }

  /**
   * افزودن کارمند با ایمیل. اگر کاربر وجود نداشته باشد ساخته می‌شود
   * (با رمز عبور داده‌شده). مالک نمی‌تواند خودش را اضافه کند.
   */
  async add(dto: {
    email: string;
    password?: string;
    fullName?: string;
    role?: string;
  }) {
    const tenantId = this.tenantId();
    const email = dto.email.toLowerCase().trim();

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

    let user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      if (!dto.password || dto.password.length < 6) {
        throw new BadRequestException(
          'برای کاربر جدید، رمز عبور حداقل ۶ کاراکتر لازم است',
        );
      }
      user = await this.prisma.user.create({
        data: {
          email,
          passwordHash: await bcrypt.hash(dto.password, 10),
          fullName: dto.fullName,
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
    return { id: member.id, email: user.email, role: member.role };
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
