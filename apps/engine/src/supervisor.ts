import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDatabaseUnavailable, type Prisma, type PrismaClient } from '@opensamguk/db';
import { errorDiagnostic } from '@opensamguk/shared/node';
import { stopOwnedChild } from './process-lifecycle';
import { processWorldCreateRequest } from './admin/createRequests';
import { DATABASE_UNAVAILABLE_EXIT_CODE } from './main';

export const DISCOVERY_MS = 10_000;
export const CRASH_WINDOW_MS = 5 * 60_000;
export const CRASH_LIMIT = 5;
export const CRASH_MESSAGE =
  '엔진이 5분 안에 5회 종료되어 자동 재시작을 멈췄습니다. 원인을 확인한 뒤 감독을 다시 시작하세요.';
export const DATABASE_UNAVAILABLE_MESSAGE =
  '데이터베이스에 연결하지 못해 엔진이 종료됐습니다. 연결이 돌아오면 자동으로 다시 시작합니다.';
/**
 * PREOPEN 월드에서 대기하면 엔진을 띄우지 않는 입력. 여기 없는 종류는 모두 엔진을 띄워 끝낸다.
 * - system.policy.enable: 엔진도 월드가 시작될 때까지 처리하지 않고 남겨 둔다.
 * - general.active: 로그인 기록이라 답을 기다리는 사람이 없다. 다음 실행 때 함께 처리한다.
 */
export const PREOPEN_IDLE_KINDS = ['system.policy.enable', 'general.active'];
export type SupervisorEvent = {
  worldId?: string;
  kind: 'started' | 'retry' | 'halted' | 'removed' | 'discovery-error' | 'record-error' | 'creation-error';
  pid?: number;
  delayMs?: number;
  cause?: 'database';
  diagnostic?: object;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
};

export function restartDelay(crashes: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.min(6, Math.max(0, crashes - 1)));
}

export function recentCrashes(crashes: number[], now: number): number[] {
  return crashes.filter((at) => at > now - CRASH_WINDOW_MS);
}

type ManagedWorld = {
  child?: ChildProcess;
  exited?: Promise<void>;
  stopping: boolean;
  crashes: number[];
  consecutive: number;
  // 이어서 DB 연결 실패로 끝난 횟수. 정지 판정에는 쓰지 않는다.
  unavailable: number;
  restartAt: number;
  halted: boolean;
};

declare const __OPENSAMGUK_RUNTIME_BUNDLE__: boolean | undefined;

export function engineChildArgs(bundle: boolean, selfUrl: string, worldId: string): string[] {
  const entry = fileURLToPath(bundle ? selfUrl : new URL('./index.ts', selfUrl));
  return [...(bundle ? [] : ['--import', 'tsx']), entry, '--world', worldId];
}

function spawnEngine(worldId: string): ChildProcess {
  // tsx의 watch 래퍼를 거치지 않아 감독이 실제 엔진 PID를 소유한다.
  return spawn(
    process.execPath,
    engineChildArgs(
      typeof __OPENSAMGUK_RUNTIME_BUNDLE__ !== 'undefined' && __OPENSAMGUK_RUNTIME_BUNDLE__,
      import.meta.url,
      worldId,
    ),
    {
      env: process.env,
      stdio: process.platform === 'win32' ? ['ignore', 'ignore', 'inherit', 'ipc'] : ['ignore', 'ignore', 'inherit'],
    },
  );
}

