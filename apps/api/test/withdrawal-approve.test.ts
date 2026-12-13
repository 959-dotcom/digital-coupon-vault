import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcrypt';
import { config } from 'dotenv';
import { Redis } from 'ioredis';
import { AccessService } from '../src/access/access.service.js';
import type { AuditLogService } from '../src/audit/audit-log.service.js';
import type { AuthUser } from '../src/auth/auth-user.js';
import { DomainError } from '../src/common/domain-error.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { WithdrawalService } from '../src/ledger/withdrawal.service.js';
import { Decimal } from '../src/money/decimal.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createPrismaAdapter } from '../src/prisma/prisma-adapter.js';
import { RedisService } from '../src/redis/redis.service.js';
import { WalletService } from '../src/redis/wallet.service.js';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

test('an approve moves the cash balance once', { timeout: 30_000 }, async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  assert.equal(typeof databaseUrl, 'string');
  assert.equal(typeof redisUrl, 'string');

  const redis = new Redis(redisUrl as string, { maxRetriesPerRequest: 1, enableReadyCheck: true });
  const prisma = new PrismaClient({ adapter: createPrismaAdapter(databaseUrl as string) });
  const userId = randomUUID();
  const fundingId = randomUUID();
  const cashFundingId = randomUUID();
  const walletKey = `wallet:points:${userId}`;
  const member: AuthUser = {
    userId,
    email: `approve-${userId}@vantage.test`,
    role: 'MEMBER',
    partnerId: null,
  };
  const admin: AuthUser = {
    userId: randomUUID(),
    email: 'admin@vantage.test',
    role: 'SUPER_ADMIN',
    partnerId: null,
  };
  const audit = { append: async () => undefined } as unknown as AuditLogService;
  const wallet = new WalletService({ client: redis } as RedisService, prisma as unknown as PrismaService);
  const access = new AccessService(prisma as unknown as PrismaService);
  const service = new WithdrawalService(prisma as unknown as PrismaService, wallet, audit, access);
  const withdrawalIds: string[] = [];
  try {
    const line = userId.replaceAll('-', '_');
    const adminLine = admin.userId.replaceAll('-', '_');
    const pinHash = await bcrypt.hash('123456', 4);
    await prisma.user.create({
      data: {
        id: userId,
        email: member.email,
        passwordHash: 'approve-test',
        displayName: 'approve-test',
        role: 'MEMBER',
        path: line,
        referralCode: line,
        bankProvider: 'SCB',
        bankAccountNo: '1234567890',
        pinHash,
      },
    });
    await prisma.user.create({
      data: {
        id: admin.userId,
        email: `admin-${admin.userId}@vantage.test`,
        passwordHash: 'approve-admin',
        displayName: 'approve-admin',
        role: 'SUPER_ADMIN',
        path: adminLine,
        referralCode: adminLine,
      },
    });
    await prisma.ledgerEntry.createMany({
      data: [
        {
          transactionId: fundingId,
          accountType: 'ASSET',
          accountCode: 'PLATFORM_CASH',
          debit: '10.0000',
          credit: '0.0000',
          memo: 'FUND_CASH',
        },
        {
          transactionId: fundingId,
          accountType: 'LIABILITY',
          accountCode: `USER_POINTS:${userId}`,
          debit: '0.0000',
          credit: '10.0000',
          memo: 'FUND_POINTS',
        },
        {
          transactionId: cashFundingId,
          accountType: 'ASSET',
          accountCode: 'PLATFORM_CASH',
          debit: '10.0000',
          credit: '0.0000',
          memo: 'FUND_CASH',
        },
        {
          transactionId: cashFundingId,
          accountType: 'LIABILITY',
          accountCode: `USER_CASH:${userId}`,
          debit: '0.0000',
          credit: '10.0000',
          memo: 'FUND_CASH_BALANCE',
        },
      ],
    });

    const pending = await service.create(member, { amount: '4.0000', pin: '123456' });
    withdrawalIds.push(pending.id);
    assert.equal(pending.status, 'PENDING');
    assert.equal(await cashBalance(prisma, userId), '10.0000');

    const approved = await service.approve(admin, pending.id);
    assert.equal(approved.status, 'APPROVED');
    assert.equal(await cashBalance(prisma, userId), '6.0000');
    await assert.rejects(() => service.approve(admin, pending.id), (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, 'CONFLICT');
      return true;
    });
    assert.equal(await cashBalance(prisma, userId), '6.0000');
    assert.equal(await prisma.ledgerEntry.count({ where: { transactionId: pending.id, memo: 'WITHDRAW_QUEUED' } }), 2);

    const second = await service.create(member, { amount: '1.0000', pin: '123456' });
    withdrawalIds.push(second.id);
    const rejected = await service.reject(admin, second.id);
    assert.equal(rejected.status, 'REJECTED');
    assert.equal(await cashBalance(prisma, userId), '6.0000');
    assert.equal(await prisma.ledgerEntry.count({ where: { transactionId: second.id } }), 0);

    const source = readFileSync(new URL('../src/ledger/withdrawal.service.ts', import.meta.url), 'utf8');
    assert.match(source, /FOR UPDATE/);
    assert.equal(source.includes('couponTx'), false);
  } finally {
    await prisma.ledgerEntry.deleteMany({ where: { transactionId: { in: [fundingId, cashFundingId, ...withdrawalIds] } } });
    await prisma.withdrawal.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, admin.userId] } } });
    await redis.del(walletKey, `wallet:lock:${userId}`);
    await redis.quit();
    await prisma.$disconnect();
  }
});

async function cashBalance(prisma: PrismaClient, userId: string): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ debit: string; credit: string }>>`
    SELECT COALESCE(SUM(debit), 0)::text AS debit, COALESCE(SUM(credit), 0)::text AS credit
    FROM "LedgerEntry"
    WHERE "accountCode" = ${`USER_CASH:${userId}`}
  `;
  const debit = rows[0]?.debit ?? '0';
  const credit = rows[0]?.credit ?? '0';
  return new Decimal(credit).minus(debit).toFixed(4);
}
