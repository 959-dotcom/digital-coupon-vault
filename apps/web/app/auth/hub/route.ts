import { createHmac, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { HUB_COOKIE, HUB_COOKIE_MAX_AGE, isHubSession, sealHubSession, type HubBridgeSession } from '@/lib/hub-session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const API = process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:4000';

export function GET(request: NextRequest) {
  return loginRedirect(request);
}

export async function POST(request: NextRequest) {
  const token = await readToken(request);
  if (!token) {
    return loginRedirect(request);
  }
  const session = await exchange(token);
  const secret = process.env.HMAC_SECRET;
  if (!session || !secret) {
    return loginRedirect(request);
  }
  const response = redirectTo(request, '/auth/hub/continue');
  response.cookies.set({
    name: HUB_COOKIE,
    value: sealHubSession(secret, session),
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: HUB_COOKIE_MAX_AGE,
  });
  return response;
}

async function readToken(request: NextRequest): Promise<string | null> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.includes('application/x-www-form-urlencoded')) {
    return null;
  }
  try {
    const token = new URLSearchParams(await request.text()).get('token');
    if (!token || token.length > 2048) {
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

async function exchange(token: string): Promise<HubBridgeSession | null> {
  const secret = process.env.HMAC_SECRET;
  if (!secret) {
    return null;
  }
  const method = 'POST';
  const pathname = '/auth/hub';
  const rawBody = JSON.stringify({ token });
  const timestamp = Date.now().toString();
  const nonce = randomUUID();
  const payload = `${method}|${pathname}|${timestamp}|${nonce}|${rawBody}`;
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  try {
    const upstream = await fetch(`${API}${pathname}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-timestamp': timestamp,
        'x-nonce': nonce,
        'x-signature': signature,
      },
      body: rawBody,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!upstream.ok) {
      return null;
    }
    const body = (await upstream.json()) as unknown;
    return isHubSession(body) ? body : null;
  } catch {
    return null;
  }
}

function loginRedirect(request: NextRequest) {
  return redirectTo(request, '/login', { error: 'hub' });
}

function redirectTo(request: NextRequest, pathname: string, query?: Record<string, string>) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = '';
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value);
  }
  const response = NextResponse.redirect(url, 303);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
