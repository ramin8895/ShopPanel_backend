import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AdminAnalyticsService, Range } from './admin-analytics.service';

export const EXPENSE_CATEGORIES = ['SERVER', 'SMS', 'MARKETING', 'SALARY', 'TOOLS', 'GATEWAY_FEE', 'TAX', 'OTHER'] as const;
export const EXPENSE_RECURRENCES = ['NONE', 'MONTHLY'] as const;
export type ExpenseCategoryKey = (typeof EXPENSE_CATEGORIES)[number];

const CATEGORY_LABEL: Record<string, string> = {
  SERVER: 'سرور و زیرساخت',
  SMS: 'پیامک و OTP',
  MARKETING: 'تبلیغات و بازاریابی',
  SALARY: 'حقوق و دستمزد',
  TOOLS: 'ابزار و نرم‌افزار',
  GATEWAY_FEE: 'کارمزد درگاه',
  TAX: 'مالیات و عوارض',
  OTHER: 'سایر',
};

const TEHRAN_OFFSET = 3.5 * 3_600_000;
const n = (v: unknown) => Number(v ?? 0);
const pct = (cur: number, prev: number): number | null =>
  prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : cur > 0 ? null : 0;

export interface ExpenseInput {
  title?: string;
  amount?: number;
  category?: string;
  date?: string;
  recurrence?: string;
  endsAt?: string | null;
  note?: string | null;
}

interface ExpenseRow {
  id: string;
  title: string;
  amount: unknown;
  category: string;
  date: Date;
  recurrence: string;
  endsAt: Date | null;
  note: string | null;
}

export interface Occurrence {
  /** شناسه‌ی تعریف هزینه (برای ویرایش/حذف) */
  id: string;
  title: string;
  amount: number;
  category: string;
  categoryLabel: string;
  date: Date;
  /** تاریخ شروع اصلی تعریف هزینه (برای فرم ویرایش؛ با date در تکرار ماهانه فرق دارد) */
  startDate: Date;
  recurrence: string;
  endsAt: Date | null;
  note: string | null;
}

/** ماه‌افزایی با حفظ روز ماه (۳۱ → آخر ماه کوتاه‌تر) */
function addMonths(d: Date, k: number): Date {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + k);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

