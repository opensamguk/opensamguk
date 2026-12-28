import { beforeEach, expect, it, vi } from 'vitest';
import type { Prisma, PrismaClient } from '@opensamguk/db';
import type { Lease } from './lease';
import { processInputs } from './inputs';
import { storedFixture } from '../test/storedFixture';
import initialJson from '../test/fixtures/monthly-initial.json';
import type { WorldInit } from '@opensamguk/rules';
import { TurnLoop } from './turnLoop';

vi.mock('./inputs', () => ({ processInputs: vi.fn().mockResolvedValue(null) }));
vi.mock('./admin/executor', () => ({ processAdminInputs: vi.fn().mockResolvedValue(null) }));
vi.mock('./worldLoader', () => ({ loadWorld: vi.fn().mockResolvedValue({}) }));
vi.mock('./lease', async (original) => ({
  ...(await original<typeof import('./lease')>()),
  lockLease: vi.fn(),
  keepLease: vi.fn(),
  databaseNow: vi.fn().mockResolvedValue(new Date(0)),
}));

beforeEach(() => vi.clearAllMocks());

// 정상 호출의 기준 인자만 본다. 전환 원자성은 소유 fixture의 실제 PG 시험으로 검증한다.
function fixture(status: 'PAUSED' | 'RUNNING', human: boolean, modern = false) {
  const world = {
    id: 'binding-world',
    ...storedFixture(initialJson.initial as unknown as WorldInit, 30).world,

    status,
    preset: null,
    treatyFormat: null,
    personnelFormat: null,

    endYear: null,
    outcomeFromSequence: 0,
    policyFromSequence: modern ? 0 : null,
    actionSequence: 7,
    clockTick: 600,
    clockAnchorAt: new Date(0),
    clockMode: 'REALTIME',
    monthlyTick: 0,
    startYear: 190,
    turnTermMinutes: 30,
  };
  let locked = false;
  const tx = {
    logisticsMovement: { groupBy: async () => [] },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join('?').trim().replace(/\s+/g, ' ');
      if (values.length !== 1 || values[0] !== world.id) throw new Error(`예상하지 않은 원시 조회 인자: ${sql}`);
      if (sql === 'SELECT * FROM "World" WHERE id = ? FOR UPDATE') {
        locked = true;
        return [world];
      }
      if (locked && sql === 'SELECT "key", "value" FROM "WorldExtSlice" WHERE "worldId" = ? ORDER BY "key"')
        return [
          { key: 'intel', value: {} },
          { key: 'troop', value: { troops: {} } },
        ];
      throw new Error(`예상하지 않은 원시 조회: ${sql}`);
    }),
    world: { findUniqueOrThrow: vi.fn().mockResolvedValue(world) },
    treaty: {
      findMany: vi.fn(async ({ where }: Prisma.TreatyFindManyArgs) => {
        if (!locked || where?.worldId !== world.id) throw new Error('잠근 월드의 조약 조회가 아닙니다.');
        return [];
      }),
    },
    general: { findFirst: vi.fn().mockResolvedValue(human ? { id: 1 } : null) },
    city: { findMany: async () => initialJson.initial.cities },
  };
  const db = { $transaction: vi.fn(async (run: (value: typeof tx) => unknown) => run(tx)) };
  const loop = new TurnLoop(db as unknown as PrismaClient, { worldId: world.id } as Lease);
  return { world, tx, run: () => loop.advanceTo(999) };
}

it.each(['PAUSED', 'RUNNING'] as const)('%s 정상 사람 호출은 지평과 구분한 잠근 T를 넘긴다', async (status) => {
  const f = fixture(status, true);
  await f.run();
  expect(processInputs).toHaveBeenCalledExactlyOnceWith(
    f.tx,
    f.world,
    status === 'PAUSED' ? 600 : 999,
    undefined,
    expect.any(Function),
  );
  expect(f.tx.general.findFirst).not.toHaveBeenCalled();
});

it.each(['PAUSED', 'RUNNING'] as const)('%s 정상 NPC 호출에는 사람 기준을 넣지 않는다', async (status) => {
  const f = fixture(status, false);
  await f.run();
  expect(processInputs).toHaveBeenCalledExactlyOnceWith(
    f.tx,
    f.world,
    status === 'PAUSED' ? 600 : 999,
    undefined,
    expect.any(Function),
  );
});

it.each(['PAUSED', 'RUNNING'] as const)('%s 방침 모드는 사람 기준 조회를 더하지 않는다', async (status) => {
  const f = fixture(status, true, true);
  await f.run();
  expect(processInputs).toHaveBeenCalledExactlyOnceWith(
    f.tx,
    f.world,
    status === 'PAUSED' ? 600 : 999,
    undefined,
    expect.any(Function),
  );
  expect(f.tx.general.findFirst).not.toHaveBeenCalled();
});
