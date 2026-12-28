import { randomUUID } from 'node:crypto';
import { saveFixtureWorld as saveInitialWorld } from '../../test/worldFixture';
import { deleteTestUsers } from '../../test/deleteTestUsers';
import { afterAll, expect, it } from 'vitest';
import { createDb } from '@opensamguk/db';
import { warFixture } from '../../test/warFixture';
import { controlClock } from '../world/clock';
import { acquireLease, releaseLease, renewLease } from '../lease';
import { TurnLoop } from '../turnLoop';
import { exportReplay, replayArchive } from '../replay';
import { loadWorld } from '../worldLoader';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('전용 테스트 DB가 필요합니다.');
const db = createDb(url);
const worlds: string[] = [];
const users: string[] = [];
afterAll(async () => {
  await db.world.deleteMany({ where: { id: { in: worlds } } });
  await deleteTestUsers(db, users);
  await db.$disconnect();
});

type Cast = Record<string, { nationId: number; birthYear: number }>;
/** 나라마다 처음 적은 사람이 군주다. */
async function open(startYear: number, cast: Cast) {
  const initial = await warFixture();
  delete initial.nationTurns;
  const names = Object.keys(cast);
  const template = initial.generals[0]!;
  const seated = new Set<number>();
  initial.startYear = startYear;
  initial.generals = names.map((name, index) => {
    const { nationId, birthYear } = cast[name]!;
    const ruler = !seated.has(nationId);
    seated.add(nationId);
    return {
      ...structuredClone(template),
      id: index + 1,
      userId: null,
      name,
      nationId,
      birthYear,
      activeFromYear: birthYear + 15,
      deathYear: 300,
      officerLevel: ruler ? 12 : 1,
      cityKey: initial.nations.find((row) => row.id === nationId)!.capitalCityKey!,
    };
  });
  const { worldId } = await saveInitialWorld(db, initial, {
    replayFormat: 3,
    name: '역사 사건 통합',
    turnTermMinutes: 60,
    endYear: null,
  });
  worlds.push(worldId);
  await controlClock(db, worldId, 'start');
  return { worldId, names };
}
async function play(startYear: number, cast: Cast, months: number) {
  const { worldId, names } = await open(startYear, cast);
  const lease = (await acquireLease(db, worldId))!;
  const loop = new TurnLoop(db, lease);
  for (let month = 1; month <= months; month++) {
    await renewLease(db, lease);
    await loop.advanceTo(month * 10_000);
  }
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, months).map((entry) => entry.stateHash)).toEqual(
    archive.months.map((row) => row.stateHash),
  );
  const news = await db.publicNationEvent.findMany({ where: { worldId, kind: 'event' } });
  const history = await db.nationHistory.findMany({ where: { worldId } });
  return {
    worldId,
    state: await loadWorld(db, worldId),
    news: news.map((row) => row.text),
    history: JSON.stringify(history.map((row) => row.data)),
    id: (name: string) => names.indexOf(name) + 1,
  };
}

it('AC-INT-32-10 나라가 넘어간 사건을 저장하고 연감에 남기고 그대로 재생한다', async () => {
  const { worldId, state, news, history, id } = await play(
    191,
    {
      원소: { nationId: 1, birthYear: 154 },
      한복: { nationId: 2, birthYear: 149 },
      순욱: { nationId: 2, birthYear: 163 },
    },
    7,
  );
  expect(state.events!.history).toContain('jizhou');
  expect(Object.keys(state.nations)).toEqual(['1']);
  expect(state.generals[id('한복')]!.nationId).toBe(1);
  expect(news.some((text) => text.startsWith('【기주를 넘긴 한복】'))).toBe(true);
  expect(news.some((text) => text.startsWith('한복: “'))).toBe(true);
  expect(history).toContain('기주를 넘긴 한복');
  const log = await db.generalLog.findFirst({ where: { worldId, generalId: id('한복'), commandKey: 'events.step' } });
  expect(log?.text).toContain('기주를 넘긴 한복');
});

/** 엔진을 새로 켠 것처럼 새 반복기로 그 때까지 진행한다. */
async function run(worldId: string, month: number, beforeCommit?: ConstructorParameters<typeof TurnLoop>[2]) {
  const lease = (await acquireLease(db, worldId, undefined, 120_000))!;
  try {
    await new TurnLoop(db, lease, beforeCommit).advanceTo(month * 10_000);
  } finally {
    await releaseLease(db, lease);
  }
}
const JIZHOU: Cast = { 원소: { nationId: 1, birthYear: 154 }, 한복: { nationId: 2, birthYear: 149 } };
const past = async (worldId: string) => (await loadWorld(db, worldId)).events!.history;
/** 관리자가 화면에서 보낸 시계 요청이다. 엔진이 번호를 매겨 처리한다. */
async function clockRequest(worldId: string, action: 'pause' | 'resume') {
  const id = randomUUID();
  users.push(id);
  await db.user.create({
    data: { id, email: `${id}@example.invalid`, passwordHash: 'not-a-login-hash', role: 'ADMIN' },
  });
  const kind = `admin.world.${action}`;
  return db.inputEvent.create({
    data: { worldId, userId: id, kind, idempotencyKey: `${kind}:${id}`, payload: { version: 1, reason: '점검' } },
  });
}

