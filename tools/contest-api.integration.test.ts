import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { inferRouterOutputs } from '@trpc/server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb, type Prisma } from '../packages/db/src/index';
import {
  ADMIN_END_KIND,
  CONTEST_STEP_KIND,
  contestHoldings,
  DEFAULT_CONTEST_CONFIG,
  providedRuleData,
  type ContestState,
} from '../packages/rules/src/index';
import { contestInitial, wealth } from '../packages/rules/test/contestFixture';
import { hashState } from '../packages/shared/src/node/hashState';
import { saveInitialWorld } from '../apps/engine/src/world/persistence';
import { controlClock } from '../apps/engine/src/world/clock';
import { acquireLease, releaseLease } from '../apps/engine/src/lease';
import { processAdminEnd } from '../apps/engine/src/admin/end';
import { settlePendingBattle } from '../apps/engine/test/tacticalSettlement';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { loadReplayState } from '../apps/engine/src/monthly';
import { exportReplay, replayArchive, replayToEnd } from '../apps/engine/src/replay';
import { buildServer } from '../apps/server/src/server';
import { newSession } from '../apps/server/src/auth/session';
import type { AppRouter } from '../apps/server/src/router';
import { authzCase } from '../apps/server/src/authz/case';
import { categories } from '../apps/server/src/authz/coverage';
import { recruitmentFixtureData } from './fixtures/recruitment';
import { initializeIntegrationResources } from './integration-resources';
import { testDatabaseUrl } from './test-database';
import { deleteTestUsers } from '../apps/engine/test/deleteTestUsers';

// AC-INT-32-2, -3, -4: 사람 셋과 NPC 40명을 둔 작은 월드에서 실제 HTTP, PostgreSQL, 엔진, 재생을 검증한다.
// 항목은 core2026 81e101ff의 tournamentRouter, tournamentWorker, nationBettingRouter, auctionRouter, auctionWorker,
// neutralAuctionPersistence 시험에서 골랐다. 시험 코드는 우리 구조에 맞춰 새로 썼다.
if (!process.env.TEST_DATABASE_URL) throw Error('전용 테스트 DB가 필요합니다.');
const db = createDb(testDatabaseUrl({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL }).href);
const M = 10_000;
const now = Date.now();
const worldIds: string[] = [];
const userIds: string[] = [];
const app = await buildServer({ db, now: () => now, logging: false });
let base: string;

type Out = inferRouterOutputs<AppRouter>;
type Results = { 'general.create': Out['general']['create'] } & {
  [K in keyof Out['tournament'] as `tournament.${K}`]: Out['tournament'][K];
} & { [K in keyof Out['betting'] as `betting.${K}`]: Out['betting'][K] } & {
  [K in keyof Out['auction'] as `auction.${K}`]: Out['auction'][K];
};
type User = { id: string; cookie: string };
type Player = User & { generalId: number };
const MUTATIONS = [
  'general.create',
  'tournament.join',
  'tournament.setAuto',
  'tournament.placeBet',
  'tournament.start',
  'tournament.cancel',
  'betting.place',
  'auction.open',
  'auction.bid',
  'auction.openUnique',
];
/** 라우트 이름과 입력 종류가 다른 것만 적는다. */
const KINDS: Record<string, string> = {
  'tournament.setAuto': 'tournament.auto',
  'tournament.placeBet': 'tournament.bet',
  'auction.openUnique': 'auction.unique',
};
const kindOf = (route: string) => KINDS[route] ?? route;

