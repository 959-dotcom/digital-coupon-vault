import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SessionUser } from './types';

export const HUB_COOKIE = 'vantage_hub';
export const HUB_COOKIE_MAX_AGE = 60;

const ROLES = new Set(['SUPER_ADMIN', 'MASTER_PARTNER', 'PARTNER', 'MEMBER']);

export type HubBridgeSession = {
  accessToken: string;
  user: SessionUser;
};

export function sealHubSession(secret: string, session: HubBridgeSession): string {
  const body = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function openHubSession(secret: string, sealed: string): HubBridgeSession | null {
  const dot = sealed.lastIndexOf('.');
  if (dot <= 0) {
    return null;
  }
  const body = sealed.slice(0, dot);
  const signature = sealed.slice(dot + 1);
  if (!isBase64Url(body) || !isBase64Url(signature)) {
    return null;
  }
  const expected = createHmac('sha256', secret).update(body).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
    return isHubSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function isHubSession(value: unknown): value is HubBridgeSession {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const row = value as Record<string, unknown>;
  if (typeof row.accessToken !== 'string' || row.accessToken.length < 20) {
    return false;
  }
  const user = row.user;
  if (!user || typeof user !== 'object') {
    return false;
  }
  const record = user as Record<string, unknown>;
  if (typeof record.userId !== 'string' || record.userId.length === 0) {
    return false;
  }
  if (typeof record.email !== 'string' || typeof record.displayName !== 'string') {
    return false;
  }
  if (typeof record.role !== 'string' || !ROLES.has(record.role)) {
    return false;
  }
  if (record.partnerId !== null && typeof record.partnerId !== 'string') {
    return false;
  }
  return true;
}

function isBase64Url(value: string): boolean {
  return value.length > 0 && /^[A-Za-z0-9_-]+$/.test(value);
}