it('AC-INT-32-10 엔진을 다시 켜도 이미 살핀 달의 사건을 바뀐 상태로 다시 치르지 않는다', async () => {
  // 191년 6월부터 한복이 기주를 넘길 수 있다. 다섯째 달을 정산하면 6월이 된다.
  const { worldId } = await open(191, JIZHOU);
  // 사람이 맡은 나라는 넘어가지 않는다.
  const owner = randomUUID();
  users.push(owner);
  await db.user.create({ data: { id: owner, email: `${owner}@example.invalid`, passwordHash: 'not-a-login-hash' } });
  const hold = (userId: string | null, at: number | null) =>
    db.general.updateMany({
      where: { worldId, name: '한복' },
      data: { userId, lastActiveTick: at, residenceTick: at },
    });
  for (let month = 1; month <= 4; month++) await run(worldId, month);
  await hold(owner, 40_000);
  await run(worldId, 5);
  expect(await past(worldId)).not.toContain('jizhou');
  // 정산 뒤의 입력으로 조건이 맞게 바뀐 것을 흉내 낸다.
  for (const action of ['pause', 'resume'] as const) {
    await clockRequest(worldId, action);
    await run(worldId, 5);
  }
  await hold(null, null);
  await run(worldId, 5);
  expect(await past(worldId)).not.toContain('jizhou');
  // 다음 달에는 보통 때처럼 살핀다.
  await run(worldId, 6);
  expect(await past(worldId)).toContain('jizhou');
}, 120_000);

it('AC-INT-32-10 월 정산 직후 멈춘 월드도 관리자 입력보다 먼저 그 달의 사건을 치른다', async () => {
  const { worldId } = await open(191, JIZHOU);
  for (let month = 1; month <= 4; month++) await run(worldId, month);
  // 정산을 저장한 다음 걸음에서 엔진이 멈춘다.
  const crash = run(worldId, 5, {
    beforeCommit: async (tx) => {
      const { monthlyTick } = await tx.world.findUniqueOrThrow({ where: { id: worldId } });
      const step = { worldId, kind: 'events.step', tick: 50_000 };
      if (monthlyTick === 50_000 && (await tx.inputEvent.findFirst({ where: step }))) throw Error('engine-crash');
    },
  });
  await expect(crash).rejects.toThrow('engine-crash');
  expect((await db.world.findUniqueOrThrow({ where: { id: worldId } })).monthlyTick).toBe(50_000);
  expect(await past(worldId)).not.toContain('jizhou');
  await controlClock(db, worldId, 'pause');
  const { id } = await clockRequest(worldId, 'resume');
  await run(worldId, 5);
  expect(await past(worldId)).toContain('jizhou');
  const month = await db.yearbookSnapshot.findUniqueOrThrow({ where: { worldId_tick: { worldId, tick: 50_000 } } });
  const step = await db.inputEvent.findFirstOrThrow({ where: { worldId, kind: 'events.step', tick: 50_000 } });
  const resumed = await db.inputEvent.findUniqueOrThrow({ where: { id } });
  expect([step.sequence, resumed.status, resumed.sequence]).toEqual([
    month.sequence + 1,
    'APPLIED',
    month.sequence + 2,
  ]);
  await run(worldId, 6);
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 6).map((entry) => entry.stateHash)).toEqual(archive.months.map((row) => row.stateHash));
}, 120_000);

it('AC-INT-32-10 군주와 장수가 죽는 사건을 저장하고 그대로 재생한다', async () => {
  const { state, history, id } = await play(
    200,
    {
      손책: { nationId: 1, birthYear: 175 },
      손권: { nationId: 1, birthYear: 182 },
      조조: { nationId: 2, birthYear: 155 },
      관우: { nationId: 2, birthYear: 162 },
    },
    5,
  );
  expect(state.events!.history).toContain('sun-ce');
  expect(state.generals[id('손권')]).toMatchObject({ nationId: 1, officerLevel: 12 });
  expect(state.lineage!.persons[id('손책')]!.exit).toMatchObject({ cause: 'DIED' });
  expect(history).toContain('손책의 죽음');
});
