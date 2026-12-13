import assert from 'node:assert/strict';
import test from 'node:test';
import { HUB_PROJECT_REF } from '../src/prisma/coupon-schema.js';
import { poolerCandidates } from '../src/prisma/database-url.js';

const expectedPoolerUser = `postgres.${HUB_PROJECT_REF}`;

const ref = 'abcdefghijklmnopqrst';
const direct = `postgresql://postgres:p%40ss@db.${ref}.supabase.co/postgres`;

test('a direct Supabase host becomes the IPv4 session pooler', () => {
  const candidates = poolerCandidates(direct);
  assert.equal(candidates.length, 2);
  for (const [index, candidate] of candidates.entries()) {
    const parsed = new URL(candidate);
    assert.equal(parsed.username, `postgres.${ref}`);
    assert.equal(parsed.hostname, `aws-${index}-ap-southeast-1.pooler.supabase.com`);
    assert.equal(parsed.port, '5432');
    assert.equal(decodeURIComponent(parsed.password), 'p@ss');
    assert.equal(parsed.searchParams.get('sslmode'), 'require');
    assert.equal(parsed.searchParams.get('uselibpqcompat'), 'true');
    assert.equal(parsed.hostname.includes(ref), false);
  }
});

test('a direct coupon_app login becomes coupon_app.<ref> on the session pooler', () => {
  const raw = `postgresql://coupon_app:p%40ss@db.${ref}.supabase.co/postgres`;
  const candidates = poolerCandidates(raw);
  assert.equal(candidates.length, 2);
  for (const [index, candidate] of candidates.entries()) {
    const parsed = new URL(candidate);
    assert.equal(parsed.username, `coupon_app.${ref}`);
    assert.equal(parsed.hostname, `aws-${index}-ap-southeast-1.pooler.supabase.com`);
    assert.equal(parsed.port, '5432');
    assert.equal(decodeURIComponent(parsed.password), 'p@ss');
    assert.equal(parsed.searchParams.get('schema'), null);
  }
});

test('a different pooler user is replaced and the password, port, and pgbouncer flag stay', () => {
  const raw = 'postgresql://postgres.abcdefghijklmnopqrst:se:cret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true';
  const local = 'postgresql://postgres:secret@127.0.0.1:5432/vantage?schema=public';
  assert.deepEqual(poolerCandidates(local), [local]);
  const parsed = new URL(poolerCandidates(raw)[0]);
  assert.equal(parsed.username, expectedPoolerUser);
  assert.equal(decodeURIComponent(parsed.password), 'se:cret');
  assert.equal(parsed.port, '6543');
  assert.equal(parsed.searchParams.get('pgbouncer'), 'true');
  assert.equal(parsed.searchParams.get('schema'), null);
});

test('the Singapore postgres pooler user is left in place and pinned to schema coupon', () => {
  const pooler = `postgresql://postgres.${HUB_PROJECT_REF}:se:cret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true`;
  const parsed = new URL(poolerCandidates(pooler)[0]);
  assert.equal(parsed.username, expectedPoolerUser);
  assert.equal(decodeURIComponent(parsed.password), 'se:cret');
  assert.equal(parsed.port, '6543');
  assert.equal(parsed.searchParams.get('pgbouncer'), 'true');
  assert.equal(parsed.searchParams.get('schema'), 'coupon');
});

test('sslmode=require keeps the pooler password and uses libpq compatibility', () => {
  const raw = `postgresql://postgres.${HUB_PROJECT_REF}:se:cret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require`;
  const parsed = new URL(poolerCandidates(raw)[0]);
  assert.equal(parsed.username, expectedPoolerUser);
  assert.equal(decodeURIComponent(parsed.password), 'se:cret');
  assert.equal(parsed.port, '6543');
  assert.equal(parsed.searchParams.get('pgbouncer'), 'true');
  assert.equal(parsed.searchParams.get('sslmode'), 'require');
  assert.equal(parsed.searchParams.get('uselibpqcompat'), 'true');
  assert.equal(parsed.searchParams.get('schema'), 'coupon');
});