export async function runSupervisor(
  db: PrismaClient,
  options: {
    signal: AbortSignal;
    onEvent?: (event: SupervisorEvent) => void;
    spawnChild?: (worldId: string) => ChildProcess;
    // 같은 DB를 함께 쓰는 시험이 다른 시험의 월드를 띄우지 않게 발견 범위를 좁힌다. 운영 감독은 쓰지 않는다.
    worldScope?: Prisma.WorldWhereInput;
  },
): Promise<void> {
  const worlds = new Map<string, ManagedWorld>();
  const pending = new Set<Promise<void>>();
  const emit = (event: SupervisorEvent) => options.onEvent?.(event);
  const spawnChild = options.spawnChild ?? spawnEngine;
  const now = () => performance.now();
  let creationWork: Promise<void> | undefined;
  function discoverCreation() {
    if (creationWork || options.signal.aborted) return;
    const work = processWorldCreateRequest(db, options.signal).then(
      () => undefined,
      (error: unknown) => {
        if (!options.signal.aborted) emit({ kind: 'creation-error', diagnostic: errorDiagnostic(error) });
      },
    );
    creationWork = work;
    pending.add(work);
    const finished = () => {
      pending.delete(work);
      if (creationWork === work) creationWork = undefined;
    };
    // finally가 만든 미관찰 reject를 남기지 않고 양쪽 정착을 관찰한다.
    void work.then(finished, finished);
  }

  function recordFailure(worldId: string, lastError: string) {
    // 한 월드의 쓰기 실패를 다른 월드의 발견·재시작 경로에서 기다리지 않는다.
    const work = db
      .$transaction(
        async (tx) => {
          const world = await tx.world.findUnique({ where: { id: worldId }, select: { clockTick: true } });
          if (!world) return;
          const data = {
            at: new Date(),
            lastTick: world.clockTick,
            lagMs: 0,
            lastError,
          };
          await tx.engineHeartbeat.upsert({
            where: { worldId },
            create: { worldId, ...data },
            update: { lastError },
          });
        },
        { timeout: 5000, maxWait: 5000 },
      )
      .catch((error: unknown) => {
        emit({ worldId, kind: 'record-error', diagnostic: errorDiagnostic(error) });
      });
    pending.add(work);
    void work.finally(() => pending.delete(work));
  }

  function start(worldId: string, state: ManagedWorld) {
    let child: ChildProcess;
    const startedAt = now();
    const failed = (details: Pick<SupervisorEvent, 'diagnostic' | 'exitCode' | 'signal'> = {}, database = false) => {
      delete state.child;
      if (state.stopping || options.signal.aborted) return;
      const at = now();
      if (database) {
        // DB가 돌아오면 저절로 낫는 종료다. 횟수 제한 없이 간격만 늘려 다시 시도한다.
        state.unavailable = at - startedAt >= CRASH_WINDOW_MS ? 1 : state.unavailable + 1;
        const delayMs = restartDelay(state.unavailable);
        state.restartAt = at + delayMs;
        emit({ worldId, kind: 'retry', delayMs, cause: 'database', ...details });
        recordFailure(worldId, DATABASE_UNAVAILABLE_MESSAGE);
        return;
      }
      state.unavailable = 0;
      state.crashes = recentCrashes(state.crashes, at);
      state.crashes.push(at);
      // 5분 이상 살아 있던 자식은 백오프 단계를 초기화한다.
      state.consecutive = at - startedAt >= CRASH_WINDOW_MS ? 1 : state.consecutive + 1;
      state.halted = state.crashes.length >= CRASH_LIMIT;
      const delayMs = restartDelay(state.consecutive);
      state.restartAt = at + delayMs;
      emit({ worldId, kind: state.halted ? 'halted' : 'retry', delayMs, ...details });
      recordFailure(worldId, state.halted ? CRASH_MESSAGE : '엔진이 종료되어 재시작을 기다립니다.');
    };
    try {
      child = spawnChild(worldId);
    } catch (error) {
      failed({ diagnostic: errorDiagnostic(error) });
      return;
    }
    state.child = child;
    state.exited = new Promise<void>((resolve) => {
      let finished = false;
      const finish = async (code?: number | null, signal?: NodeJS.Signals | null, error?: Error) => {
        if (finished) return;
        finished = true;
        let database = code === DATABASE_UNAVAILABLE_EXIT_CODE;
        let diagnostic = error;
        if (code === 0) {
          try {
            const world = await db.world.findUnique({ where: { id: worldId }, select: { status: true } });
            if (world?.status === 'ENDED') {
              delete state.child;
              state.stopping = true;
              resolve();
              return;
            }
          } catch (failure) {
            // 종료 여부를 못 읽었을 뿐이다. 연결 실패면 코드 오류로 세지 않는다.
            database = isDatabaseUnavailable(failure);
            if (failure instanceof Error) diagnostic = failure;
          }
        }
        failed(
          {
            ...(code === undefined ? {} : { exitCode: code }),
            ...(signal === undefined ? {} : { signal }),
            ...(diagnostic ? { diagnostic: errorDiagnostic(diagnostic) } : {}),
          },
          database,
        );
        resolve();
      };
      child.once('error', (error) => void finish(undefined, undefined, error));
      child.once('exit', (code, signal) => void finish(code, signal));
    });
    emit({ worldId, kind: 'started', ...(child.pid === undefined ? {} : { pid: child.pid }) });
  }

  async function stop(state: ManagedWorld) {
    state.stopping = true;
    const child = state.child;
    if (!child) return;
    await stopOwnedChild(child, state.exited!);
  }

  let discoverAt = 0;
  try {
    while (!options.signal.aborted) {
      if (now() >= discoverAt) {
        discoverAt = now() + DISCOVERY_MS;
        try {
          const active = await db.world.findMany({
            where: {
              ...(options.worldScope ? { AND: [options.worldScope] } : {}),
              OR: [
                { status: { in: ['RUNNING', 'PAUSED'] } },
                {
                  status: 'PREOPEN',
                  inputEvents: {
                    some: {
                      status: 'PENDING',
                      kind: { notIn: PREOPEN_IDLE_KINDS },
                    },
                  },
                },
                {
                  status: 'ENDED',
                  inputEvents: {
                    some: {
                      status: 'PENDING',
                    },
                  },
                },
              ],
            },
            select: { id: true },
            orderBy: { id: 'asc' },
          });
          if (options.signal.aborted) break;
          const ids = new Set(active.map((world) => world.id));
          for (const [worldId, state] of worlds) {
            if (ids.has(worldId)) continue;
            worlds.delete(worldId);
            const work = stop(state).then(() => emit({ worldId, kind: 'removed' }));
            pending.add(work);
            void work.finally(() => pending.delete(work));
          }
          for (const worldId of ids) {
            const known = worlds.get(worldId);
            // 끝난 월드의 엔진이 내려간 뒤에 입력이 새로 오면 다시 띄운다.
            if (!known || (known.stopping && !known.child)) {
              worlds.set(worldId, {
                stopping: false,
                crashes: [],
                consecutive: 0,
                unavailable: 0,
                restartAt: 0,
                halted: false,
              });
            }
          }
          discoverCreation();
        } catch (error) {
          emit({ kind: 'discovery-error', diagnostic: errorDiagnostic(error) });
        }
      }
      for (const [worldId, state] of worlds) {
        if (!options.signal.aborted && !state.child && !state.halted && !state.stopping && now() >= state.restartAt)
          start(worldId, state);
      }
      try {
        await delay(100, undefined, { signal: options.signal });
      } catch {
        if (!options.signal.aborted) throw new Error('감독 대기가 실패했습니다.');
      }
    }
  } finally {
    await Promise.all([...worlds.values()].map(stop));
    await Promise.all(pending);
  }
}