async function rpc<R extends keyof Results>(route: R, input: unknown, user?: User) {
  const mutation = MUTATIONS.includes(route);
  const encoded = JSON.stringify(input);
  const response = await fetch(`${base}/trpc/${route}${mutation ? '' : `?input=${encodeURIComponent(encoded)}`}`, {
    method: mutation ? 'POST' : 'GET',
    headers: {
      origin: 'http://127.0.0.1:5173',
      ...(user ? { cookie: user.cookie } : {}),
      ...(mutation ? { 'content-type': 'application/json' } : {}),
    },
    ...(mutation ? { body: encoded } : {}),
  });
  type Envelope = { result?: { data: Results[R] }; error?: { data: { code: string }; message: string } };
  const payload = (await response.json()) as Envelope | Envelope[];
  const body = Array.isArray(payload) ? payload[0]! : payload;
  return { status: response.status, data: body.result?.data, error: body.error };
}
async function user(): Promise<User> {
  const id = randomUUID();
  userIds.push(id);
  await db.user.create({ data: { id, email: `${id}@example.invalid`, passwordHash: 'not-a-login-hash' } });
  const session = newSession(now);
  await db.session.create({ data: { id: session.id, userId: id, expiresAt: session.expiresAt } });
  return { id, cookie: `sid=${session.token}` };
}
async function admin(): Promise<User> {
  const created = await user();
  await db.user.update({ where: { id: created.id }, data: { role: 'ADMIN' } });
  return created;
}
async function advance(id: string, tick: number, fail = false) {
  const lease = await acquireLease(db, id, randomUUID(), 120_000);
  if (!lease) throw Error('시험 실행권이 없습니다.');
  try {
    const hooks = {
      beforeCommit: async () => {
        throw Error('contest-save-failure');
      },
    };
    await new TurnLoop(db, lease, fail ? hooks : {}).advanceTo(tick);
    await settlePendingBattle(db, id);
  } finally {
    await releaseLease(db, lease);
  }
}
const snapshot = (id: string) => db.$transaction((tx) => loadReplayState(tx, id), { timeout: 30_000 });
const clock = async (id: string) => (await db.world.findUniqueOrThrow({ where: { id } })).clockTick;
async function checkReplay(id: string) {
  await advance(id, await clock(id));
  const { monthlyTick } = await db.world.findUniqueOrThrow({ where: { id } });
  await advance(id, monthlyTick + M);
  const archive = await exportReplay(db, id);
  const hashes = replayArchive(archive, archive.months.length).map((row) => row.stateHash);
  expect(hashes).toEqual(archive.months.map((row) => row.stateHash));
  expect(hashes.length).toBeGreaterThan(0);
}
function initialWorld() {
  const initial = contestInitial(40);
  initial.seed = `contest-pg-${randomUUID()}`;
  for (const general of initial.generals) general.nextTurnTick = 1_000_000_000;
  initial.diplomacies = initial.diplomacies.map((row) => ({ ...row, state: 'NON_AGGRESSION', untilTick: 1_000_000 }));
  return initial;
}
async function join(id: string, name: string): Promise<Player> {
  const player = await user();
  const creating = rpc(
    'general.create',
    {
      worldId: id,
      name,
      leadership: 55,
      strength: 55,
      intel: 55,
      politics: 55,
      charm: 55,
      sex: 'MALE',
      portraitId: null,
    },
    player,
  );
  try {
    const deadline = performance.now() + 10_000;
    const where = { worldId: id, userId: player.id, kind: 'general.create', status: 'PENDING' as const };
    while (!(await db.inputEvent.findFirst({ where }))) {
      if (performance.now() >= deadline) throw Error(`장수 생성 접수가 없습니다: ${(await creating).status}`);
      await delay(10);
    }
    await advance(id, await clock(id));
    const result = await creating;
    expect(result.status, JSON.stringify(result.error)).toBe(200);
  } finally {
    await creating;
  }
  const general = await db.general.findUniqueOrThrow({
    where: { worldId_userId: { worldId: id, userId: player.id } },
  });
  return { ...player, generalId: general.id };
}
async function fixture(options: { endYear?: number; enabled?: boolean; merchant?: boolean; seed?: string } = {}) {
  const initial = initialWorld();
  if (options.seed) initial.seed = options.seed;
  // 새 장수는 금 1000으로 시작한다. 첫 달부터 모두 볼 수 있게 열리는 때와 남길 금과 한도만 낮춘다.
  const config = structuredClone(DEFAULT_CONTEST_CONFIG);
  config.tournament.startPercent = 100;
  config.tournament.bet.max = 300;
  config.nationBetting.schedule = [{ afterYears: 0, maxNations: null, nations: 1, bonus: 2000 }];
  config.auction.openAfterTurns = 0;
  config.auction.bidKeep = 100;
  // 상인의 매물이 번호를 먼저 가져가지 않게 거의 열리지 않게 둔다. 상인을 보는 시험만 첫 달에 반드시 연다.
  config.auction.neutral.chanceBase = options.merchant ? 1 : 1_000_000;
  // 가난한 월드에서 배수가 1이면 물량이 100에 못 미쳐 열리지 않는다.
  config.auction.neutral.multiplier.min = 2;
  const provided = providedRuleData(initial, 60);
  delete provided['contest-v1'];
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '토너먼트와 경매 검증',
    turnTermMinutes: 60,
    endYear: options.endYear ?? null,
    replayFormat: 3,
    exactFeatureData: true,
    featureData: {
      ...provided,
      ...recruitmentFixtureData(initial),
      ...(options.enabled === false ? {} : { 'contest-v1': { version: 1, config } }),
    },
  });
  worldIds.push(worldId);
  await controlClock(db, worldId, 'start');
  const players = [await join(worldId, '첫째'), await join(worldId, '둘째'), await join(worldId, '셋째')] as const;
  return { id: worldId, startYear: initial.startYear, players };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const head = (f: Pick<Fixture, 'id'>, player: Player, requestId: string = randomUUID()) => ({
  worldId: f.id,
  requestId,
  expectedGeneralId: player.generalId,
});
const LISTING = { kind: 'buyRice', amount: 400, turns: 1, startBid: 300, finishBid: 600 } as const;
type SendRoute =
  | 'tournament.join'
  | 'tournament.setAuto'
  | 'tournament.placeBet'
  | 'betting.place'
  | 'auction.open'
  | 'auction.bid'
  | 'auction.openUnique';
async function send(f: Fixture, player: Player, route: SendRoute, payload: object) {
  const input = { ...head(f, player), ...payload };
  const result = await rpc(route, input, player);
  expect(result.status, `${route}: ${JSON.stringify(result.error)}`).toBe(200);
  expect(result.data).toMatchObject({ status: 'pending', requestId: input.requestId, kind: kindOf(route) });
  return input;
}
/** API를 거치지 않고 대기 입력을 넣는다. 접수 뒤에 처지가 바뀐 요청을 엔진이 다시 보는지 확인한다. */
async function slip(f: Fixture, player: Player, kind: string, payload: Prisma.InputJsonObject) {
  const requestId = randomUUID();
  await db.inputEvent.create({
    data: {
      worldId: f.id,
      userId: player.id,
      generalId: player.generalId,
      kind,
      idempotencyKey: `${kind}:${requestId}`,
      payload,
      status: 'PENDING',
    },
  });
  return requestId;
}
const balance = async (player: User) =>
  (await db.heritageAccount.findUnique({ where: { userId: player.id } }))?.balance ?? 0;
const setBalance = (player: User, points: number) =>
  db.heritageAccount.upsert({
    where: { userId: player.id },
    create: { userId: player.id, balance: points },
    update: { balance: points },
  });
async function enabled<T extends { enabled: boolean }>(value: T | undefined) {
  if (!value?.enabled) throw Error('켜진 월드의 조회가 아닙니다.');
  return value as Extract<T, { enabled: true }>;
}

beforeAll(async () => {
  await initializeIntegrationResources(db);
  base = await app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  try {
    await app.close();
    await db.sanction.deleteMany({ where: { userId: { in: userIds } } });
    await db.world.deleteMany({ where: { id: { in: worldIds } } });
    await deleteTestUsers(db, userIds);
  } finally {
    await db.$disconnect();
  }
});

// ---------------------------------------------------------------- 권한

