import { PrismaClient } from '@prisma/client';
import {
  DEFAULT_GATEWAY,
  isSandboxMerchant,
  normalizePaymentInput,
} from './gateways/gateway.factory';

/**
 * هر فروشگاه می‌تواند چند درگاه آنلاین هم‌زمان داشته باشد (یک ردیف PaymentSetting
 * برای هر درگاه). این فایل منطق مشترکِ پنل فروشنده، ادمین و پرداخت است تا
 * «درگاه پیش‌فرض» همه‌جا یک‌جور تعیین شود.
 */
export interface PaymentRow {
  gateway: string;
  merchantId: string | null;
  enabled: boolean;
  testMode: boolean;
  sortOrder: number;
  isDefault: boolean;
}

export function sortPaymentRows<T extends { sortOrder: number; gateway: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.gateway.localeCompare(b.gateway));
}

/** ردیف‌های فعال، با ترتیب نمایش: پیش‌فرض اول، بعد بر اساس sortOrder */
export function enabledPaymentRows<T extends PaymentRow>(rows: T[]): T[] {
  const enabled = sortPaymentRows(rows.filter((r) => r.enabled));
  const def = enabled.find((r) => r.isDefault);
  return def ? [def, ...enabled.filter((r) => r !== def)] : enabled;
}

/** درگاه اصلی فروشگاه: پیش‌فرضِ فعال، وگرنه اولین فعال؛ null اگر هیچ درگاه آنلاینی فعال نیست */
export function primaryPaymentRow<T extends PaymentRow>(rows: T[]): T | null {
  return enabledPaymentRows(rows)[0] ?? null;
}

/** ردیفی که فرم‌های قدیمی (تک‌درگاهی) نشان می‌دهند: اصلی، وگرنه اولین ردیف */
export function legacyPaymentRow<T extends PaymentRow>(rows: T[]): T | null {
  return primaryPaymentRow(rows) ?? sortPaymentRows(rows)[0] ?? null;
}

export function paymentRowView<T extends PaymentRow>(r: T) {
  return { ...r, sandbox: !r.testMode && isSandboxMerchant(r.gateway, r.merchantId) };
}

export async function listPaymentRows(prisma: PrismaClient, tenantId: string) {
  const rows = await prisma.paymentSetting.findMany({ where: { tenantId } });
  return sortPaymentRows(rows);
}

/**
 * ذخیره‌ی تنظیمات یک درگاه (upsert بر اساس gateway) و نگه‌داشتن قاعده‌ی «پیش‌فرض»:
 *  - حداکثر یک درگاه پیش‌فرض، و تا وقتی درگاه فعالی هست حتماً یکی پیش‌فرض است
 *  - غیرفعال‌کردن درگاه پیش‌فرض، پیش‌فرض را به درگاه فعال بعدی می‌دهد
 * ردیف هرگز پاک نمی‌شود (سفارش‌های در جریان باید بعد از بازگشت از درگاه verify شوند)؛
 * «حذف» یعنی enabled=false.
 */
export async function savePaymentRow(
  prisma: PrismaClient,
  tenantId: string,
  input: {
    gateway?: string;
    merchantId?: string | null;
    enabled?: boolean;
    testMode?: boolean;
    isDefault?: boolean;
    sortOrder?: number;
  },
) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.paymentSetting.findMany({ where: { tenantId } });
    const gateway = input.gateway ?? legacyPaymentRow(rows)?.gateway ?? DEFAULT_GATEWAY;
    const current = rows.find((r) => r.gateway === gateway);
    const next = normalizePaymentInput(
      { ...input, gateway },
      {
        gateway,
        merchantId: current?.merchantId ?? null,
        enabled: current?.enabled ?? false,
        testMode: current?.testMode ?? true,
      },
    );
    const sortOrder = input.sortOrder ?? current?.sortOrder ?? rows.length;
    await tx.paymentSetting.upsert({
      where: { tenantId_gateway: { tenantId, gateway } },
      create: { tenantId, ...next, sortOrder, isDefault: false },
      update: { ...next, sortOrder },
    });

    // پیش‌فرض را یک‌دست کن
    const all = await tx.paymentSetting.findMany({ where: { tenantId } });
    const enabled = enabledPaymentRows(all);
    const def =
      input.isDefault === true && next.enabled
        ? gateway
        : (enabled.find((r) => r.isDefault)?.gateway ?? enabled[0]?.gateway ?? null);
    await tx.paymentSetting.updateMany({
      where: { tenantId, isDefault: true, ...(def ? { gateway: { not: def } } : {}) },
      data: { isDefault: false },
    });
    if (def) {
      await tx.paymentSetting.update({
        where: { tenantId_gateway: { tenantId, gateway: def } },
        data: { isDefault: true },
      });
    }
    return sortPaymentRows(await tx.paymentSetting.findMany({ where: { tenantId } }));
  });
}
