import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import type { PrismaClient } from '@opensamguk/db';
import { beforeEach, expect, it, vi } from 'vitest';
import { DATABASE_UNAVAILABLE_EXIT_CODE, engineExitCode } from './main';
import {
  CRASH_LIMIT,
  CRASH_MESSAGE,
  DATABASE_UNAVAILABLE_MESSAGE,
  PREOPEN_IDLE_KINDS,
  runSupervisor,
  type SupervisorEvent,
} from './supervisor';

// 감독의 100ms 대기만 가짜 시계로 넘겨 몇 분의 재시도를 실제로 기다리지 않는다.
const clock = vi.hoisted(() => ({ now: 0 }));
vi.mock('node:timers/promises', async (original) => ({
  ...(await original<typeof import('node:timers/promises')>()),
  setTimeout: async (ms: number) => {
    clock.now += ms;
    await new Promise((resolve) => setImmediate(resolve));
  },
}));
vi.mock('./admin/createRequests', () => ({ processWorldCreateRequest: vi.fn().mockResolvedValue(null) }));

const outage = () => Object.assign(new Error('private-marker'), { code: 'P1001' });

beforeEach(() => {
  clock.now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
});

/** codes의 순서대로 자식을 끝내고, 다 쓰면 마지막 자식을 살려 둔 채 until까지 시계를 돌린다. */
async function run(codes: (number | null)[], untilMs: number, findUnique = vi.fn().mockResolvedValue(null)) {
  const controller = new AbortController();
  const events: (SupervisorEvent & { at: number })[] = [];
  const errors: string[] = [];
  const findMany = vi.fn().mockResolvedValue([{ id: 'world' }]);
  const tx = {
    world: { findUnique: vi.fn().mockResolvedValue({ clockTick: 1 }) },
    engineHeartbeat: {
      upsert: vi.fn(async ({ update }: { update: { lastError: string } }) => void errors.push(update.lastError)),
    },
  };
  const db = {
    world: { findMany, findUnique },
    $transaction: async (work: (value: typeof tx) => Promise<unknown>) => {
      if (clock.now >= untilMs) controller.abort();
      return work(tx);
    },
  } as unknown as PrismaClient;
  let index = 0;
  await runSupervisor(db, {
    signal: controller.signal,
    spawnChild: () => {
      const child = Object.assign(new EventEmitter(), { pid: 1000 + index }) as unknown as ChildProcess;
      const code = codes[index++];
      if (code === undefined) controller.abort();
      queueMicrotask(() => child.emit('exit', code ?? 0, null));
      return child;
    },
    onEvent: (event) => {
      events.push({ ...event, at: clock.now });
      if (event.kind === 'halted') controller.abort();
    },
  });
  return { events, errors, findMany };
}

it('AC-INT-31-3 DB에 닿지 못한 종료는 몇 번이든 정지 횟수에 넣지 않고 최대 60초 간격으로 다시 시작한다', async () => {
  const { events, errors } = await run(Array<number>(12).fill(DATABASE_UNAVAILABLE_EXIT_CODE), Infinity);
  const retries = events.filter((event) => event.kind === 'retry');
  expect(events.some((event) => event.kind === 'halted')).toBe(false);
  expect(retries.map((event) => event.delayMs)).toEqual([
    1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000, 60000, 60000, 60000,
  ]);
  expect(retries.every((event) => event.cause === 'database' && event.exitCode === 75)).toBe(true);
  expect(new Set(errors)).toEqual(new Set([DATABASE_UNAVAILABLE_MESSAGE]));
  expect(events.filter((event) => event.kind === 'started')).toHaveLength(13);
});

it('AC-INT-31-3 코드 오류의 반복 종료는 DB 끊김이 섞여도 5회에서 멈춘다', async () => {
  const { events, errors } = await run([1, 75, 1, 75, 1, null, 1], Infinity);
  expect(events.filter((event) => event.kind === 'halted')).toHaveLength(1);
  expect(events.filter((event) => event.kind === 'retry' && event.cause === undefined)).toHaveLength(CRASH_LIMIT - 1);
  expect(events.filter((event) => event.cause === 'database')).toHaveLength(2);
  expect(errors.at(-1)).toBe(CRASH_MESSAGE);
});

it('AC-INT-31-3 정상 종료 뒤 월드 상태를 못 읽은 DB 오류도 정지 횟수에 넣지 않고 원인을 남긴다', async () => {
  const { events } = await run(Array<number>(6).fill(0), Infinity, vi.fn().mockRejectedValue(outage()));
  const retries = events.filter((event) => event.kind === 'retry');
  expect(retries).toHaveLength(6);
  expect(retries[0]).toMatchObject({ cause: 'database', exitCode: 0, diagnostic: { code: 'P1001' } });
  expect(JSON.stringify(events)).not.toContain('private-marker');
});

it('엔진의 종료 코드는 DB 연결 실패와 그 밖의 오류를 가른다', () => {
  expect(engineExitCode(outage())).toBe(75);
  expect(engineExitCode(new Error('규칙 오류'))).toBe(1);
  expect(engineExitCode(Object.assign(new Error('expired transaction'), { code: 'P2028' }))).toBe(1);
});

it('AC-INT-31-2 PREOPEN 월드는 엔진이 끝낼 수 있는 대기 입력이 있으면 종류와 상관없이 발견한다', async () => {
  const { findMany } = await run([], 0);
  const where = findMany.mock.calls[0]![0].where as { OR: unknown[] };
  expect(where.OR).toContainEqual({
    status: 'PREOPEN',
    inputEvents: { some: { status: 'PENDING', kind: { notIn: PREOPEN_IDLE_KINDS } } },
  });
  expect(PREOPEN_IDLE_KINDS).toEqual(['system.policy.enable', 'general.active']);
});
