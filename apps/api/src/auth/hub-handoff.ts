import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_TOKEN_LENGTH = 2048;
const LIFETIME_SECONDS = 60;
const SKEW_SECONDS = 15;
const VERSION = 'v1';

export type HubHandoffClaims = {
  iss: 'db357-hub';
  aud: 'coupon';
  email: string;
  iat: number;
  exp: number;
  jti: string;
};

export type HubHandoffFailure = 'secret' | 'length' | 'malformed' | 'signature' | 'claims' | 'expired';

export type HubHandoffResult =
  | { ok: true; claims: HubHandoffClaims }
  | { ok: false; reason: HubHandoffFailure };

/**
 * Hub signs `v1.` + base64url(JSON) with HMAC-SHA256.
 * The secret must already be trimmed: leading or trailing whitespace is rejected,
 * and the value is never trimmed before use.
 */
export function readHandoffSecret(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  if (value.length < 32 || value !== value.trim()) {
    return null;
  }
  return value;
}

export function verifyHubHandoffToken(token: string, secret: string | null, nowSeconds: number): HubHandoffResult {
  const key = readHandoffSecret(secret);
  if (!key) {
    return { ok: false, reason: 'secret' };
  }
  if (typeof token !== 'string') {
    return { ok: false, reason: 'malformed' };
  }
  if (token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, reason: 'length' };
  }

  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION) {
    return { ok: false, reason: 'malformed' };
  }
  const body = parts[1] ?? '';
  const signature = parts[2] ?? '';
  const payload = decodeBase64Url(body);
  const actual = decodeBase64Url(signature);
  if (!payload || !actual) {
    return { ok: false, reason: 'malformed' };
  }

  const expected = createHmac('sha256', key).update(`${VERSION}.${body}`).digest();
  if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) {
    return { ok: false, reason: 'signature' };
  }

  const claims = readClaims(decodeJson(payload));
  if (!claims) {
    return { ok: false, reason: 'claims' };
  }
  if (!Number.isSafeInteger(nowSeconds) || claims.iat > nowSeconds + SKEW_SECONDS || nowSeconds > claims.exp + SKEW_SECONDS) {
    return { ok: false, reason: 'expired' };
  }
  return { ok: true, claims };
}

function readClaims(value: unknown): HubHandoffClaims | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (row.iss !== 'db357-hub' || row.aud !== 'coupon') {
    return null;
  }
  if (!isLowerEmail(row.email)) {
    return null;
  }
  if (typeof row.iat !== 'number' || typeof row.exp !== 'number') {
    return null;
  }
  if (!Number.isSafeInteger(row.iat) || !Number.isSafeInteger(row.exp) || row.exp - row.iat !== LIFETIME_SECONDS) {
    return null;
  }
  if (typeof row.jti !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(row.jti)) {
    return null;
  }
  return {
    iss: 'db357-hub',
    aud: 'coupon',
    email: row.email,
    iat: row.iat,
    exp: row.exp,
    jti: row.jti,
  };
}

function isLowerEmail(email: unknown): email is string {
  if (typeof email !== 'string' || email.length < 3 || email.length > 180) {
    return false;
  }
  if (email !== email.toLowerCase() || /\s/.test(email)) {
    return false;
  }
  const at = email.indexOf('@');
  return at > 0 && at === email.lastIndexOf('@') && at < email.length - 1;
}

function decodeJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

function decodeBase64Url(segment: string): Buffer | null {
  if (segment.length === 0 || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    return null;
  }
  const bytes = Buffer.from(segment, 'base64url');
  if (bytes.length === 0 || bytes.toString('base64url') !== segment) {
    return null;
  }
  return bytes;
}
