import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@opensamguk/db';

export const LEASE_TTL_MS = 15_000;
export interface Lease {
  worldId: string;
  ownerId: string;
  fencingToken: number;
  ttlMs: number;
}
// 잠근 시점의 만료 시각. DB 시각의 문자열이라 프로세스 시계와 섞지 않는다.
export interface LeaseHold {
  expiresAt: string;
}
export class LeaseLostError extends Error {
  constructor() {
    super('엔진 실행권을 잃었습니다.');
    this.name = 'LeaseLostError';
  }
}

export async function databaseNow(tx: Prisma.TransactionClient): Promise<Date> {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`;
  return row!.now;
}

export async function acquireLease(
  db: PrismaClient,
  worldId: string,
  ownerId = randomUUID(),
  ttlMs = LEASE_TTL_MS,
): Promise<Lease | null> {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 3) throw new Error('리스 만료 시간은 3ms 이상의 정수여야 합니다.');
  const rows = await db.$queryRaw<{ fencingToken: number }[]>`
    INSERT INTO "EngineLease" ("worldId", "ownerId", "fencingToken", "expiresAt")
    VALUES (${worldId}, ${ownerId}, 1, (clock_timestamp() AT TIME ZONE 'UTC') + ${ttlMs} * interval '1 millisecond')
    ON CONFLICT ("worldId") DO UPDATE SET "ownerId" = EXCLUDED."ownerId",
      "fencingToken" = "EngineLease"."fencingToken" + 1,
      "expiresAt" = (clock_timestamp() AT TIME ZONE 'UTC') + ${ttlMs} * interval '1 millisecond'
    WHERE "EngineLease"."expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
    RETURNING "fencingToken"`;
  return rows[0] ? { worldId, ownerId, fencingToken: rows[0].fencingToken, ttlMs } : null;
}

export async function renewLease(db: Pick<PrismaClient, '$executeRaw'>, lease: Lease): Promise<void> {
  const count = await db.$executeRaw`
    UPDATE "EngineLease" SET "expiresAt" = (clock_timestamp() AT TIME ZONE 'UTC') + ${lease.ttlMs} * interval '1 millisecond'
    WHERE "worldId" = ${lease.worldId} AND "ownerId" = ${lease.ownerId} AND "fencingToken" = ${lease.fencingToken}
      AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')`;
  if (count !== 1) throw new LeaseLostError();
}

export async function releaseLease(db: Prisma.TransactionClient, lease: Lease): Promise<void> {
  // 토큰을 지우지 않아 해제·재획득 뒤에도 이전 프로세스의 토큰을 재사용하지 않는다.
  // TIMESTAMP(3) 반올림으로 해제 시각이 미래가 되지 않게 밀리초 아래를 버린다.
  await db.$executeRaw`UPDATE "EngineLease" SET "expiresAt" = date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC')
    WHERE "worldId" = ${lease.worldId} AND "ownerId" = ${lease.ownerId} AND "fencingToken" = ${lease.fencingToken}`;
}

export async function assertLease(tx: Prisma.TransactionClient, lease: Lease): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>`SELECT 1 FROM "EngineLease"
    WHERE "worldId" = ${lease.worldId} AND "ownerId" = ${lease.ownerId} AND "fencingToken" = ${lease.fencingToken}
      AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')`;
  if (rows.length !== 1) throw new LeaseLostError();
}

export async function lockLease(tx: Prisma.TransactionClient, lease: Lease): Promise<LeaseHold> {
  // MATERIALIZED의 행 잠금이 끝난 뒤 토큰과 현재 DB 시각을 대조한다.
  const rows = await tx.$queryRaw<LeaseHold[]>`
    WITH locked AS MATERIALIZED (
      SELECT * FROM "EngineLease" WHERE "worldId" = ${lease.worldId} FOR UPDATE
    )
    SELECT "expiresAt"::text AS "expiresAt" FROM locked
    WHERE "ownerId" = ${lease.ownerId} AND "fencingToken" = ${lease.fencingToken}
      AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')`;
  if (rows.length !== 1) throw new LeaseLostError();
  return rows[0]!;
}

/**
 * 리스 행을 잠근 트랜잭션의 commit 직전 검사.
 * 행을 잠근 동안에는 다른 엔진이 실행권을 가져갈 수 없고 5초 갱신도 막힌다. 그래서 만료 시각이 지났어도
 * 잠근 뒤 줄거나 주인이 바뀌지 않았으면 실행권이 유효하다. 남은 시간이 짧으면 막힌 갱신을 여기서 대신한다.
 */
export async function keepLease(tx: Prisma.TransactionClient, lease: Lease, hold: LeaseHold): Promise<void> {
  const rows = await tx.$queryRaw<{ due: boolean }[]>`
    SELECT "expiresAt" < (clock_timestamp() AT TIME ZONE 'UTC') + ${(lease.ttlMs * 2) / 3} * interval '1 millisecond' AS due
    FROM "EngineLease"
    WHERE "worldId" = ${lease.worldId} AND "ownerId" = ${lease.ownerId} AND "fencingToken" = ${lease.fencingToken}
      AND "expiresAt" >= ${hold.expiresAt}::timestamp`;
  if (rows.length !== 1) throw new LeaseLostError();
  if (!rows[0]!.due) return;
  const count = await tx.$executeRaw`
    UPDATE "EngineLease" SET "expiresAt" = (clock_timestamp() AT TIME ZONE 'UTC') + ${lease.ttlMs} * interval '1 millisecond'
    WHERE "worldId" = ${lease.worldId} AND "ownerId" = ${lease.ownerId} AND "fencingToken" = ${lease.fencingToken}`;
  if (count !== 1) throw new LeaseLostError();
}