// 권한 사례는 상태를 바꾸지 않는다. 신청을 받는 월드, 베팅을 받는 월드, 대회가 없는 월드를 저마다 함께 쓴다.
const FINISHED = 5 * M + 500;
const BETTING = 3 * M + 7000;
const once = <T>(make: () => Promise<T>) => {
  let value: Promise<T> | undefined;
  return () => (value ??= make());
};
const entryWorld = once(async () => {
  // 달마다 사람 장수가 명품을 찾는다. 경매를 열 장수가 같은 부위를 먼저 얻으면 409가 되므로, 찾지 않는 시드를 쓴다.
  const f = await fixture({ seed: 'unique-auction-2' });
  await send(f, f.players[1], 'auction.open', { ...LISTING, turns: 24 });
  await advance(f.id, await clock(f.id));
  await setBalance(f.players[2], 5000);
  await send(f, f.players[2], 'auction.openUnique', { itemKey: 'weapon_15', amount: 5000 });
  await advance(f.id, FINISHED);
  while ((await snapshot(f.id)).state.contest!.tournament.open?.stage !== 1)
    await advance(f.id, (await clock(f.id)) + M);
  await setBalance(f.players[0], 6000);
  return f;
});
const betWorld = once(async () => {
  const f = await fixture();
  await advance(f.id, BETTING);
  return f;
});
const idleWorld = once(async () => {
  const f = await fixture();
  await advance(f.id, M);
  const input = { worldId: f.id, requestId: randomUUID(), seq: 1 };
  expect((await rpc('tournament.cancel', input, await admin())).status).toBe(200);
  await advance(f.id, await clock(f.id));
  return f;
});
const ROUTES = [
  'tournament.current',
  'tournament.betting',
  'tournament.rankings',
  'tournament.history',
  'tournament.detail',
  'tournament.join',
  'tournament.setAuto',
  'tournament.placeBet',
  'tournament.start',
  'tournament.cancel',
  'tournament.request',
  'betting.list',
  'betting.detail',
  'betting.place',
  'betting.request',
  'auction.list',
  'auction.uniqueDetail',
  'auction.history',
  'auction.open',
  'auction.bid',
  'auction.openUnique',
  'auction.request',
] as const satisfies readonly (keyof Results)[];
const ADMIN_ROUTES: readonly string[] = ['tournament.start', 'tournament.cancel'];
const REQUEST_KIND = {
  'tournament.request': ['tournament.join', { seq: 2 }],
  'betting.request': ['betting.place', { bettingId: 1, selection: [0], amount: 10 }],
  'auction.request': ['auction.bid', { auctionId: 1, amount: 300 }],
} as const;

for (const route of ROUTES)
  for (const category of categories)
    it(
      `${route} ${category}`,
      authzCase(route, category, async () => {
        const make = route === 'tournament.placeBet' ? betWorld : route === 'tournament.start' ? idleWorld : entryWorld;
        const f = await make();
        const forAdmin = ADMIN_ROUTES.includes(route);
        const player = forAdmin ? { ...(await admin()), generalId: 0 } : f.players[0];
        const stranger = await user();
        const caller = category === 'unauthenticated' ? undefined : category === 'otherUser' ? stranger : player;
        const requestId = randomUUID();
        const before = hashState(await snapshot(f.id));
        const clean = () => db.inputEvent.deleteMany({ where: { worldId: f.id, status: 'PENDING' } });
        const sanction =
          category === 'sanctioned'
            ? await db.sanction.create({
                data: { userId: player.id, worldId: f.id, createdBy: player.id, reason: '권한 검증' },
              })
            : null;
        try {
          const stored = REQUEST_KIND[route as keyof typeof REQUEST_KIND];
          if (stored)
            await db.inputEvent.create({
              data: {
                worldId: f.id,
                userId: player.id,
                generalId: player.generalId,
                kind: stored[0],
                idempotencyKey: `${stored[0]}:${requestId}`,
                payload: stored[1],
                status: 'PENDING',
              },
            });
          const world = await db.world.findUniqueOrThrow({ where: { id: f.id } });
          const contest = world.contestState as unknown as ContestState;
          const seq = contest.tournament.open?.seq ?? 1;
          const target = contest.tournament.open?.matches.find((row) => row.attackerId > 0)?.attackerId ?? 1;
          const payload: Record<(typeof ROUTES)[number], object> = {
            'tournament.current': {},
            'tournament.betting': {},
            'tournament.rankings': {},
            'tournament.history': {},
            'tournament.detail': { seq: 1 },
            'tournament.join': { ...head(f, player), seq },
            'tournament.setAuto': { ...head(f, player), enabled: false },
            'tournament.placeBet': { ...head(f, player), seq, targetId: target, amount: 10 },
            'tournament.start': { requestId },
            'tournament.cancel': { requestId, seq: 2 },
            'tournament.request': { requestId },
            'betting.list': {},
            'betting.detail': { bettingId: 1 },
            'betting.place': { ...head(f, player), bettingId: 1, selection: [0], amount: 10 },
            'betting.request': { requestId },
            'auction.list': {},
            'auction.uniqueDetail': { auctionId: 2 },
            'auction.history': {},
            'auction.open': { ...head(f, player), ...LISTING },
            'auction.bid': { ...head(f, player), auctionId: 1, amount: 300 },
            'auction.openUnique': { ...head(f, player), itemKey: 'horse_15', amount: 5000 },
            'auction.request': { requestId },
          };
          const input = { worldId: f.id, ...payload[route], ...(category === 'invalidInput' ? { unknown: true } : {}) };
          const result = await rpc(route, input, caller);
          const mutation = MUTATIONS.includes(route);
          const expected =
            category === 'unauthenticated'
              ? 401
              : category === 'invalidInput'
                ? 400
                : category === 'otherUser' && forAdmin
                  ? 403
                  : category === 'otherUser' && (mutation || stored)
                    ? 404
                    : category === 'sanctioned' && mutation
                      ? 403
                      : 200;
          expect(result.status, `${route} ${category}: ${JSON.stringify(result.error)}`).toBe(expected);
          if (result.status === 200) {
            const text = JSON.stringify(result.data);
            expect(text).not.toContain(world.seed);
            for (const row of userIds) expect(text).not.toContain(row);
          }
          if (route === 'tournament.current' && result.status === 200) {
            const board = await enabled(result.data as Out['tournament']['current']);
            const can = {
              success: { ok: true },
              sanctioned: { code: 'ACTOR_SANCTIONED' },
              otherUser: { code: 'NO_GENERAL' },
            };
            expect(board.canJoin).toMatchObject(can[category as keyof typeof can]);
            expect(board.admin).toBeNull();
            expect(board.me?.generalId ?? null).toBe(category === 'otherUser' ? null : player.generalId);
          }
          expect(hashState(await snapshot(f.id))).toBe(before);
          const pending = await db.inputEvent.count({
            where: { worldId: f.id, status: 'PENDING', kind: kindOf(route) },
          });
          expect(pending).toBe(mutation && expected === 200 ? 1 : 0);
        } finally {
          await clean();
          if (sanction) await db.sanction.delete({ where: { id: sanction.id } });
        }
      }),
      120_000,
    );

// ---------------------------------------------------------------- 처리

