import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { AuthService } from '../src/auth/auth.service.js';
import { DomainError } from '../src/common/domain-error.js';
import { readHandoffSecret, verifyHubHandoffToken, type HubHandoffClaims } from '../src/auth/hub-handoff.js';

const SECRET = '0123456789abcdef0123456789abcdef';
const NOW = 1_700_000_000;

const CLAIMS: HubHandoffClaims = {
  iss: 'db357-hub',
  aud: 'coupon',
  email: 'user@db357.com',
  iat: NOW,
  exp: NOW + 60,
  jti: 'abcdefghij123456',
};

const VECTOR =
  'v1.eyJpc3MiOiJkYjM1Ny1odWIiLCJhdWQiOiJjb3Vwb24iLCJlbWFpbCI6InVzZXJAZGIzNTcuY29tIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjE3MDAwMDAwNjAsImp0aSI6ImFiY2RlZmdoaWoxMjM0NTYifQ.-brU-AG2K88xQVGdoJrCM8_X72t5TWLoFwXThMFj4AE';

function sign(secret: string, claims: Record<string, unknown>, message?: (body: string) => string): string {
  const body = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const mac = createHmac('sha256', secret)
    .update(message ? message(body) : `v1.${body}`)
    .digest('base64url');
  return `v1.${body}.${mac}`;
}

test('the fixed Hub vector verifies at iat', () => {
  assert.equal(sign(SECRET, CLAIMS), VECTOR);
  const result = verifyHubHandoffToken(VECTOR, SECRET, NOW);
  assert.deepEqual(result, { ok: true, claims: CLAIMS });
});

test('a 32 character secret is accepted and a shorter one is not', () => {
  assert.equal(readHandoffSecret('a'.repeat(32)), 'a'.repeat(32));
  assert.equal(readHandoffSecret('a'.repeat(31)), null);
  assert.equal(readHandoffSecret(undefined), null);
  assert.equal(readHandoffSecret(null), null);
});

test('leading or trailing whitespace rejects the secret instead of trimming it', () => {
  const padded = ` ${SECRET} `;
  assert.equal(padded.trim(), SECRET);
  assert.equal(readHandoffSecret(padded), null);
  assert.equal(readHandoffSecret(`${SECRET}\n`), null);
  const result = verifyHubHandoffToken(VECTOR, padded, NOW);
  assert.deepEqual(result, { ok: false, reason: 'secret' });
});

test('clock skew of 15 seconds is inclusive on both ends', () => {
  assert.equal(verifyHubHandoffToken(VECTOR, SECRET, CLAIMS.iat - 15).ok, true);
  assert.equal(verifyHubHandoffToken(VECTOR, SECRET, CLAIMS.exp + 15).ok, true);
  assert.deepEqual(verifyHubHandoffToken(VECTOR, SECRET, CLAIMS.iat - 16), { ok: false, reason: 'expired' });
  assert.deepEqual(verifyHubHandoffToken(VECTOR, SECRET, CLAIMS.exp + 16), { ok: false, reason: 'expired' });
});

test('lifetime must be exactly 60 seconds', () => {
  const claims = { ...CLAIMS, exp: CLAIMS.iat + 61 };
  const token = sign(SECRET, claims);
  assert.deepEqual(verifyHubHandoffToken(token, SECRET, NOW), { ok: false, reason: 'claims' });
});

test('a wrong secret or a signature over the raw body is rejected', () => {
  assert.deepEqual(verifyHubHandoffToken(VECTOR, `${SECRET}x`, NOW), { ok: false, reason: 'signature' });
  const wrong = sign(SECRET, CLAIMS, (body) => body);
  assert.deepEqual(verifyHubHandoffToken(wrong, SECRET, NOW), { ok: false, reason: 'signature' });
});

