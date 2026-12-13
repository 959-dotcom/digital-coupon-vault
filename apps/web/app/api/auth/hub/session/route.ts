import { NextRequest, NextResponse } from 'next/server';
import { HUB_COOKIE, openHubSession } from '@/lib/hub-session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET(request: NextRequest) {
  const secret = process.env.HMAC_SECRET;
  const sealed = request.cookies.get(HUB_COOKIE)?.value;
  if (!secret || !sealed) {
    return NextResponse.json({ message: 'HUB_HANDOFF_INVALID' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  const session = openHubSession(secret, sealed);
  if (!session) {
    return NextResponse.json({ message: 'HUB_HANDOFF_INVALID' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json(session, { headers: { 'Cache-Control': 'no-store' } });
}

export function POST() {
  const response = NextResponse.json({ cleared: true }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set({
    name: HUB_COOKIE,
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}
