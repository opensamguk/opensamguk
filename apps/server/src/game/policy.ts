import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@opensamguk/db';
import { INACTIVE_AFTER_DAYS, isPolicyKey, policyOptions } from '@opensamguk/rules';
import { TRPCError } from '@trpc/server';

export async function readPolicy(tx: Prisma.TransactionClient, worldId: string, userId: string, generalId: number) {
  const world = await tx.world.findUniqueOrThrow({ where: { id: worldId } });
  const general = await tx.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: generalId } } });
  const current = general.defaultPolicy ?? 'none';
  if (!isPolicyKey(current)) throw new Error('저장된 기본 방침이 올바르지 않습니다.');
  const enabled = world.replayFormat === 3 ? true : world.policyFromSequence !== null;
  const latest = !enabled
    ? null
    : await tx.inputEvent.findFirst({
        where: { worldId, userId, generalId, kind: 'general.setPolicy' },
        orderBy: { id: 'desc' },
      });
  const pending = !enabled
    ? null
    : await tx.inputEvent.findFirst({
        where: { worldId, userId, generalId, kind: 'general.setPolicy', status: 'PENDING' },
        orderBy: { id: 'asc' },
      });
  const pendingKey = (pending?.payload as { policy?: unknown } | undefined)?.policy;
  const rejectedKey = (latest?.payload as { policy?: unknown } | undefined)?.policy;
  return {
    current,
    pending: isPolicyKey(pendingKey) ? pendingKey : null,
    lastRejected:
      latest?.status === 'REJECTED' && isPolicyKey(rejectedKey)
        ? { policy: rejectedKey, reason: (latest.result as { code: string }).code }
        : null,
    options: policyOptions(),
    inactiveAfterDays: INACTIVE_AFTER_DAYS,
  };
}

async function queueLoginActivity(tx: Prisma.TransactionClient, userId: string, worldId: string) {
  await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${worldId} FOR SHARE`;
  const world = await tx.world.findUnique({ where: { id: worldId } });
  const general = await tx.general.findFirst({ where: { worldId, userId }, select: { id: true } });
  if (!world || !general || world.status === 'ENDED') return;
  if (
    world.replayFormat !== 3 &&
    world.policyFromSequence === null &&
    !(await tx.inputEvent.findFirst({
      where: { worldId, kind: 'system.policy.enable', status: 'PENDING' },
      select: { id: true },
    }))
  )
    return;
  const key = `general.active:${randomUUID()}`;
  await tx.$executeRaw`INSERT INTO "InputEvent" ("worldId","userId","generalId",kind,"idempotencyKey",payload,status)
    VALUES (${worldId},${userId},${general.id},'general.active',${key},'{}'::jsonb,'PENDING') ON CONFLICT DO NOTHING`;
}

/**
 * 로그인을 저장한 뒤 월드마다 따로 활동을 적는다. 턴이 World 행을 잡고 있어도 로그인은 끝나야 하므로
 * 실패는 기록만 하고 던지지 않는다. 월드를 차례로 처리해 로그인 하나가 DB 연결을 하나만 쓴다.
 */
export async function recordLoginActivity(
  db: PrismaClient,
  userId: string,
  onError: (error: unknown, worldId?: string) => void,
): Promise<void> {
  let worlds: { worldId: string }[];
  try {
    worlds = await db.general.findMany({
      where: { userId },
      orderBy: { worldId: 'asc' },
      distinct: ['worldId'],
      select: { worldId: true },
    });
  } catch (error) {
    onError(error);
    return;
  }
  for (const { worldId } of worlds) {
    try {
      await db.$transaction((tx) => queueLoginActivity(tx, userId, worldId));
    } catch (error) {
      onError(error, worldId);
    }
  }
}

export function requirePolicyReady(world: {
  status: string;
  policyFromSequence: number | null;
  replayFormat?: number;
}) {
  if (world.status === 'ENDED') throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '종료된 월드입니다.' });
  if (world.replayFormat === 3 ? false : world.policyFromSequence === null)
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '기본 방침 전환을 기다리고 있습니다.' });
}