it('AC-INT-32-4 접수는 상태를 바꾸지 않고, 저장이 실패하면 되돌리며, 같은 요청은 한 번만 처리한다', async () => {
  const f = await fixture();
  const [host, second, third] = f.players;
  const before = await snapshot(f.id);
  const open = await send(f, host, 'auction.open', LISTING);
  expect(hashState(await snapshot(f.id))).toBe(hashState(before));
  expect((await rpc('auction.open', open, host)).data).toMatchObject({ status: 'pending' });
  expect((await rpc('auction.open', { ...open, startBid: 310 }, host)).status).toBe(409);
  expect((await rpc('auction.open', { ...open, requestId: randomUUID() }, host)).status).toBe(409);
  // 남의 장수 번호를 넣어도 내 장수가 아니면 받지 않는다.
  const forged = { ...head(f, second), ...LISTING, expectedGeneralId: third.generalId };
  expect((await rpc('auction.open', forged, second)).status).toBe(409);

  await expect(advance(f.id, await clock(f.id), true)).rejects.toThrow('contest-save-failure');
  expect(hashState(await snapshot(f.id))).toBe(hashState(before));
  expect(await db.inputEvent.count({ where: { worldId: f.id, kind: 'auction.open', status: 'PENDING' } })).toBe(1);

  await advance(f.id, await clock(f.id));
  const opened = await snapshot(f.id);
  const auctionId = opened.state.contest!.auction.open[0]!.id;
  expect(opened.state.generals[host.generalId]!.rice).toBe(before.state.generals[host.generalId]!.rice - 400);
  expect(wealth(opened.state)).toEqual(wealth(before.state));
  expect((await rpc('auction.open', open, host)).data).toMatchObject({ status: 'applied', targetId: auctionId });
  expect((await rpc('auction.request', { worldId: f.id, requestId: open.requestId }, host)).data).toMatchObject({
    status: 'applied',
    kind: 'auction.open',
  });
  expect((await rpc('auction.bid', { ...head(f, host), auctionId, amount: 300 }, host)).status).toBe(403);

  // 같은 값을 거의 함께 보내면 앞선 것만 적용하고 뒤의 것은 사유와 함께 기각한다.
  const first = await send(f, second, 'auction.bid', { auctionId, amount: 300 });
  const late = await send(f, third, 'auction.bid', { auctionId, amount: 300 });
  await advance(f.id, await clock(f.id));
  expect((await rpc('auction.request', { worldId: f.id, requestId: first.requestId }, second)).data).toMatchObject({
    status: 'applied',
  });
  expect((await rpc('auction.request', { worldId: f.id, requestId: late.requestId }, third)).data).toMatchObject({
    status: 'rejected',
    code: 'BID_TOO_LOW',
  });
  await send(f, third, 'auction.bid', { auctionId, amount: 400 });
  await advance(f.id, await clock(f.id));
  const after = await snapshot(f.id);
  const gold = (id: number) => after.state.generals[id]!.gold - before.state.generals[id]!.gold;
  expect([gold(second.generalId), gold(third.generalId)]).toEqual([0, -400]);
  expect(wealth(after.state)).toEqual(wealth(before.state));
  const board = await enabled((await rpc('auction.list', { worldId: f.id }, third)).data);
  expect(board.unique).toMatchObject({ available: true, points: 0, open: [], canOpen: { code: 'NO_POINTS' } });
  expect(board.buyRice.find((row) => row.id === auctionId)).toMatchObject({
    lot: { resource: 'rice', amount: 400 },
    pay: 'gold',
    highest: { person: { id: third.generalId }, amount: 400, mine: true },
    unitPrice: 1,
    nextBid: 401,
    closes: { tick: M },
    hostedByMe: false,
  });

  // 끝나기 직전에 입찰하면 마감이 뒤로 밀리고, 밀린 마감이 지나야 닫힌다.
  await advance(f.id, M - 100);
  await send(f, second, 'auction.bid', { auctionId, amount: 450 });
  await advance(f.id, M - 100);
  const closes = (await snapshot(f.id)).state.contest!.auction.open[0]!.closesTick;
  expect(closes).toBeGreaterThan(M);
  await advance(f.id, closes);
  expect(await db.contestRecord.count({ where: { worldId: f.id, kind: 'auction' } })).toBe(0);
  await advance(f.id, closes + 1);
  const sold = (await rpc('auction.history', { worldId: f.id }, second)).data!.rows;
  expect(sold).toMatchObject([{ id: auctionId, outcome: 'sold', price: 450, winner: { id: second.generalId } }]);
  await checkReplay(f.id);
  expect((await rpc('auction.history', { worldId: f.id }, second)).data!.rows).toHaveLength(1);
}, 300_000);

