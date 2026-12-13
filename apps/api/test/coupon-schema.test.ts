import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import pg from 'pg';
import { poolerCandidates, describeDatabaseUrl } from '../src/prisma/database-url.js';
import {
  COUPON_SCHEMA,
  HUB_PROJECT_REF,
  HUB_PROJECT_REFS,
  databaseSchema,
  isHubDatabaseUser,
  isHubProjectDatabaseUrl,
} from '../src/prisma/coupon-schema.js';
import { attachCouponSearchPath, createPrismaAdapter } from '../src/prisma/prisma-adapter.js';

const PAUSED_PROJECT_REFS = [
  'aozoakeghslgnhdegdyr',
  'jdtdnrxilcjsmozkrved',
  'ztrxeqlgiahjoeootqqh',
  'gxzygkfnvbwyacokziur',
  'fahkknzinragbeizymny',
] as const;
const DIRECT = `postgresql://postgres:p%40ss@db.${HUB_PROJECT_REF}.supabase.co/postgres`;
const POOLER = `postgresql://postgres.${HUB_PROJECT_REF}:se:cret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&schema=public`;
const SCOPED = `postgresql://coupon_app.${HUB_PROJECT_REF}:se:cret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true`;
const PREVIOUS = 'postgresql://postgres.ztrxeqlgiahjoeootqqh:se:cret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&schema=public';

test('hub project detection leaves every other database on public', () => {
  assert.equal(COUPON_SCHEMA, 'coupon');
  assert.equal(HUB_PROJECT_REF, 'ugtwqpfqnvbdcgvkftht');
  assert.deepEqual(HUB_PROJECT_REFS, ['ugtwqpfqnvbdcgvkftht']);
  assert.equal(isHubProjectDatabaseUrl(DIRECT), true);
  assert.equal(isHubProjectDatabaseUrl(`  ${POOLER}  `), true);
  assert.equal(databaseSchema(POOLER), 'coupon');
  assert.equal(isHubProjectDatabaseUrl(''), false);
  assert.equal(isHubProjectDatabaseUrl('   '), false);
  assert.equal(isHubProjectDatabaseUrl(undefined), false);
  assert.equal(isHubProjectDatabaseUrl(PREVIOUS), false);
  assert.equal(databaseSchema('postgresql://coupon:coupon@localhost:5432/coupon?schema=public'), 'public');
  assert.equal(
    isHubProjectDatabaseUrl('postgresql://postgres:secret@db.fahkknzinragbeizymny.supabase.co:5432/postgres'),
    false,
  );
});

test('a hub pooler URL keeps its user and pins schema coupon', () => {
  const parsed = new URL(poolerCandidates(POOLER)[0]);
  assert.equal(parsed.username, `postgres.${HUB_PROJECT_REF}`);
  assert.equal(decodeURIComponent(parsed.password), 'se:cret');
  assert.equal(parsed.port, '6543');
  assert.equal(parsed.searchParams.get('pgbouncer'), 'true');
  assert.equal(parsed.searchParams.get('schema'), 'coupon');
  assert.equal(describeDatabaseUrl(POOLER).userEquals, true);
});

test('a hub direct host becomes the pooler user for that project', () => {
  const candidates = poolerCandidates(DIRECT);
  assert.equal(candidates.length, 2);
  for (const candidate of candidates) {
    const parsed = new URL(candidate);
    assert.equal(parsed.username, `postgres.${HUB_PROJECT_REF}`);
    assert.equal(parsed.searchParams.get('schema'), 'coupon');
    assert.equal(decodeURIComponent(parsed.password), 'p@ss');
  }
  assert.equal(describeDatabaseUrl(DIRECT).userEquals, true);
});