@Injectable()
export class AdminFinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly analytics: AdminAnalyticsService,
  ) {}

  // ───────────── تکرار ماهانه ─────────────

  /** وقوع‌های یک هزینه در بازه‌ی [from, to) */
  private expand(e: ExpenseRow, from: Date, to: Date): Occurrence[] {
    const base = {
      id: e.id,
      title: e.title,
      amount: n(e.amount),
      category: e.category,
      categoryLabel: CATEGORY_LABEL[e.category] ?? e.category,
      startDate: e.date,
      recurrence: e.recurrence,
      endsAt: e.endsAt,
      note: e.note,
    };
    if (e.recurrence !== 'MONTHLY') {
      return e.date >= from && e.date < to ? [{ ...base, date: e.date }] : [];
    }
    const out: Occurrence[] = [];
    for (let k = 0; k < 600; k++) {
      const d = addMonths(e.date, k);
      if (d >= to) break;
      if (e.endsAt && d > e.endsAt) break;
      if (d >= from) out.push({ ...base, date: d });
    }
    return out;
  }

  private async occurrencesIn(from: Date, to: Date, filter: { category?: string; search?: string } = {}) {
    const rows = await this.prisma.platformExpense.findMany({
      where: {
        ...(filter.category ? { category: filter.category as any } : {}),
        ...(filter.search?.trim() ? { title: { contains: filter.search.trim(), mode: 'insensitive' as const } } : {}),
        OR: [
          { recurrence: 'NONE', date: { gte: from, lt: to } },
          { recurrence: 'MONTHLY', date: { lt: to }, OR: [{ endsAt: null }, { endsAt: { gte: from } }] },
        ],
      },
    });
    return (rows as ExpenseRow[]).flatMap((e) => this.expand(e, from, to));
  }

  // ───────────── خلاصه‌ی سود و زیان ─────────────

  async summary(range: Range) {
    const now = new Date();
    const sumPay = async (gte: Date, lt: Date) =>
      n(
        (
          await this.prisma.payment.aggregate({
            where: { status: 'SUCCESS', createdAt: { gte, lt } },
            _sum: { amount: true },
          })
        )._sum.amount,
      );

    const [revenue, prevRevenue, occ, prevOcc, series, fixedRows] = await Promise.all([
      sumPay(range.from, range.to),
      sumPay(range.prevFrom, range.prevTo),
      this.occurrencesIn(range.from, range.to),
      this.occurrencesIn(range.prevFrom, range.prevTo),
      this.analytics.timeSeries(range),
      // هزینه‌های ثابت ماهانه‌ی فعال همین الان
      this.prisma.platformExpense.findMany({
        where: { recurrence: 'MONTHLY', date: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
        select: { amount: true },
      }),
    ]);

    const expenses = occ.reduce((s, o) => s + o.amount, 0);
    const prevExpenses = prevOcc.reduce((s, o) => s + o.amount, 0);
    const profit = revenue - expenses;
    const prevProfit = prevRevenue - prevExpenses;

    // هزینه‌ها را در همان سطل‌های سری زمانی (روز/ماه به وقت تهران) جمع کن
    const monthly = range.granularity === 'month';
    const bucket = (d: Date) => {
      const t = new Date(d.getTime() + TEHRAN_OFFSET);
      const iso = t.toISOString().slice(0, 10);
      return monthly ? `${iso.slice(0, 7)}-01` : iso;
    };
    const expByBucket = new Map<string, number>();
    for (const o of occ) expByBucket.set(bucket(o.date), (expByBucket.get(bucket(o.date)) ?? 0) + o.amount);

    const byCat = new Map<string, { category: string; label: string; total: number; count: number }>();
    for (const o of occ) {
      const row = byCat.get(o.category) ?? { category: o.category, label: o.categoryLabel, total: 0, count: 0 };
      row.total += o.amount;
      row.count += 1;
      byCat.set(o.category, row);
    }

    return {
      range: { key: range.key, from: range.from, to: range.to, granularity: range.granularity },
      kpis: {
        revenue,
        revenueDelta: pct(revenue, prevRevenue),
        expenses,
        expensesDelta: pct(expenses, prevExpenses),
        profit,
        profitDelta: prevProfit > 0 ? pct(profit, prevProfit) : null,
        margin: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0,
        fixedMonthly: fixedRows.reduce((s: number, r: { amount: unknown }) => s + n(r.amount), 0),
      },
      series: series.map((p) => {
        const exp = expByBucket.get(p.date) ?? 0;
        return { date: p.date, revenue: p.revenue, expenses: exp, profit: p.revenue - exp };
      }),
      byCategory: [...byCat.values()].sort((a, b) => b.total - a.total),
    };
  }

  // ───────────── فهرست مخارج ─────────────

  async list(q: { category?: string; search?: string; page?: number; limit?: number }, range: Range) {
    const page = Math.max(1, q.page ?? 1);
    const limit = Math.min(100, Math.max(1, q.limit ?? 30));
    const all = (await this.occurrencesIn(range.from, range.to, q)).sort((a, b) => b.date.getTime() - a.date.getTime());
    return {
      total: all.length,
      page,
      pages: Math.max(1, Math.ceil(all.length / limit)),
      sum: all.reduce((s, o) => s + o.amount, 0),
      items: all.slice((page - 1) * limit, page * limit),
    };
  }

  async csv(q: { category?: string; search?: string }, range: Range): Promise<string> {
    const all = (await this.occurrencesIn(range.from, range.to, q)).sort((a, b) => b.date.getTime() - a.date.getTime());
    const head = ['تاریخ', 'عنوان', 'دسته', 'مبلغ (تومان)', 'تکرار', 'توضیح'];
    const lines = all.map((o) =>
      [
        o.date.toISOString().slice(0, 10),
        o.title,
        o.categoryLabel,
        o.amount,
        o.recurrence === 'MONTHLY' ? 'ماهانه' : 'یک‌بار',
        o.note ?? '',
      ]
        .map(csvCell)
        .join(','),
    );
    return '﻿' + [head.map(csvCell).join(','), ...lines].join('\r\n');
  }

  // ───────────── CRUD ─────────────

  private parseDate(v: string | null | undefined, label: string): Date | null {
    if (v == null || v === '') return null;
    const d = new Date(v);
    if (isNaN(d.getTime())) throw new BadRequestException(`${label} معتبر نیست`);
    return d;
  }

  private log(actor: AuthUser | undefined, action: string, id: string, meta?: Record<string, any>) {
    return this.audit.log({
      actorId: actor?.userId,
      actorEmail: actor?.email,
      role: actor?.role,
      action,
      targetType: 'PlatformExpense',
      targetId: id,
      meta,
    });
  }

  async create(dto: ExpenseInput, actor: AuthUser) {
    const date = this.parseDate(dto.date, 'تاریخ');
    if (!dto.title?.trim() || !date || !dto.amount) throw new BadRequestException('عنوان، مبلغ و تاریخ الزامی است');
    const recurrence = dto.recurrence === 'MONTHLY' ? 'MONTHLY' : 'NONE';
    const endsAt = recurrence === 'MONTHLY' ? this.parseDate(dto.endsAt, 'تاریخ پایان') : null;
    if (endsAt && endsAt < date) throw new BadRequestException('تاریخ پایان باید بعد از شروع باشد');
    const row = await this.prisma.platformExpense.create({
      data: {
        title: dto.title.trim(),
        amount: Math.round(dto.amount),
        category: (EXPENSE_CATEGORIES as readonly string[]).includes(dto.category ?? '') ? (dto.category as any) : 'OTHER',
        date,
        recurrence,
        endsAt,
        note: dto.note?.trim() || null,
        createdById: actor?.userId,
      },
    });
    await this.log(actor, 'expense.create', row.id, { title: row.title, amount: n(row.amount), category: row.category });
    return row;
  }

  async update(id: string, dto: ExpenseInput, actor: AuthUser) {
    const cur = await this.prisma.platformExpense.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('هزینه پیدا نشد');
    const data: Record<string, unknown> = {};
    if (dto.title !== undefined) {
      if (!dto.title.trim()) throw new BadRequestException('عنوان نباید خالی باشد');
      data.title = dto.title.trim();
    }
    if (dto.amount !== undefined) data.amount = Math.round(dto.amount);
    if (dto.category !== undefined && (EXPENSE_CATEGORIES as readonly string[]).includes(dto.category)) data.category = dto.category;
    if (dto.date !== undefined) data.date = this.parseDate(dto.date, 'تاریخ');
    if (dto.recurrence !== undefined) data.recurrence = dto.recurrence === 'MONTHLY' ? 'MONTHLY' : 'NONE';
    if (dto.note !== undefined) data.note = dto.note?.trim() || null;
    const rec = (data.recurrence ?? cur.recurrence) as string;
    if (dto.endsAt !== undefined || data.recurrence !== undefined) {
      data.endsAt = rec === 'MONTHLY' ? this.parseDate(dto.endsAt ?? (cur.endsAt ? cur.endsAt.toISOString() : null), 'تاریخ پایان') : null;
    }
    const start = (data.date as Date | undefined) ?? cur.date;
    if (data.endsAt && (data.endsAt as Date) < start) throw new BadRequestException('تاریخ پایان باید بعد از شروع باشد');
    const row = await this.prisma.platformExpense.update({ where: { id }, data });
    await this.log(actor, 'expense.update', id, { title: row.title, amount: n(row.amount) });
    return row;
  }

  async remove(id: string, actor: AuthUser) {
    const cur = await this.prisma.platformExpense.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('هزینه پیدا نشد');
    await this.prisma.platformExpense.delete({ where: { id } });
    await this.log(actor, 'expense.delete', id, { title: cur.title, amount: n(cur.amount) });
    return { ok: true };
  }
}