it('AC-INT-32-2, -3 신청부터 결승까지 정한 간격으로 진행하고 상과 배당을 한 번만 준다', async () => {
  const f = await fixture();
  const [entrant, second, third] = f.players;
  await advance(f.id, M);
  const board = async () => enabled((await rpc('tournament.current', { worldId: f.id }, entrant)).data);
  const opened = await board();
  expect(opened).toMatchObject({
    current: { seq: 1, stage: 1, next: { tick: 2 * M } },
    canJoin: { ok: true },
    auto: true,
  });

  const gold = async (player: Player) => (await snapshot(f.id)).state.generals[player.generalId]!.gold;
  const start = await gold(entrant);
  const held = wealth((await snapshot(f.id)).state);
  await send(f, entrant, 'tournament.join', { seq: 1 });
  await send(f, second, 'tournament.setAuto', { enabled: false });
  await advance(f.id, M);
  expect(await gold(entrant)).toBe(start - opened.fee);
  expect(wealth((await snapshot(f.id)).state)).toEqual(held);
  // 이미 신청했으면 그대로 받고 참가비를 다시 걷지 않는다.
  await send(f, entrant, 'tournament.join', { seq: 1 });
  await advance(f.id, M);
  expect(await gold(entrant)).toBe(start - opened.fee);

  const ready = hashState(await snapshot(f.id));
  await advance(f.id, 2 * M - 1);
  const standings = () => db.tournamentStanding.count({ where: { worldId: f.id } });
  await advance(f.id, 2 * M);
  await expect(advance(f.id, 2 * M + 1000, true)).rejects.toThrow('contest-save-failure');
  expect(await standings()).toBe(0);
  await advance(f.id, 2 * M + 1000);
  const playing = (await board()).current!;
  // 한 턴의 60분의 1마다 한 경기씩이라 1,000 tick이면 여섯 경기다.
  expect(playing).toMatchObject({ stage: 2, phase: 6, entrantCount: 64, mine: { entered: true, reach: '예선' } });
  expect(playing.preliminary).toHaveLength(8);
  expect(playing.preliminary.every((group) => group.rows.length === 8 && group.lastFight!.lines.length > 2)).toBe(true);
  const ids = playing.preliminary.flatMap((group) => group.rows.map((row) => row.person.id));
  expect(ids).not.toContain(second.generalId);
  expect(await standings()).toBeGreaterThan(0);
  expect(hashState(await snapshot(f.id))).not.toBe(ready);
  expect((await rpc('tournament.join', { ...head(f, second), seq: 1 }, second)).status).toBe(409);

  await advance(f.id, BETTING);
  const betting = async (player: Player) => enabled((await rpc('tournament.betting', { worldId: f.id }, player)).data);
  const pool = await betting(second);
  expect(pool).toMatchObject({ open: true, current: { stage: 6 }, mine: 0, rules: { min: 10, max: 300 } });
  expect(pool.rows).toHaveLength(16);
  // 무명장수에게는 걸 수 없다.
  expect(pool.rows.map((row) => row.bettable)).toEqual(pool.rows.map((row) => row.person.id > 0));
  expect(pool.current!.bracket).toHaveLength(15);
  expect(pool.total).toBeGreaterThan(0);
  const targets = pool.rows.map((row) => row.person.id).filter((id) => id > 0);
  const before = [await gold(second), await gold(third)];
  await send(f, second, 'tournament.placeBet', { seq: 1, targetId: targets[0], amount: 200 });
  const over = await slip(f, second, 'tournament.bet', { seq: 1, targetId: targets[1]!, amount: 200 });
  await send(f, third, 'tournament.placeBet', { seq: 1, targetId: targets[1], amount: 50 });
  await advance(f.id, BETTING);
  // 접수할 때는 한도 안이어도 처리할 때 넘으면 받지 않는다.
  expect((await rpc('tournament.request', { worldId: f.id, requestId: over }, second)).data).toMatchObject({
    status: 'rejected',
    code: 'STAKE_LIMIT',
  });
  expect([await gold(second), await gold(third)]).toEqual([before[0]! - 200, before[1]! - 50]);
  const own = await betting(second);
  expect(own).toMatchObject({ total: pool.total + 250, mine: 200, remaining: Math.min(100, before[0]! - 700) });
  expect(own.rows.find((row) => row.person.id === targets[1])!.mine).toBe(0);
  expect(
    (await rpc('tournament.placeBet', { ...head(f, third), seq: 1, targetId: 999, amount: 10 }, third)).status,
  ).toBe(400);

  await advance(f.id, 4 * M + 7000);
  expect((await board()).current!.stage).toBeGreaterThan(6);
  expect(
    (await rpc('tournament.placeBet', { ...head(f, third), seq: 1, targetId: targets[0], amount: 10 }, third)).status,
  ).toBe(409);
  // 한 걸음씩 옮겨 끝나는 걸음의 금을 본다. 상금이 생기고 참가비와 당첨되지 않은 금이 사라진다.
  let previous = wealth((await snapshot(f.id)).state).gold;
  const step = Math.ceil(M / 60);
  while (!(await db.contestRecord.findFirst({ where: { worldId: f.id, kind: 'tournament' } }))) {
    previous = wealth((await snapshot(f.id)).state).gold;
    const tick = (await clock(f.id)) + step;
    expect(tick).toBeLessThan(6 * M);
    await advance(f.id, tick);
  }
  const detail = (await rpc('tournament.detail', { worldId: f.id, seq: 1 }, second)).data!;
  const paid = detail.rewards.reduce((sum, row) => sum + (row.paidTo ? row.gold : 0), 0);
  const { total, paid: shared } = detail.betting!;
  expect(total).toBe(own.total);
  expect(wealth((await snapshot(f.id)).state).gold - previous).toBe(paid - (total - shared) - opened.fee);
  expect(detail).toMatchObject({ outcome: 'finished', bracket: { length: 15 } });
  expect(detail.bracket.at(-1)!.winnerId).toBe(detail.champion!.id);
  expect(detail.bracket.every((row) => row.fight !== null)).toBe(true);

  const tables = (await rpc('tournament.rankings', { worldId: f.id }, entrant)).data!;
  expect(tables.map((row) => row.event)).toEqual(['total', 'leadership', 'strength', 'intel']);
  const table = tables.find((row) => row.event === detail.event)!.rows;
  const keys = table.map((row) => [-row.score, -row.games, -row.win, -row.draw, row.lose]);
  const compare = (a: number[], b: number[]) => a.map((value, index) => value - b[index]!).find((gap) => gap) ?? 0;
  expect(keys).toEqual([...keys].sort(compare));
  const rows = await db.tournamentStanding.findMany({ where: { worldId: f.id } });
  const sum = (key: 'win' | 'lose' | 'prizes') => rows.reduce((acc, row) => acc + row[key], 0);
  expect(sum('win')).toBe(sum('lose'));
  expect(sum('prizes')).toBe(detail.champion!.id > 0 ? 1 : 0);

  const news = await db.publicNationEvent.findMany({ where: { worldId: f.id, kind: 'tournament' } });
  expect(news.some((row) => row.text.includes('우승'))).toBe(true);
  const { rows: once, next } = (await rpc('tournament.history', { worldId: f.id }, second)).data!;
  expect([once.length, next]).toEqual([1, null]);
  expect(await db.inputEvent.count({ where: { worldId: f.id, kind: CONTEST_STEP_KIND } })).toBeGreaterThan(3);
  await checkReplay(f.id);
  expect((await rpc('tournament.detail', { worldId: f.id, seq: 1 }, second)).data).toEqual(detail);
}, 600_000);