test('a same-length tampered signature does not throw', () => {
  const [version, body, signature] = VECTOR.split('.');
  const flipped = `${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(flipped.length, signature.length);
  assert.deepEqual(verifyHubHandoffToken(`${version}.${body}.${flipped}`, SECRET, NOW), { ok: false, reason: 'signature' });
  assert.deepEqual(verifyHubHandoffToken(`${version}.${body}.${'A'.repeat(10)}`, SECRET, NOW), { ok: false, reason: 'signature' });
});

test('issuer, audience, email, and jti are exact', () => {
  const cases: Array<Record<string, unknown>> = [
    { ...CLAIMS, iss: 'hub' },
    { ...CLAIMS, aud: 'vault' },
    { ...CLAIMS, email: 'User@db357.com' },
    { ...CLAIMS, email: 'not-an-email' },
    { ...CLAIMS, jti: 'short' },
    { ...CLAIMS, jti: 'a'.repeat(65) },
    { ...CLAIMS, jti: 'abcdefghij12345+' },
    { ...CLAIMS, iat: 1.5, exp: 61.5 },
  ];
  for (const claims of cases) {
    assert.equal(verifyHubHandoffToken(sign(SECRET, claims), SECRET, NOW).ok, false);
  }
  assert.equal(verifyHubHandoffToken(sign(SECRET, { ...CLAIMS, jti: 'a'.repeat(16) }), SECRET, NOW).ok, true);
  assert.equal(verifyHubHandoffToken(sign(SECRET, { ...CLAIMS, jti: 'a'.repeat(64) }), SECRET, NOW).ok, true);
});

test('extra claims are ignored', () => {
  const result = verifyHubHandoffToken(sign(SECRET, { ...CLAIMS, name: 'Ada' }), SECRET, NOW);
  assert.deepEqual(result, { ok: true, claims: CLAIMS });
});

test('tokens longer than 2048 characters are rejected before verification', () => {
  assert.deepEqual(verifyHubHandoffToken(`v1.${'a'.repeat(2048)}`, SECRET, NOW), { ok: false, reason: 'length' });
  assert.deepEqual(verifyHubHandoffToken('v1.not-a-token', SECRET, NOW), { ok: false, reason: 'malformed' });
  assert.equal('x'.repeat(2048).length, 2048);
  assert.equal(verifyHubHandoffToken('x'.repeat(2048), SECRET, NOW).ok, false);
});

test('malformed structure is rejected without throwing', () => {
  for (const token of ['', 'v1', 'v1.body', 'v2.aa.bb', 'v1.@@@.@@@', VECTOR.slice(1)]) {
    const result = verifyHubHandoffToken(token, SECRET, NOW);
    assert.equal(result.ok, false);
  }
});

test('handoff never creates a user and only issues a session for an active exact email', async () => {
  const created: unknown[] = [];
  const lookups: string[] = [];
  const signed: unknown[] = [];
  const users = new Map<string, { email: string; isActive: boolean }>();
  const service = new AuthService(
    {
      user: {
        findUnique: async ({ where }: { where: { email: string } }) => {
          lookups.push(where.email);
          const found = users.get(where.email);
          return found ? { id: 'user-1', role: 'MEMBER', partnerId: null, displayName: 'Ada', commissionOnly: false, isStaff: false, permissions: null, ...found } : null;
        },
        create: async (data: unknown) => {
          created.push(data);
          throw new Error('created');
        },
      },
    } as never,
    { signAsync: async (payload: unknown) => { signed.push(payload); return 'signed.jwt.token-value'; } } as never,
    { hit: async () => {} } as never,
    { append: async () => { throw new Error('audited'); } } as never,
    {} as never,
    { get: (key: string) => (key === 'COUPON_HANDOFF_SECRET' ? SECRET : undefined) } as never,
  );
  const now = Math.floor(Date.now() / 1000);
  const tokenFor = (email: string) => sign(SECRET, { ...CLAIMS, email, iat: now, exp: now + 60 });

  await assert.rejects(() => service.hubHandoff('not-a-token', '127.0.0.1'), (error: unknown) => error instanceof DomainError && error.code === 'HUB_HANDOFF_INVALID');
  assert.equal(lookups.length, 0);
  assert.equal(created.length, 0);

  await assert.rejects(() => service.hubHandoff(tokenFor('missing@db357.com'), '127.0.0.1'), (error: unknown) => error instanceof DomainError && error.code === 'HUB_HANDOFF_INVALID');
  assert.deepEqual(lookups, ['missing@db357.com']);
  assert.equal(signed.length, 0);

  users.set('user@db357.com', { email: 'User@db357.com', isActive: true });
  await assert.rejects(() => service.hubHandoff(tokenFor('user@db357.com'), '127.0.0.1'), (error: unknown) => error instanceof DomainError && error.code === 'HUB_HANDOFF_INVALID');
  assert.equal(signed.length, 0);

  users.set('user@db357.com', { email: 'user@db357.com', isActive: false });
  await assert.rejects(() => service.hubHandoff(tokenFor('user@db357.com'), '127.0.0.1'), (error: unknown) => error instanceof DomainError && error.code === 'HUB_HANDOFF_INVALID');
  assert.equal(signed.length, 0);

  users.set('user@db357.com', { email: 'user@db357.com', isActive: true });
  const session = await service.hubHandoff(tokenFor('user@db357.com'), '127.0.0.1');
  assert.equal(session.accessToken, 'signed.jwt.token-value');
  assert.equal(session.user.email, 'user@db357.com');
  assert.equal(session.user.displayName, 'Ada');
  assert.equal(session.user.role, 'MEMBER');
  assert.equal(created.length, 0);
  assert.equal(signed.length, 1);
});
