import type { Prisma, PrismaClient } from '@opensamguk/db';
import { monthlyDate, nowTick, TICKS_PER_MONTH } from '@opensamguk/rules';
import { errorDiagnostic } from '@opensamguk/shared/node';
import type {
  FastifyBaseLogger,
  FastifyInstance,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
} from 'fastify';
import { worldClock } from '../queries';

export const ENGINE_STALE_AGE_MS = 120_000;
export const ENGINE_STALE_LAG_MS = 300_000;
// 배포로 몇 분 멈춘 뒤 따라잡는 동안은 정상으로 본다. 그보다 오래 밀리면 엔진이 처리하지 못하는 상태다.
export const ENGINE_DELAY_LIMIT_MS = 600_000;
export type EngineHealthRow = Prisma.WorldGetPayload<{
  select: { engineHeartbeat: { select: { at: true; lagMs: true } } };
}>;
type Counts = { worlds: number; stale: number };
type Health = Counts & { delayed: number; maxDelayMs: number };

export function countEngineHealth(nowMs: number, rows: readonly EngineHealthRow[]): Counts | null {
  if (!Number.isFinite(nowMs) || !Number.isInteger(nowMs) || !Array.isArray(rows)) return null;
  let stale = 0;
  for (const row of rows) {
    if (row === null || typeof row !== 'object') return null;
    const heartbeat = row.engineHeartbeat;
    if (heartbeat === null) {
      stale++;
      continue;
    }
    if (
      !heartbeat ||
      !(heartbeat.at instanceof Date) ||
      !Number.isFinite(heartbeat.at.getTime()) ||
      !Number.isInteger(heartbeat.lagMs)
    )
      return null;
    if (nowMs - heartbeat.at.getTime() > ENGINE_STALE_AGE_MS || heartbeat.lagMs > ENGINE_STALE_LAG_MS) stale++;
  }
  return { worlds: rows.length, stale };
}

const delaySelect = {
  id: true,
  startYear: true,
  monthlyTick: true,
  status: true,
  clockMode: true,
  clockTick: true,
  clockAnchorAt: true,
  turnTermMinutes: true,
  preset: true,
  runtimeOptions: true,
  engineHeartbeat: { select: { at: true, lagMs: true } },
} as const satisfies Prisma.WorldSelect;
type DelayWorld = Omit<Prisma.WorldGetPayload<{ select: typeof delaySelect }>, 'id' | 'engineHeartbeat'>;

/**
 * 아직 처리하지 않은 가장 이른 턴이 예정 시각보다 얼마나 늦었는지. 휴전 시간은 세지 않는다.
 * heartbeat는 엔진이 살아 있는지만 알려 주므로 턴이 밀려도 정상으로 보인다.
 */
export function engineDelayMs(nowMs: number, world: DelayWorld, earliestTurnTick: number | null): number {
  // 가속 월드는 실제 시각의 일정이 없고, 기준 시각이 없는 월드는 엔진도 돌리지 못해 heartbeat 판정에 걸린다.
  if (world.status !== 'RUNNING' || world.clockMode === 'ACCELERATED' || world.clockAnchorAt === null) return 0;
  const boundary = world.monthlyTick + TICKS_PER_MONTH;
  const due = Math.min(boundary, earliestTurnTick ?? boundary);
  const late = nowTick(worldClock(world), nowMs) - due;
  return Math.max(0, Math.floor((late * world.turnTermMinutes * 60_000) / TICKS_PER_MONTH));
}

export async function readEngineHealth(
  db: PrismaClient,
  onError: (error: unknown) => void = () => {},
): Promise<Health | null> {
  try {
    const read = await db.$transaction(
      async (tx) => {
        const [row] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT statement_timestamp() AS now`;
        const rows = await tx.world.findMany({
          where: { status: { in: ['RUNNING', 'PAUSED'] } },
          select: delaySelect,
        });
        const earliest = new Map<string, number>();
        for (const world of rows) {
          if (world.status !== 'RUNNING' || world.clockMode === 'ACCELERATED') continue;
          // 엔진이 다음 턴을 고르는 조건과 같다.
          const year = monthlyDate(world.startYear, world.monthlyTick + TICKS_PER_MONTH).year;
          const next = await tx.general.findFirst({
            where: { worldId: world.id, removedAt: null, activeFromYear: { lte: year } },
            orderBy: [{ nextTurnTick: 'asc' }, { id: 'asc' }],
            select: { nextTurnTick: true },
          });
          if (next) earliest.set(world.id, next.nextTurnTick);
        }
        return { now: row?.now, rows, earliest };
      },
      { isolationLevel: 'RepeatableRead' },
    );
    if (!(read.now instanceof Date)) return null;
    const nowMs = read.now.getTime();
    const counts = countEngineHealth(nowMs, read.rows);
    if (counts === null) return null;
    const delays = read.rows.map((world) => {
      try {
        return engineDelayMs(nowMs, world, read.earliest.get(world.id) ?? null);
      } catch (error) {
        // 저장된 설정이 깨진 월드는 엔진도 돌리지 못해 heartbeat 판정에 걸린다. 다른 월드의 판정은 이어 간다.
        onError(error);
        return 0;
      }
    });
    return {
      ...counts,
      delayed: delays.filter((delay) => delay > ENGINE_DELAY_LIMIT_MS).length,
      maxDelayMs: Math.max(0, ...delays),
    };
  } catch (error) {
    onError(error);
    return null;
  }
}

export function registerOpsHealth<L extends FastifyBaseLogger>(
  server: FastifyInstance<
    RawServerDefault,
    RawRequestDefaultExpression<RawServerDefault>,
    RawReplyDefaultExpression<RawServerDefault>,
    L
  >,
  db: PrismaClient,
): void {
  server.get('/healthz', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      await db.$queryRaw`SELECT 1`;
      return reply.code(200).send({ ok: true });
    } catch {
      server.log.warn('서버 상태 확인이 실패했습니다.');
      return reply.code(503).send({ ok: false });
    }
  });
  server.get('/healthz/engine', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const counts = await readEngineHealth(db, (error) =>
      server.log.warn({ diagnostic: errorDiagnostic(error) }, '엔진 상태를 읽지 못했습니다.'),
    );
    if (counts === null) {
      server.log.warn('엔진 상태 확인이 실패했습니다.');
      return reply.code(503).send({ ok: false, worlds: null, stale: null, delayed: null, maxDelayMs: null });
    }
    const ok = counts.stale === 0 && counts.delayed === 0;
    if (!ok) server.log.warn(counts, '엔진 상태 확인이 실패했습니다.');
    return reply.code(ok ? 200 : 503).send({ ok, ...counts });
  });
}