it('AC-INT-32-2 관리자만 대회를 멈추고 열며, 멈추면 참가비를 돌려준다', async () => {
  const f = await fixture();
  const [player] = f.players;
  const boss = await admin();
  await advance(f.id, M);
  const before = (await snapshot(f.id)).state.generals[player.generalId]!.gold;
  await send(f, player, 'tournament.join', { seq: 1 });
  await advance(f.id, M);
  const start = () => rpc('tournament.start', { worldId: f.id, requestId: randomUUID() }, boss);
  const cancel = (caller: User, seq: number) =>
    rpc('tournament.cancel', { worldId: f.id, requestId: randomUUID(), seq }, caller);
  expect((await cancel(player, 1)).status).toBe(403);
  expect((await start()).status).toBe(409);
  // 화면에서 본 대회가 아니면 멈추지 않는다.
  expect((await cancel(boss, 2)).status).toBe(409);
  expect((await cancel(boss, 1)).data).toMatchObject({ status: 'pending' });
  await advance(f.id, M);
  expect((await snapshot(f.id)).state.generals[player.generalId]!.gold).toBe(before);
  const board = await enabled((await rpc('tournament.current', { worldId: f.id }, boss)).data);
  expect(board).toMatchObject({
    current: null,
    last: { seq: 1, outcome: 'cancelled', champion: null },
    me: null,
    admin: { canStart: { ok: true }, canCancel: { ok: false, code: 'NO_TOURNAMENT' } },
  });
  expect((await start()).status).toBe(200);
  await advance(f.id, M);
  expect((await snapshot(f.id)).state.contest!.tournament.open).toMatchObject({ seq: 2, event: 'total', stage: 1 });
  await checkReplay(f.id);
}, 240_000);

it('AC-INT-32-3 국가 베팅은 유산 포인트를 한도까지 한 번만 빼고, 결과가 나오면 맞힌 계정에 모두 나눈다', async () => {
  const f = await fixture();
  const [entrant, second, third] = f.players;
  await setBalance(second, 500);
  await setBalance(third, 2000);
  await advance(f.id, M);
  const detail = async (player: User) =>
    enabled((await rpc('betting.detail', { worldId: f.id, bettingId: 1 }, player)).data);
  const list = await enabled((await rpc('betting.list', { worldId: f.id }, second)).data);
  expect(list).toMatchObject({ points: 500, rules: { min: 10, max: 1000, step: 10 } });
  expect(list.bettings).toMatchObject([{ id: 1, name: '천통국 예상', selectCount: 1, phase: 'open', bonus: 2000 }]);
  const { candidates } = await detail(second);
  expect(candidates).toHaveLength(2);
  const winner = candidates.find((row) => row.nation.id === 1)!.index;
  const loser = candidates.find((row) => row.nation.id === 2)!.index;
  const place = (player: Player, selection: number[], amount: number) =>
    rpc('betting.place', { ...head(f, player), bettingId: 1, selection, amount }, player);
  expect((await place(second, [winner], 15)).status).toBe(400);
  expect((await place(second, [winner, loser], 10)).status).toBe(400);
  expect((await place(second, [winner], 600)).status).toBe(409);
  expect((await place(entrant, [winner], 10)).status).toBe(409);

  const first = await send(f, second, 'betting.place', { bettingId: 1, selection: [winner], amount: 400 });
  await send(f, third, 'betting.place', { bettingId: 1, selection: [loser], amount: 600 });
  const poor = await slip(f, second, 'betting.place', { bettingId: 1, selection: [winner], amount: 200 });
  const over = await slip(f, third, 'betting.place', { bettingId: 1, selection: [winner], amount: 600 });
  await expect(advance(f.id, M, true)).rejects.toThrow('contest-save-failure');
  expect([await balance(second), await balance(third)]).toEqual([500, 2000]);
  await advance(f.id, M);
  expect([await balance(second), await balance(third)]).toEqual([100, 1400]);
  const status = async (player: Player, requestId: string) =>
    (await rpc('betting.request', { worldId: f.id, requestId }, player)).data;
  expect(await status(second, first.requestId)).toMatchObject({ status: 'applied', targetId: 1 });
  expect(await status(second, poor)).toMatchObject({ status: 'rejected', code: 'NO_POINTS' });
  expect(await status(third, over)).toMatchObject({ status: 'rejected', code: 'STAKE_LIMIT' });
  expect((await rpc('betting.place', first, second)).data).toMatchObject({ status: 'applied' });
  const view = await detail(second);
  expect(view).toMatchObject({ mine: 400, remaining: 100, points: 100, betting: { total: 3000 } });
  expect(view.choices).toMatchObject([
    { selection: [loser], staked: 600, mine: 0, multiplier: 5 },
    { selection: [winner], staked: 400, mine: 400, multiplier: 7.5, expected: 3000 },
  ]);
  expect(JSON.stringify(view)).not.toContain(third.id);
  await checkReplay(f.id);

  // 나라가 하나만 남으면 다음 걸음에서 정산한다. 도시를 바로 옮겼으므로 여기부터는 재생을 견주지 않는다.
  await db.city.updateMany({ where: { worldId: f.id, nationId: 2 }, data: { nationId: 1 } });
  await advance(f.id, await clock(f.id));
  expect([await balance(second), await balance(third)]).toEqual([3100, 1400]);
  const settled = await detail(second);
  expect(settled).toMatchObject({
    betting: { phase: 'finished', total: 3000 },
    result: { outcome: 'settled', winners: [winner] },
    canBet: { ok: false },
  });
  expect(settled.choices.find((row) => row.mine > 0)).toMatchObject({ expected: 3000, matched: 1 });
  const entries = await db.heritageEntry.findMany({ where: { userId: second.id }, orderBy: { id: 'asc' } });
  expect(entries.map((row) => [row.kind, row.delta])).toEqual([
    ['BET_STAKE', -400],
    ['BET_PAYOUT', 3000],
  ]);
  await advance(f.id, await clock(f.id));
  expect(await db.contestRecord.count({ where: { worldId: f.id, kind: 'betting' } })).toBe(1);
}, 300_000);

