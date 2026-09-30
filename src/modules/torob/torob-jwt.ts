import { createPublicKey, KeyObject, verify } from 'crypto';

/**
 * اعتبارسنجی JWT درخواست‌های ترب (Torob API v3).
 * مرجع: https://github.com/Torob/Torob-Sync/blob/master/torob_api_token_guide.md
 *
 * - الگوریتم EdDSA (ed25519) با کلید عمومی ثابت ترب
 * - exp / nbf بر حسب ثانیه
 * - aud باید دقیقاً با hostname فروشگاه (همان Host درخواست) برابر باشد؛ این
 *   جلوی استفاده‌ی توکنِ صادرشده برای فروشگاه دیگر را می‌گیرد.
 *
 * بدون وابستگی خارجی: crypto خود Node از Ed25519 پشتیبانی می‌کند.
 */
export const TOROB_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAt6Mu4T0pBORY11W+QeM35UsmLO3vsf+6yKpFDEImFk0=
-----END PUBLIC KEY-----`;

/** تحمل اختلاف ساعت سرور (ثانیه) — ترب تأکید دارد ساعت سرور با NTP هماهنگ باشد */
const CLOCK_SKEW_SEC = 30;

let cachedKey: KeyObject | null = null;
function torobKey(pem?: string): KeyObject {
  if (pem) return createPublicKey(pem);
  if (!cachedKey) cachedKey = createPublicKey(TOROB_PUBLIC_KEY_PEM);
  return cachedKey;
}

export class TorobTokenError extends Error {}

function b64urlDecode(part: string): Buffer {
  return Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

export interface TorobJwtPayload {
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  [k: string]: unknown;
}

/**
 * توکن را بررسی می‌کند و payload را برمی‌گرداند؛ در صورت نامعتبر بودن TorobTokenError.
 * @param expectedAud hostname فروشگاه (با پورت اگر غیر پیش‌فرض باشد)
 * @param opts.publicKeyPem فقط برای تست (کلید ترب پیش‌فرض است)
 */
export function verifyTorobToken(
  token: string | undefined,
  expectedAud: string,
  opts: { publicKeyPem?: string; now?: number } = {},
): TorobJwtPayload {
  if (!token) throw new TorobTokenError('X-Torob-Token header is missing');

  const parts = token.trim().split('.');
  if (parts.length !== 3) throw new TorobTokenError('malformed token');
  const [h, p, sig] = parts;

  let header: { alg?: string };
  let payload: TorobJwtPayload;
  try {
    header = JSON.parse(b64urlDecode(h).toString('utf8'));
    payload = JSON.parse(b64urlDecode(p).toString('utf8'));
  } catch {
    throw new TorobTokenError('malformed token');
  }

  // فقط EdDSA — جلوی حمله‌ی alg=none / HS256 با کلید عمومی
  if (header.alg !== 'EdDSA') throw new TorobTokenError('invalid algorithm');

  const ok = verify(
    null,
    Buffer.from(`${h}.${p}`),
    torobKey(opts.publicKeyPem),
    b64urlDecode(sig),
  );
  if (!ok) throw new TorobTokenError('invalid signature');

  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (typeof payload.exp !== 'number') throw new TorobTokenError('exp is required');
  if (now > payload.exp + CLOCK_SKEW_SEC) throw new TorobTokenError('token expired');
  if (typeof payload.nbf === 'number' && now + CLOCK_SKEW_SEC < payload.nbf) {
    throw new TorobTokenError('token not yet valid');
  }

  const want = expectedAud.toLowerCase();
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.some((a) => typeof a === 'string' && a.toLowerCase() === want)) {
    throw new TorobTokenError('audience mismatch');
  }

  return payload;
}
