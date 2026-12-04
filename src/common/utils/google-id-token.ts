import { UnauthorizedException } from '@nestjs/common';

export interface VerifiedGoogleIdentity {
  subject: string;
  email: string;
  name?: string;
}

/**
 * Google ID tokens are verified by Google's tokeninfo endpoint. The server
 * checks audience, issuer, expiry and verified email; client-supplied email
 * values are never trusted.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  clientId?: string,
): Promise<VerifiedGoogleIdentity> {
  if (!clientId) throw new UnauthorizedException('ورود گوگل در سرور پیکربندی نشده است');
  if (!idToken || idToken.length > 10_000) {
    throw new UnauthorizedException('توکن گوگل معتبر نیست');
  }

  let response: Response;
  try {
    response = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      { signal: AbortSignal.timeout(5_000) },
    );
  } catch {
    throw new UnauthorizedException('در حال حاضر امکان تأیید حساب گوگل وجود ندارد');
  }
  if (!response.ok) throw new UnauthorizedException('توکن گوگل معتبر نیست');

  const claims = (await response.json()) as Record<string, unknown>;
  const issuer = String(claims.iss ?? '');
  const expiresAt = Number(claims.exp ?? 0);
  const email = String(claims.email ?? '').trim().toLowerCase();
  if (
    claims.aud !== clientId ||
    !['accounts.google.com', 'https://accounts.google.com'].includes(issuer) ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= Math.floor(Date.now() / 1000) ||
    String(claims.email_verified).toLowerCase() !== 'true' ||
    !claims.sub ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new UnauthorizedException('حساب گوگل یا ایمیل تأییدشده نیست');
  }

  return {
    subject: String(claims.sub),
    email,
    name: typeof claims.name === 'string' ? claims.name.slice(0, 80) : undefined,
  };
}