it('AC-INT-32-4 상인의 매물은 달마다 한 번만 열리고, 낙찰되면 매물만 생기고 대금은 사라진다', async () => {
  const f = await fixture({ merchant: true });
  const [, buyer] = f.players;
  await advance(f.id, M - 1);
  await expect(advance(f.id, M, true)).rejects.toThrow('contest-save-failure');
  expect((await snapshot(f.id)).state.contest!.auction.open).toEqual([]);
  await advance(f.id, M);
  const board = async () => enabled((await rpc('auction.list', { worldId: f.id }, buyer)).data);
  const opened = await board();
  // 첫 달의 확률은 1이라 두 종류가 하나씩 열린다.
  expect([opened.buyRice.length, opened.sellRice.length]).toEqual([1, 1]);
  await advance(f.id, M);
  expect((await snapshot(f.id)).state.contest!.auction.nextId).toBe(3);
  const row = opened.buyRice[0]!;
  expect(row).toMatchObject({ host: null, highest: null, pay: 'gold', canBid: { ok: true } });
  expect(row.closes.tick - row.opened.tick).toBeGreaterThanOrEqual(3 * M);

  await send(f, buyer, 'auction.bid', { auctionId: row.id, amount: row.startBid });
  await advance(f.id, M);
  await advance(f.id, row.closes.tick);
  const mine = async () => (await snapshot(f.id)).state.generals[buyer.generalId]!;
  const before = await mine();
  await advance(f.id, row.closes.tick + 1);
  const after = await mine();
  expect([after.rice - before.rice, after.gold - before.gold]).toEqual([row.lot.amount, 0]);
  expect((await board()).recent.find((entry) => entry.id === row.id)).toMatchObject({
    outcome: 'sold',
    host: null,
    winner: { id: buyer.generalId },
    price: row.startBid,
  });
  await checkReplay(f.id);
}, 300_000);

it('AC-INT-32-4 유니크 경매는 유산 포인트로 입찰하고, 가명만 보이며, 낙찰하면 장비로 받고 재생한다', async () => {
  // 달마다 10%로 사람 장수가 명품을 찾는다. 낙찰자가 먼저 찾으면 보유 한도로 24턴 밀리므로, 찾지 않는 시드를 쓴다.
  const f = await fixture({ seed: 'unique-auction-2' });
  const [host, second, third] = f.players;
  await setBalance(host, 6000);
  await setBalance(second, 20_000);
  await setBalance(third, 5000);
  const itemKey = 'horse_15';
  const board = async (player: Player) => {
    const { unique } = await enabled((await rpc('auction.list', { worldId: f.id }, player)).data);
    if (!unique.available) throw Error(unique.reason);
    return unique;
  };
  expect((await rpc('auction.openUnique', { ...head(f, host), itemKey: 'horse_01', amount: 5000 }, host)).status).toBe(
    400,
  );
  expect((await rpc('auction.openUnique', { ...head(f, host), itemKey, amount: 6001 }, host)).status).toBe(409);
  const opened = await send(f, host, 'auction.openUnique', { itemKey, amount: 5000 });
  await expect(advance(f.id, await clock(f.id), true)).rejects.toThrow('contest-save-failure');
  expect(await balance(host)).toBe(6000);
  await advance(f.id, await clock(f.id));
  expect(await balance(host)).toBe(1000);
  expect((await rpc('auction.request', { worldId: f.id, requestId: opened.requestId }, host)).data).toMatchObject({
    status: 'applied',
    kind: 'auction.unique',
    targetId: 1,
  });
  const mine = await board(host);
  expect(mine).toMatchObject({
    points: 1000,
    open: [{ id: 1, title: '적토마 경매', hostedByMe: true, extendable: true, highest: { amount: 5000, mine: true } }],
    canOpen: { ok: false, code: 'ALREADY_HOSTING' },
  });
  expect(mine.items).toHaveLength(112);
  const seen = await board(second);
  expect(seen).toMatchObject({
    open: [{ hostAlias: mine.alias, hostedByMe: false, nextBid: 5050, canBid: { ok: true } }],
  });
  expect((await board(third)).open[0]!.canBid).toMatchObject({ ok: false, code: 'NO_POINTS' });

  // 접수한 뒤 잔액이 줄면 처리할 때 받지 않는다.
  const poor = await slip(f, third, 'auction.bid', { auctionId: 1, amount: 5050 });
  await send(f, second, 'auction.bid', { auctionId: 1, amount: 6000, extend: true });
  await advance(f.id, await clock(f.id));
  expect((await rpc('auction.request', { worldId: f.id, requestId: poor }, third)).data).toMatchObject({
    status: 'rejected',
    code: 'NO_POINTS',
  });
  expect([await balance(host), await balance(second)]).toEqual([6000, 14_000]);
  await send(f, second, 'auction.bid', { auctionId: 1, amount: 7000, extend: true });
  await advance(f.id, await clock(f.id));
  expect(await balance(second)).toBe(13_000);
  const detail = (await rpc('auction.uniqueDetail', { worldId: f.id, auctionId: 1 }, host)).data!;
  expect(detail.bids.map((row) => [row.amount, row.mine])).toEqual([
    [7000, false],
    [6000, false],
    [5000, true],
  ]);
  // 장수를 넘겨받은 계정에는 앞 주인의 입찰이 내 입찰로 보이지 않는다.
  const heir = await user();
  const place = { where: { worldId_id: { worldId: f.id, id: second.generalId } } };
  await db.general.update({ ...place, data: { userId: heir.id } });
  const taken = { ...heir, generalId: second.generalId };
  expect((await board(taken)).open[0]!.highest).toMatchObject({ amount: 7000, mine: false });
  expect(
    (await rpc('auction.uniqueDetail', { worldId: f.id, auctionId: 1 }, heir)).data!.bids.some((row) => row.mine),
  ).toBe(false);
  await db.general.update({ ...place, data: { userId: second.id } });
  // 최고 입찰자는 앞서 낸 값을 돌려받으므로 가진 포인트보다 그만큼 더 부를 수 있다.
  expect(detail.maxBid).toBe(detail.points);
  expect((await rpc('auction.uniqueDetail', { worldId: f.id, auctionId: 1 }, second)).data).toMatchObject({
    points: 13_000,
    maxBid: 20_000,
  });
  const text = JSON.stringify([detail, await board(host)]);
  for (const { name } of await db.general.findMany({ where: { worldId: f.id, id: second.generalId } }))
    expect(text).not.toContain(name);
  expect(text).not.toContain('generalId');

  // 1순위가 연장을 바라 한 턴 미룬 뒤 낙찰한다.
  const closes = (await board(host)).open[0]!.closes.tick;
  for (let tick = M; tick <= closes; tick += M) await advance(f.id, tick);
  await advance(f.id, closes + 1);
  expect((await board(host)).open).toMatchObject([{ closes: { tick: closes + M }, extendable: false }]);
  await advance(f.id, closes + M + 1);
  const { state } = await snapshot(f.id);
  expect(state.equipment!.generals[second.generalId]).toMatchObject({ horse: itemKey });
  expect(await board(second)).toMatchObject({
    points: 13_000,
    open: [],
    finished: [{ id: 1, phase: 'finished', highest: { amount: 7000, mine: true } }],
  });
  expect((await rpc('auction.uniqueDetail', { worldId: f.id, auctionId: 1 }, host)).data).toMatchObject({
    phase: 'finished',
    canBid: { ok: false, code: 'AUCTION_CLOSED' },
  });
  const entries = await db.heritageEntry.findMany({ where: { worldId: f.id }, orderBy: { id: 'asc' } });
  expect(entries.filter((row) => row.kind.startsWith('AUCTION')).map((row) => [row.kind, row.delta])).toEqual([
    ['AUCTION_BID', -5000],
    // 계정 번호 차례로 적으므로 둘의 앞뒤는 정하지 않는다.
    ...(host.id < second.id
      ? [
          ['AUCTION_REFUND', 5000],
          ['AUCTION_BID', -6000],
        ]
      : [
          ['AUCTION_BID', -6000],
          ['AUCTION_REFUND', 5000],
        ]),
    ['AUCTION_BID', -1000],
  ]);
  const news = await db.publicNationEvent.findMany({ where: { worldId: f.id, kind: 'auction' } });
  expect(news.filter((row) => row.text.startsWith('【보물수배】'))).toHaveLength(2);
  await checkReplay(f.id);
}, 600_000);