test('the production coupon_app pooler user on port 6543 stays put and uses schema coupon', () => {
  assert.equal(isHubDatabaseUser(`coupon_app.${HUB_PROJECT_REF}`), true);
  assert.equal(isHubDatabaseUser(`postgres.${HUB_PROJECT_REF}`), true);
  assert.equal(isHubDatabaseUser('coupon_app.ztrxeqlgiahjoeootqqh'), false);
  assert.equal(isHubDatabaseUser('postgres.ztrxeqlgiahjoeootqqh'), false);
  assert.equal(isHubProjectDatabaseUrl(SCOPED), true);
  assert.equal(databaseSchema(SCOPED), 'coupon');

  const ready = `${SCOPED}&schema=coupon`;
  assert.deepEqual(poolerCandidates(ready), [ready]);

  const parsed = new URL(poolerCandidates(SCOPED)[0]);
  assert.equal(parsed.username, `coupon_app.${HUB_PROJECT_REF}`);
  assert.equal(decodeURIComponent(parsed.password), 'se:cret');
  assert.equal(parsed.hostname, 'aws-1-ap-southeast-1.pooler.supabase.com');
  assert.equal(parsed.port, '6543');
  assert.equal(parsed.searchParams.get('pgbouncer'), 'true');
  assert.equal(parsed.searchParams.get('schema'), 'coupon');
  assert.equal(describeDatabaseUrl(SCOPED).userEquals, true);
  assert.equal(describeDatabaseUrl(SCOPED).port, '6543');
  assert.equal(describeDatabaseUrl(SCOPED).pgbouncer, 'true');
  assert.equal(
    describeDatabaseUrl(
      `postgresql://other.${HUB_PROJECT_REF}:secret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true`,
    ).userEquals,
    false,
  );
});

test('a direct coupon_app login becomes the scoped pooler user and pins schema coupon', () => {
  const direct = `postgresql://coupon_app:p%40ss@db.${HUB_PROJECT_REF}.supabase.co/postgres`;
  const candidates = poolerCandidates(direct);
  assert.equal(candidates.length, 2);
  for (const candidate of candidates) {
    const parsed = new URL(candidate);
    assert.equal(parsed.username, `coupon_app.${HUB_PROJECT_REF}`);
    assert.equal(parsed.port, '5432');
    assert.equal(parsed.searchParams.get('schema'), 'coupon');
    assert.equal(decodeURIComponent(parsed.password), 'p@ss');
  }
  assert.equal(describeDatabaseUrl(direct).userEquals, true);

  const alreadyScoped = `postgresql://coupon_app.${HUB_PROJECT_REF}:p%40ss@db.${HUB_PROJECT_REF}.supabase.co/postgres`;
  const scopedCandidates = poolerCandidates(alreadyScoped);
  assert.equal(scopedCandidates.length, 2);
  assert.equal(new URL(scopedCandidates[0]).username, `coupon_app.${HUB_PROJECT_REF}`);
  assert.equal(describeDatabaseUrl(alreadyScoped).userEquals, true);
});

test('paused project refs are not the hub and stay on schema public', () => {
  for (const ref of PAUSED_PROJECT_REFS) {
    const pooler = `postgresql://postgres.${ref}:se:cret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&schema=public`;
    const scoped = `postgresql://coupon_app.${ref}:se:cret@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true`;
    const direct = `postgresql://coupon_app:p%40ss@db.${ref}.supabase.co/postgres`;
    assert.equal(isHubProjectDatabaseUrl(pooler), false);
    assert.equal(isHubProjectDatabaseUrl(scoped), false);
    assert.equal(isHubProjectDatabaseUrl(direct), false);
    assert.equal(databaseSchema(pooler), 'public');
    assert.equal(databaseSchema(scoped), 'public');
    assert.equal(databaseSchema(direct), 'public');
    assert.equal(isHubDatabaseUser(`coupon_app.${ref}`), false);
    assert.equal(isHubDatabaseUser(`postgres.${ref}`), false);
    assert.equal(describeDatabaseUrl(pooler).userEquals, false);
    assert.equal(describeDatabaseUrl(scoped).userEquals, false);
    assert.equal(describeDatabaseUrl(direct).userEquals, false);
  }
});

