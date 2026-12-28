import { setTimeout as delay, setImmediate as yieldImmediate } from 'node:timers/promises';
import { errorDiagnostic } from '@opensamguk/shared/node';
import { isDatabaseUnavailable, WORLD_WAIT_TIMEOUT_MS, type PrismaClient } from '@opensamguk/db';
import {
  acquireLease,
  assertLease,
  databaseNow,
  LEASE_TTL_MS,
  LeaseLostError,
  lockLease,
  releaseLease,
  renewLease,
  type Lease,
} from './lease';
import { TurnLoop, type PollBatch } from './turnLoop';
import { engineMetricSink } from './metrics';

export const HEARTBEAT_MS = 30_000;
// 감독이 읽는 종료 코드다. DB에 닿지 못한 종료만 이 값을 쓰고 그 밖의 실패는 1이다 (sysexits의 EX_TEMPFAIL).
export const DATABASE_UNAVAILABLE_EXIT_CODE = 75;

export function engineExitCode(error: unknown): number {
  return isDatabaseUnavailable(error) ? DATABASE_UNAVAILABLE_EXIT_CODE : 1;
}

export async function writeHeartbeat(db: PrismaClient, lease: Lease, lagMs: number): Promise<void> {
  await db.$transaction(
    async (tx) => {
      await lockLease(tx, lease);
      const world = await tx.world.findUniqueOrThrow({ where: { id: lease.worldId }, select: { clockTick: true } });
      const data = {
        at: await databaseNow(tx),
        lastTick: world.clockTick,
        lagMs: Math.min(2_147_483_647, Math.max(0, Math.floor(lagMs))),
        lastError: null,
      };
      await tx.engineHeartbeat.upsert({
        where: { worldId: lease.worldId },
        create: { worldId: lease.worldId, ...data },
        update: data,
      });
      await assertLease(tx, lease);
    },
    // 긴 턴이 리스 행을 잡은 동안 기다린다. Prisma 기본값 5초로는 정상인 엔진이 스스로 종료한다.
    { maxWait: 10_000, timeout: WORLD_WAIT_TIMEOUT_MS },
  );
}

export function engineFailureMessage(error: unknown): string {
  if (error instanceof LeaseLostError) return `[engine] ${error.name}: ${error.message}`;
  // 연결 문자열을 포함할 수 있는 원본 DB 오류는 노출하지 않는다.
  return `[engine] 실행 실패. ${JSON.stringify(errorDiagnostic(error))}`;
}

export async function runEngine(
  db: PrismaClient,
  options: {
    worldId?: string;
    signal: AbortSignal;
    onStatus?: (status: string) => void;
    onBatch?: (batch: PollBatch, timing: { startedAt: number; finishedAt: number }) => void;
  },
) {
  const { signal } = options;
  const commitMetricSink = engineMetricSink();
  let lastStatus: string | undefined;
  const report = (status: string) => {
    if (status !== lastStatus) options.onStatus?.(status);
    lastStatus = status;
  };
  const wait = async (ms: number) => {
    try {
      await delay(ms, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  };
  let worldId = options.worldId;
  while (!signal.aborted) {
    if (!worldId) {
      worldId = (
        await db.world.findFirst({ where: { status: 'RUNNING' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
      )?.id;
      if (!worldId) {
        await wait(1000);
        continue;
      }
    }
    const lease = await acquireLease(db, worldId);
    if (!lease) {
      report('리스 대기');
      await wait(1000);
      continue;
    }
    report('실행권 획득');
    const loop = new TurnLoop(db, lease, commitMetricSink ? { commitMetricSink } : {});
    const session = new AbortController();
    const forwardAbort = () => session.abort(signal.reason);
    signal.addEventListener('abort', forwardAbort, { once: true });
    if (signal.aborted) forwardAbort();
    let renewalError: unknown;
    // setInterval의 겹친 갱신·미처리 rejection을 피한다.
    const renewal = (async () => {
      while (!session.signal.aborted) {
        try {
          await delay(LEASE_TTL_MS / 3, undefined, { signal: session.signal });
        } catch {
          break;
        }
        if (session.signal.aborted) break;
        try {
          await renewLease(db, lease);
        } catch (error) {
          renewalError = error;
          session.abort();
        }
      }
    })();
    let failed = false;
    let heartbeatError: unknown;
    const heartbeat = (async () => {
      let due = performance.now();
      try {
        while (!session.signal.aborted) {
          await writeHeartbeat(db, lease, performance.now() - due);
          due = performance.now() + HEARTBEAT_MS;
          await delay(HEARTBEAT_MS, undefined, { signal: session.signal });
        }
      } catch (error) {
        if (!session.signal.aborted) {
          heartbeatError = error;
          session.abort();
        }
      }
    })();
    try {
      let ended = false;
      while (!session.signal.aborted) {
        const startedAt = performance.now();
        const batch = await loop.poll(session.signal);
        options.onBatch?.(batch, { startedAt, finishedAt: performance.now() });
        if (batch.status === 'ENDED' && !batch.more) {
          ended = true;
          break;
        }
        try {
          if (batch.more) await yieldImmediate(undefined, { signal: session.signal });
          else await delay(100, undefined, { signal: session.signal });
        } catch {
          break;
        }
      }
      if (renewalError) throw renewalError;
      if (heartbeatError) throw heartbeatError;
      if (ended && !options.worldId) {
        worldId = undefined;
        continue;
      }
      return;
    } catch (error) {
      failed = true;
      if (!signal.aborted) throw error;
      return;
    } finally {
      session.abort();
      signal.removeEventListener('abort', forwardAbort);
      await renewal;
      await heartbeat;
      const released = releaseLease(db, lease).then(() => report('실행권 해제'));
      // 해제에 실패해도 리스는 만료된다. 먼저 난 오류의 종류를 DB 오류로 덮지 않는다.
      await (failed ? released.catch(() => undefined) : released);
    }
  }
}