async function holdings(f: Fixture) {
  const [entrant, second, third] = f.players;
  await setBalance(third, 6000);
  await send(f, entrant, 'auction.open', { ...LISTING, turns: 24 });
  await advance(f.id, await clock(f.id));
  await send(f, second, 'auction.bid', { auctionId: 1, amount: 300 });
  await advance(f.id, M);
  await send(f, entrant, 'tournament.join', { seq: 1 });
  await send(f, third, 'betting.place', { bettingId: 1, selection: [0], amount: 100 });
  await send(f, third, 'auction.openUnique', { itemKey: 'weapon_15', amount: 5000 });
  await advance(f.id, await clock(f.id));
  const held = contestHoldings((await snapshot(f.id)).state);
  expect(held.gold).toBeGreaterThan(300);
  expect(held.rice).toBe(400);
  expect(await balance(third)).toBe(900);
}
const record = async (f: Fixture, kind: string, number: number) =>
  (await db.contestRecord.findUniqueOrThrow({ where: { worldId_kind_number: { worldId: f.id, kind, number } } })).data;

it('AC-INT-32-4 종료 연도에 닿으면 맡은 금과 쌀과 포인트를 돌려준 상태로 끝내고 종료 해시까지 재생한다', async () => {
  const f = await fixture({ endYear: 191, seed: 'unique-auction-2' });
  expect(f.startYear).toBe(191);
  await holdings(f);
  await advance(f.id, 12 * M);
  expect((await db.world.findUniqueOrThrow({ where: { id: f.id } })).status).toBe('ENDED');
  const { state } = await snapshot(f.id);
  expect(contestHoldings(state)).toEqual({ gold: 0, rice: 0 });
  expect(state.contest!.closed).toBe(true);
  expect(await record(f, 'betting', 1)).toMatchObject({ outcome: 'refunded', paid: 100 });
  const refunds = await db.heritageEntry.findMany({ where: { worldId: f.id, kind: 'BET_REFUND' } });
  expect(refunds).toMatchObject([{ userId: f.players[2].id, delta: 100 }]);
  expect(await record(f, 'auction', 1)).toMatchObject({ outcome: 'cancelled' });
  expect(await record(f, 'unique', 2)).toMatchObject({ outcome: 'cancelled', winner: null });
  expect(await balance(f.players[2])).toBeGreaterThanOrEqual(6000);
  const archive = await exportReplay(db, f.id);
  expect(replayToEnd(archive)).toEqual(archive.end);
  const late = { ...head(f, f.players[2]), seq: 1 };
  expect((await rpc('tournament.join', late, f.players[2])).status).toBe(412);
}, 600_000);

it('AC-INT-32-4 관리자가 끝낸 월드도 모두 돌려주고 종료 해시까지 재생한다', async () => {
  const f = await fixture({ seed: 'unique-auction-2' });
  await holdings(f);
  const before = wealth((await snapshot(f.id)).state);
  await controlClock(db, f.id, 'pause');
  const boss = await admin();
  const world = await db.world.findUniqueOrThrow({ where: { id: f.id } });
  const event = await db.inputEvent.create({
    data: {
      worldId: f.id,
      userId: boss.id,
      kind: ADMIN_END_KIND,
      idempotencyKey: `${ADMIN_END_KIND}:${randomUUID()}`,
      payload: {
        version: 1,
        confirmName: world.name,
        expectedRevision: world.clockRevision,
        reason: '환불 검증',
      } satisfies Prisma.InputJsonObject,
      status: 'PENDING',
    },
  });
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${f.id} FOR UPDATE`;
      await processAdminEnd(tx, await tx.world.findUniqueOrThrow({ where: { id: f.id } }), event);
    },
    { timeout: 30_000 },
  );
  expect((await db.world.findUniqueOrThrow({ where: { id: f.id } })).status).toBe('ENDED');
  const { state } = await snapshot(f.id);
  expect(contestHoldings(state)).toEqual({ gold: 0, rice: 0 });
  expect(wealth(state)).toEqual(before);
  expect(await balance(f.players[2])).toBe(6000);
  expect(await record(f, 'tournament', 1)).toMatchObject({ outcome: 'cancelled' });
  const archive = await exportReplay(db, f.id);
  expect(replayToEnd(archive)).toEqual(archive.end);
}, 300_000);

it('AC-INT-32-4 기능이 생기기 전 월드는 꺼진 답을 주고 그대로 진행하고 재생한다', async () => {
  const f = await fixture({ enabled: false });
  const [player] = f.players;
  for (const route of ['tournament.current', 'tournament.betting', 'betting.list', 'auction.list'] as const)
    expect((await rpc(route, { worldId: f.id }, player)).data).toMatchObject({ enabled: false, worldId: f.id });
  expect((await rpc('tournament.join', { ...head(f, player), seq: 1 }, player)).status).toBe(412);
  await checkReplay(f.id);
  expect((await db.world.findUniqueOrThrow({ where: { id: f.id } })).contestState).toBeNull();
  expect(await db.contestRecord.count({ where: { worldId: f.id } })).toBe(0);
}, 240_000);
