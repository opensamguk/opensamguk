import type { Prisma } from '@opensamguk/db';
import { HERITAGE_DIRECT_INPUT_KINDS, readHeritageCreationAllocation } from '@opensamguk/rules';
import { hashState } from '@opensamguk/shared/node';
import type { HeritageEntryWrite, HeritageRepository } from './port';

// World 잠금을 가진 엔진 트랜잭션 안에서만 쓴다. 계정 잠금은 잔액 잠금보다 먼저 잡는다.
export class PgHeritageRepository implements HeritageRepository {
  constructor(private readonly tx: Prisma.TransactionClient) {}

  async lockUser(userId: string) {
    await this.tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR SHARE`;
    const user = await this.tx.user.findUnique({ where: { id: userId }, select: { status: true } });
    return !user ? null : user.status === 'WITHDRAWN' ? ('WITHDRAWN' as const) : ('OPEN' as const);
  }

  /**
   * 한 트랜잭션이 잔액을 바꿀 계정을 모두 모아 계정 번호 순서로 잠근다. 계정을 먼저, 잔액을 나중에 잠근다.
   * 월드가 달라도 같은 순서로 기다리므로 서로의 잔액을 물고 멈추지 않는다. 잔액 행이 없으면 답에도 없다.
   */
  async lockAccounts(userIds: readonly string[]): Promise<Map<string, number>> {
    const ids = [...new Set(userIds)].sort();
    if (!ids.length) return new Map();
    await this.tx.$queryRaw`
      SELECT id FROM "User" WHERE id = ANY(${ids}::text[]) ORDER BY id COLLATE "C" FOR SHARE`;
    const rows = await this.tx.$queryRaw<{ userId: string; balance: number }[]>`
      SELECT "userId", "balance" FROM "HeritageAccount"
      WHERE "userId" = ANY(${ids}::text[]) ORDER BY "userId" COLLATE "C" FOR UPDATE`;
    return new Map(rows.map((row) => [row.userId, row.balance]));
  }

  /**
   * 월드를 끝내기 전에 유산을 돌려받거나 새로 받을 수 있는 계정을 한 번에 잠근다.
   * 끝낼 때는 대회와 경매 환불, 생성 환불, 기수 지급을 차례로 하므로 하나씩 잠그면 다른 월드와 서로 엇갈려 멈춘다.
   */
  async lockWorldAccounts(worldId: string): Promise<void> {
    const rows = await this.tx.$queryRaw<{ userId: string }[]>`
      SELECT "userId" FROM "HeritageEntry" WHERE "worldId" = ${worldId}
      UNION SELECT "userId" FROM "General" WHERE "worldId" = ${worldId} AND "userId" IS NOT NULL
      UNION SELECT "userId" FROM "InputEvent"
        WHERE "worldId" = ${worldId} AND kind = ANY(${[...HERITAGE_DIRECT_INPUT_KINDS]}::text[])`;
    await this.lockAccounts(rows.map((row) => row.userId));
  }

  async activity(worldId: string, endedSequence: number) {
    return this.tx.inputEvent.findMany({
      where: {
        worldId,
        status: 'APPLIED',
        sequence: { lte: endedSequence },
        kind: { in: [...HERITAGE_DIRECT_INPUT_KINDS] },
      },
      select: { userId: true, kind: true, status: true, sequence: true, tick: true, result: true },
    });
  }

  async append(entry: HeritageEntryWrite) {
    const detail = JSON.parse(JSON.stringify(entry.detail)) as Prisma.InputJsonObject;
    const inserted = await this.tx.heritageEntry.createMany({ data: [{ ...entry, detail }], skipDuplicates: true });
    if (inserted.count === 0) {
      const existing = await this.tx.heritageEntry.findUniqueOrThrow({
        where: { userId_key: { userId: entry.userId, key: entry.key } },
        select: { kind: true, worldId: true, delta: true, detail: true },
      });
      if (hashState(existing) !== hashState({ kind: entry.kind, worldId: entry.worldId, delta: entry.delta, detail }))
        throw new Error('같은 유산 원장 키의 내용이 다릅니다.');
      return false;
    }
    if (entry.delta < 0) {
      const saved = await this.tx.heritageAccount.updateMany({
        where: { userId: entry.userId, balance: { gte: -entry.delta } },
        data: { balance: { increment: entry.delta } },
      });
      if (saved.count !== 1) throw new Error('유산 몰수 잔액이 원장과 다릅니다.');
    } else {
      await this.tx.heritageAccount.upsert({
        where: { userId: entry.userId },
        create: { userId: entry.userId, balance: entry.delta },
        update: { balance: { increment: entry.delta } },
      });
    }
    return true;
  }

  async spend(input: Parameters<HeritageRepository['spend']>[0]) {
    const { userId, worldId, sequence, allocation } = input;
    const debited = await this.tx.heritageAccount.updateMany({
      where: { userId, balance: { gte: allocation.cost } },
      data: { balance: { decrement: allocation.cost } },
    });
    if (debited.count === 0) return false;
    // 중복 키는 예외로 턴 전체를 롤백한다. PENDING 입력만 이 경로에 들어온다.
    await this.tx.heritageEntry.create({
      data: {
        userId,
        worldId,
        key: `spend:${worldId}:${sequence}`,
        kind: 'CREATION_SPEND',
        delta: -allocation.cost,
        detail: JSON.parse(JSON.stringify(allocation)) as Prisma.InputJsonObject,
      },
    });
    return true;
  }

  async creationSpends(worldId: string) {
    const rows = await this.tx.heritageEntry.findMany({
      where: { worldId, kind: 'CREATION_SPEND' },
      select: { userId: true, key: true, delta: true, detail: true },
    });
    return rows.map(({ detail, ...row }) => ({
      ...row,
      sequence: Number(row.key.slice(`spend:${worldId}:`.length)),
      allocation: readHeritageCreationAllocation(detail),
    }));
  }

  async refundKeys(worldId: string) {
    const rows = await this.tx.heritageEntry.findMany({
      where: { worldId, kind: { in: ['CREATION_REFUND', 'FORFEIT'] } },
      select: { key: true },
    });
    return new Set(rows.map((row) => row.key));
  }
}
