import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { controlClock } from '../apps/engine/src/world/clock';
import { acquireLease, releaseLease } from '../apps/engine/src/lease';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { loadWorld } from '../apps/engine/src/worldLoader';
import { enqueueNotifications } from '../packages/db/src/index';
import { notificationEvents } from '../packages/shared/src/notifications';
import { accountHttp, expectStatus, type TestUser } from './fixtures/accountHttp';

// AC-INT-32-6: 검토에서 나온 서버와 엔진의 경계를 실제 HTTP, PostgreSQL, 엔진으로 지킨다.
const http = accountHttp();
const { db, query, mutate } = http;
beforeAll(() => http.start());
afterAll(() => http.stop());

async function advance(worldId: string, tick?: number) {
  const lease = await acquireLease(db, worldId, randomUUID(), 120_000);
  if (!lease) throw Error('시험 실행권이 없습니다.');
  try {
    const { clockTick } = await db.world.findUniqueOrThrow({ where: { id: worldId } });
    await new TurnLoop(db, lease).advanceTo(tick ?? clockTick);
  } finally {
    await releaseLease(db, lease);
  }
}
/** 사람이 맡은 장수에게는 마지막 활동과 거주를 시작한 때가 있어야 엔진이 월드를 읽는다. */
async function start(worldId: string) {
  await db.general.updateMany({
    where: { worldId, userId: { not: null } },
    data: { lastActiveTick: 0, residenceTick: 0 },
  });
  await controlClock(db, worldId, 'start');
}
const setBalance = (user: TestUser, balance: number) =>
  db.heritageAccount.upsert({
    where: { userId: user.id },
    create: { userId: user.id, balance },
    update: { balance },
  });
const balance = async (user: TestUser) =>
  (await db.heritageAccount.findUniqueOrThrow({ where: { userId: user.id } })).balance;
const envelope = (worldId: string, expectedGeneralId: number) => ({
  worldId,
  requestId: randomUUID(),
  expectedGeneralId,
});

it('AC-INT-32-6 감찰은 지금 나라에 온 뒤의 턴 기록만 보이고, 본인에게만 알린 기록은 감춘다', async () => {
  const officer = await http.user();
  const worldId = await http.world();
  const [ruler, member] = await db.general.findMany({
    where: { worldId, nationId: 1 },
    orderBy: [{ officerLevel: 'desc' }, { id: 'asc' }],
  });
  const row = (id: number) => ({ worldId_id: { worldId, id } });
  await db.general.update({ where: row(ruler!.id), data: { userId: officer.id } });
  await db.general.update({ where: row(member!.id), data: { nationJoinedTick: 100 } });
  const log = (tick: number, commandKey: string, text: string) => ({
    worldId,
    generalId: member!.id,
    tick,
    commandKey,
    kind: 'success',
    text,
  });
  await db.generalLog.createMany({
    data: [
      log(50, 'spy', '앞 나라에서 살핀 도시'),
      log(150, 'spy', '지금 나라에서 살핀 도시'),
      log(160, 'affair.checkOwner', '그 장수의 주인은 아무개입니다.'),
      log(170, 'contest', '유산 경매 기록'),
      log(180, 'farm', '농사 기록'),
    ],
  });
  const battle = (tick: number, text: string) => ({ worldId, tick, attackerId: 1, generalId: member!.id, text });
  await db.battleLog.createMany({ data: [battle(60, '앞 나라의 싸움'), battle(190, '지금 나라의 싸움')] });
  const read = async () => {
    const reply = await query('inspection.memberRecords', { worldId, generalId: member!.id }, officer);
    expectStatus(reply, 200, '감찰');
    const { logs, battles } = reply.data as unknown as { logs: { text: string }[]; battles: { text: string }[] };
    return [logs.map((entry) => entry.text), battles.map((entry) => entry.text)];
  };
  expect(await read()).toEqual([['농사 기록', '지금 나라에서 살핀 도시'], ['지금 나라의 싸움']]);
  // 임관한 때를 모르면 어느 나라의 기록인지 가를 수 없어 아무것도 보이지 않는다.
  await db.general.update({ where: row(member!.id), data: { nationJoinedTick: null } });
  expect(await read()).toEqual([[], []]);
}, 60_000);

it('AC-INT-32-6 멈추거나 끝난 월드에서는 어떤 유산 혜택도 사지 못한다', async () => {
  const user = await http.user();
  const worldId = await http.world({ 1: user });
  await setBalance(user, 5000);
  const input = { worldId, expectedGeneralId: 1, expectedCost: 200, benefit: 'domesticSuccess', level: 1 };
  for (const status of ['PAUSED', 'ENDED'] as const) {
    await db.world.update({
      where: { id: worldId },
      data: { status, endedAt: status === 'ENDED' ? new Date() : null },
    });
    expect((await mutate('heritage.purchase', input, user)).status).toBe(412);
  }
  expect(await balance(user)).toBe(5000);
}, 60_000);

