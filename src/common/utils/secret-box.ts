import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { Logger } from '@nestjs/common';

/**
 * رمزنگاری متقارن برای اسرار درگاه‌ها (client_secret، رمز عبور مرچنت).
 * AES-256-GCM، قالب خروجی: v1:<iv>:<tag>:<ciphertext> (base64url).
 *
 * کلید از PAYMENT_SECRET_KEY (۳۲ بایت hex یا base64) خوانده می‌شود. اگر نباشد
 * از JWT_SECRET مشتق می‌شود — کار می‌کند ولی چرخاندن JWT_SECRET یعنی از
 * دست رفتن همه‌ی اسرار ذخیره‌شده، پس در production حتماً PAYMENT_SECRET_KEY بگذار.
 */
const logger = new Logger('SecretBox');
let warned = false;

function key(): Buffer {
  const raw = process.env.PAYMENT_SECRET_KEY?.trim();
  if (raw) {
    const buf = /^[0-9a-f]{64}$/i.test(raw)
      ? Buffer.from(raw, 'hex')
      : Buffer.from(raw, 'base64');
    if (buf.length === 32) return buf;
    throw new Error('PAYMENT_SECRET_KEY must be 32 bytes (64 hex chars or base64)');
  }
  const fallback = process.env.JWT_SECRET;
  if (!fallback) throw new Error('PAYMENT_SECRET_KEY (or JWT_SECRET) is not set');
  if (!warned) {
    warned = true;
    logger.warn('PAYMENT_SECRET_KEY تنظیم نشده؛ کلید از JWT_SECRET مشتق شد.');
  }
  return createHash('sha256').update(`nexcart-payment:${fallback}`).digest();
}

export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), enc].map((x) => (typeof x === 'string' ? x : x.toString('base64url'))).join(':');
}

export function openSecret(sealed: string): string {
  const [v, iv, tag, enc] = sealed.split(':');
  if (v !== 'v1' || !iv || !tag || !enc) throw new Error('invalid sealed secret');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'), {
    authTagLength: 16,
  });
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
}