test('a paused pooler user on the Singapore host is rewritten to the Singapore postgres user', () => {
  const parsed = new URL(poolerCandidates(PREVIOUS)[0]);
  assert.equal(parsed.username, `postgres.${HUB_PROJECT_REF}`);
  assert.equal(decodeURIComponent(parsed.password), 'se:cret');
  assert.equal(parsed.port, '6543');
  assert.equal(parsed.searchParams.get('schema'), 'public');
  assert.equal(parsed.searchParams.get('pgbouncer'), 'true');
  assert.equal(describeDatabaseUrl(PREVIOUS).userEquals, false);
});

test('raw statements on the hub pin search_path inside a transaction', async () => {
  const calls: string[] = [];
  const client = {
    query: async (config: unknown) => {
      calls.push(typeof config === 'string' ? config : JSON.stringify(config));
      return { rows: [] };
    },
  };
  attachCouponSearchPath(client as unknown as pg.PoolClient);
  await client.query('SELECT id FROM "User"');
  await client.query('BEGIN');
  await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  await client.query('SELECT "coupon"."Partner"."id" FROM "coupon"."Partner"');
  await client.query('DELETE FROM "RequestNonce" WHERE "expiresAt" < NOW()');
  await client.query('ROLLBACK TO SAVEPOINT s');
  await client.query('SELECT id FROM "LedgerEntry"');
  await client.query('COMMIT');
  assert.deepEqual(calls, [
    'BEGIN',
    'SET LOCAL search_path TO "coupon", "public"',
    'SELECT id FROM "User"',
    'COMMIT',
    'BEGIN',
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT "coupon"."Partner"."id" FROM "coupon"."Partner"',
    'SET LOCAL search_path TO "coupon", "public"',
    'DELETE FROM "RequestNonce" WHERE "expiresAt" < NOW()',
    'ROLLBACK TO SAVEPOINT s',
    'SET LOCAL search_path TO "coupon", "public"',
    'SELECT id FROM "LedgerEntry"',
    'COMMIT',
  ]);
});

test('the prisma adapter names schema coupon only for the hub project', async () => {
  const local = createPrismaAdapter('postgresql://coupon:coupon@127.0.0.1:5432/coupon?schema=public');
  assert.equal((local as { options?: { schema?: string } }).options?.schema, undefined);

  const hub = createPrismaAdapter(POOLER);
  assert.equal((hub as { options?: { schema?: string; disposeExternalPool?: boolean } }).options?.schema, 'coupon');
  assert.equal((hub as { options?: { disposeExternalPool?: boolean } }).options?.disposeExternalPool, true);
  await (hub as { externalPool?: pg.Pool }).externalPool?.end();

  const scoped = createPrismaAdapter(SCOPED);
  assert.equal((scoped as { options?: { schema?: string } }).options?.schema, 'coupon');
  await (scoped as { externalPool?: pg.Pool }).externalPool?.end();
});

test('hub schema sql builds coupon and does not insert users', () => {
  const sql = readFileSync(new URL('../prisma/hub/coupon_schema.sql', import.meta.url), 'utf8');
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS coupon/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS coupon\."User"/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS coupon\."CouponTx"/);
  assert.match(sql, /trg_protect_vault_tx/);
  assert.doesNotMatch(sql, /\binsert\s+into\s+(coupon\.)?"User"/i);
  assert.doesNotMatch(sql, /\b(hub_profiles|user_app_permissions|security_audit_logs)\b/i);
  assert.doesNotMatch(sql, /\bdrop\s+schema\b/i);
  assert.doesNotMatch(sql, /\bcreate\s+(table|schema)\s+(if\s+not\s+exists\s+)?dmck\b/i);
  assert.doesNotMatch(sql, /\bpublic\s*\.\s*"/);
  assert.match(sql, /YEEKEE_10M/);
  assert.match(sql, /ON CONFLICT \("id"\) DO NOTHING/);
  assert.match(sql, new RegExp(HUB_PROJECT_REF));
  assert.match(sql, /GRANT ALL ON ALL TABLES IN SCHEMA coupon TO %I/);
  assert.match(sql, /'postgres', 'coupon_app'/);
});