it('AC-INT-32-6 추방을 접수한 뒤 외교권을 받은 장수는 적용할 때 추방하지 않는다', async () => {
  const [ruler, target] = [await http.user(), await http.user()];
  const worldId = await http.world();
  const [head, member] = await db.general.findMany({
    where: { worldId, nationId: 1 },
    orderBy: [{ officerLevel: 'desc' }, { id: 'asc' }],
  });
  const row = (id: number) => ({ worldId_id: { worldId, id } });
  await db.general.update({ where: row(head!.id), data: { userId: ruler.id } });
  await db.general.update({ where: row(member!.id), data: { userId: target.id } });
  await start(worldId);
  const requestId = randomUUID();
  const sent = await mutate('personnel.expel', { worldId, requestId, generalId: member!.id }, ruler);
  expectStatus(sent, 200, '추방');
  expectStatus(
    await mutate('diplomaticDocuments.setDelegate', { worldId, generalId: member!.id, role: 'AMBASSADOR' }, ruler),
    200,
    '외교권',
  );
  await advance(worldId);
  expect(
    await db.inputEvent.findFirstOrThrow({
      where: { worldId, kind: 'personnel.expel' },
      select: { status: true, result: true },
    }),
  ).toMatchObject({ status: 'REJECTED', result: { code: 'BAD_STATE', message: '외교권자는 추방할 수 없습니다.' } });
  expect((await db.general.findUniqueOrThrow({ where: row(member!.id) })).nationId).toBe(1);
}, 60_000);

it('AC-INT-32-3 두 월드의 입찰이 서로의 잔액을 돌려주어도 엔진이 엇갈려 멈추지 않는다', async () => {
  const users = [await http.user(), await http.user()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const [low, high] = users as [TestUser, TestUser];
  for (const user of users) await setBalance(user, 20_000);
  // 월드마다 1순위와 새 입찰자가 서로 반대다.
  const open = async (leader: TestUser, bidder: TestUser) => {
    const worldId = await http.world({ 1: leader, 2: bidder });
    await start(worldId);
    await advance(worldId, 30_001);
    const auction = { ...envelope(worldId, 1), itemKey: 'horse_15', amount: 5000 };
    expectStatus(await mutate('auction.openUnique', auction, leader), 200, '경매');
    await advance(worldId);
    // 달마다 저절로 열리는 경매도 번호를 함께 쓴다.
    const { contest } = await db.$transaction((tx) => loadWorld(tx, worldId));
    const bid = { ...envelope(worldId, 2), auctionId: contest!.auction.unique[0]!.id, amount: 6000, extend: true };
    expectStatus(await mutate('auction.bid', bid, bidder), 200, '입찰');
    return worldId;
  };
  const worlds = [await open(high, low), await open(low, high)];
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let locked = () => {};
  const ready = new Promise<void>((resolve) => (locked = resolve));
  const holder = db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "userId" FROM "HeritageAccount" WHERE "userId" = ${low.id} FOR UPDATE`;
      locked();
      await held;
    },
    { timeout: 60_000 },
  );
  await ready;
  const engines = Promise.allSettled(worlds.map((id) => advance(id)));
  // 두 엔진이 모두 잔액 잠금에서 기다릴 때 푼다. 순서가 엇갈리면 여기서 교착이 난다.
  try {
    for (let tries = 0; ; tries++) {
      const [row] = await db.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%HeritageAccount%'`;
      if (row!.waiting === 2) break;
      if (tries > 100) throw Error('두 엔진이 잔액 잠금에 닿지 않았습니다.');
      await delay(100);
    }
  } finally {
    release();
    await holder;
  }
  expect((await engines).map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
  expect([await balance(low), await balance(high)]).toEqual([14_000, 14_000]);
}, 120_000);

it('AC-INT-32-6 디스코드로 받는 사람에게도 모든 알림 종류가 저장된다', async () => {
  const user = await http.user();
  const worldId = await http.world({ 1: user });
  await db.notificationTarget.create({
    data: {
      userId: user.id,
      endpoint: 'encrypted',
      last4: '0000',
      events: [...notificationEvents],
      verifiedAt: new Date(),
    },
  });
  const entries = notificationEvents.map((event) => ({
    worldId,
    userId: user.id,
    event,
    dedupeKey: randomUUID(),
    payload: { worldId, worldName: '천하', year: 190, month: 1, text: '알림' },
  }));
  expect(await db.$transaction((tx) => enqueueNotifications(tx, entries))).toBe(notificationEvents.length);
}, 60_000);
