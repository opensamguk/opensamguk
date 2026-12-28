import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb } from '../packages/db/src/index';
import {
  CANDIDATE_RULES,
  heldUniques,
  inactiveRemovalTick,
  POSSESSION_KIND,
  providedRuleData,
} from '../packages/rules/src/index';
import { contestInitial } from '../packages/rules/test/contestFixture';
import { hashState } from '../packages/shared/src/node/hashState';
import { saveInitialWorld } from '../apps/engine/src/world/persistence';
import { controlClock } from '../apps/engine/src/world/clock';
import { acquireLease, releaseLease } from '../apps/engine/src/lease';
import { settlePendingBattle } from '../apps/engine/test/tacticalSettlement';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { loadReplayState } from '../apps/engine/src/monthly';
import { exportReplay, replayArchive, replayEpilogue, replayToEnd } from '../apps/engine/src/replay';
import { buildServer } from '../apps/server/src/server';
import { newSession } from '../apps/server/src/auth/session';
import type { AppRouter } from '../apps/server/src/router';
import { authzCase } from '../apps/server/src/authz/case';
import { categories } from '../apps/server/src/authz/coverage';
import { recruitmentFixtureData } from './fixtures/recruitment';
import { initializeIntegrationResources } from './integration-resources';
import { testDatabaseUrl } from './test-database';
import { recordTestTurns } from '../apps/engine/test/seasonFixture';
import { deleteTestUsers } from '../apps/engine/test/deleteTestUsers';

// AC-INT-32-6: 시나리오 사건, 이민족 소환, 신상 요청, 설문을 실제 HTTP, PostgreSQL, 엔진, 재생으로 잇는다.
if (!process.env.TEST_DATABASE_URL) throw Error('전용 테스트 DB가 필요합니다.');
const db = createDb(testDatabaseUrl({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL }).href);
const M = 10_000;
const now = Date.now();
const worldIds: string[] = [];
const userIds: string[] = [];
const app = await buildServer({ db, now: () => now, logging: false });
let base: string;

type In = inferRouterInputs<AppRouter>;
type Out = inferRouterOutputs<AppRouter>;
type Area = 'affair' | 'survey' | 'general' | 'account';
type User = { id: string; cookie: string };
type Player = User & { generalId: number };
const QUERIES = ['affair.status', 'affair.candidates', 'affair.request', 'survey.list', 'survey.comments'];

async function rpc<A extends Area, R extends keyof Out[A] & string>(route: `${A}.${R}`, input: unknown, user?: User) {
  const mutation = !QUERIES.includes(route);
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
  type Envelope = { result?: { data: Out[A][R] }; error?: { data: { code: string }; message: string } };
  const payload = (await response.json()) as Envelope | Envelope[];
  const body = Array.isArray(payload) ? payload[0]! : payload;
  return { status: response.status, data: body.result?.data, error: body.error };
}
async function user(role: 'USER' | 'ADMIN' = 'USER'): Promise<User> {
  const id = randomUUID();
  userIds.push(id);
  await db.user.create({ data: { id, email: `${id}@example.invalid`, passwordHash: 'not-a-login-hash', role } });
  const session = newSession(now);
  await db.session.create({ data: { id: session.id, userId: id, expiresAt: session.expiresAt } });
  return { id, cookie: `sid=${session.token}` };
}
async function advance(id: string, tick: number, fail = false) {
  const lease = await acquireLease(db, id, randomUUID(), 120_000);
  if (!lease) throw Error('시험 실행권이 없습니다.');
  const beforeCommit = async () => {
    throw Error('affair-save-failure');
  };
  try {
    await new TurnLoop(db, lease, fail ? { beforeCommit } : {}).advanceTo(tick);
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
async function build(edit: (initial: ReturnType<typeof contestInitial>) => void = () => {}, classic = false) {
  const initial = contestInitial(6);
  initial.seed = `affair-pg-${randomUUID()}`;
  for (const general of initial.generals) general.nextTurnTick = 1_000_000_000;
  initial.diplomacies = initial.diplomacies.map((row) => ({ ...row, state: 'NON_AGGRESSION', untilTick: 1_000_000 }));
  edit(initial);
  const provided = providedRuleData(initial, 60);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '신상과 사건 검증',
    turnTermMinutes: 60,
    endYear: null,
    replayFormat: 3,
    exactFeatureData: true,
    featureData: {
      ...provided,
      ...recruitmentFixtureData(initial),
      'world-events-v1': { ...(provided['world-events-v1'] as object), classic },
    },
  });
  worldIds.push(worldId);
  return worldId;
}
async function join(id: string, name: string, extra: object = {}, player?: User): Promise<Player> {
  const owner = player ?? (await user());
  const stats = { leadership: 55, strength: 55, intel: 55, politics: 55, charm: 55, sex: 'MALE' };
  const creating = rpc('general.create', { worldId: id, name, ...stats, portraitId: null, ...extra }, owner);
  try {
    const deadline = performance.now() + 10_000;
    const where = { worldId: id, userId: owner.id, kind: 'general.create', status: 'PENDING' as const };
    while (!(await db.inputEvent.findFirst({ where }))) {
      if (performance.now() >= deadline) throw Error(`장수 생성 접수가 없습니다: ${JSON.stringify(await creating)}`);
      await delay(10);
    }
    await advance(id, await clock(id));
    const result = await creating;
    expect(result.status, JSON.stringify(result.error)).toBe(200);
  } finally {
    await creating;
  }
  const where = { worldId_userId: { worldId: id, userId: owner.id } };
  return { ...owner, generalId: (await db.general.findUniqueOrThrow({ where })).id };
}
type Action = In['affair']['submit']['action'];
const envelope = (worldId: string, player: Player, action: Action, requestId: string = randomUUID()) => ({
  worldId,
  requestId,
  expectedGeneralId: player.generalId,
  action,
});
/** 요청을 보내고 엔진이 처리한 뒤의 결과를 읽는다. */
async function act(worldId: string, player: Player, action: Action) {
  const input = envelope(worldId, player, action);
  const sent = await rpc('affair.submit', input, player);
  expect(sent.status, JSON.stringify(sent.error)).toBe(200);
  expect(sent.data).toMatchObject({ status: 'pending' });
  await advance(worldId, await clock(worldId));
  return (await rpc('affair.request', { worldId, requestId: input.requestId }, player)).data!;
}
const balance = async (player: User) =>
  (await db.heritageAccount.findUnique({ where: { userId: player.id } }))?.balance ?? 0;
const setBalance = (player: User, points: number) =>
  db.heritageAccount.upsert({
    where: { userId: player.id },
    create: { userId: player.id, balance: points },
    update: { balance: points },
  });
async function board(worldId: string, player: User) {
  const { data } = await rpc('affair.status', { worldId }, player);
  if (!data?.enabled) throw Error('켜진 월드의 조회가 아닙니다.');
  return data;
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

const survey = (worldId: string, extra: object = {}) => ({
  worldId,
  title: '다음 기수의 속도',
  body: '원하는 턴 시간을 고르세요.',
  options: ['60분', '30분', '10분'],
  multiple: 1,
  reveal: 'after_vote' as const,
  endsAt: null,
  closePrevious: true,
  ...extra,
});

// ---------------------------------------------------------------- 권한

let shared: Promise<{ worldId: string; player: Player; surveyId: number }> | undefined;
const authzWorld = () =>
  (shared ??= (async () => {
    const worldId = await build();
    await controlClock(db, worldId, 'start');
    const player = await join(worldId, '첫째');
    const { id } = await db.survey.create({
      data: { worldId, title: '설문', body: '', options: ['가', '나'], multiple: 1, reveal: 'after_vote' },
    });
    return { worldId, player, surveyId: id };
  })());
const ROUTES = [
  'affair.status',
  'affair.candidates',
  'affair.submit',
  'affair.request',
  'survey.list',
  'survey.comments',
  'survey.vote',
  'survey.comment',
  'survey.create',
  'survey.update',
  'survey.close',
] as const;
const ADMIN_ROUTES: readonly string[] = ['survey.create', 'survey.update', 'survey.close'];
for (const route of ROUTES)
  for (const category of categories)
    it(
      `${route} ${category}`,
      authzCase(route, category, async () => {
        const { worldId, player: host, surveyId } = await authzWorld();
        const forAdmin = ADMIN_ROUTES.includes(route);
        const player = forAdmin ? { ...(await user('ADMIN')), generalId: 0 } : host;
        const caller = category === 'unauthenticated' ? undefined : category === 'otherUser' ? await user() : player;
        const requestId = randomUUID();
        // 관리자는 월드 제재가 아니라 계정 제재로 막힌다.
        const sanction =
          category === 'sanctioned'
            ? await db.sanction.create({
                data: {
                  userId: player.id,
                  worldId: forAdmin ? null : worldId,
                  createdBy: player.id,
                  reason: '권한 검증',
                },
              })
            : null;
        const before = hashState(await snapshot(worldId));
        const surveys = () =>
          db.survey.findMany({
            where: { worldId },
            orderBy: { id: 'asc' },
            include: { ballots: true, comments: true },
          });
        const saved = await surveys();
        const inputs = () => db.inputEvent.findMany({ where: { worldId }, orderBy: { id: 'asc' } });
        try {
          if (route === 'affair.request')
            await db.inputEvent.create({
              data: {
                worldId,
                userId: player.id,
                generalId: player.generalId,
                kind: 'affair.vacation',
                idempotencyKey: `affair.vacation:${requestId}`,
                payload: {},
                status: 'PENDING',
              },
            });
          const queued = await inputs();
          const { closePrevious: _close, ...edit } = survey(worldId);
          void _close;
          const payload: Record<(typeof ROUTES)[number], object> = {
            'affair.status': {},
            'affair.candidates': {},
            'affair.submit': envelope(worldId, player, { type: 'vacation' }, requestId),
            'affair.request': { requestId },
            'survey.list': {},
            'survey.comments': { surveyId },
            'survey.vote': { surveyId, revision: 1, requestId, expectedGeneralId: player.generalId, choices: [0] },
            'survey.comment': { surveyId, text: '의견입니다' },
            'survey.create': survey(worldId, { closePrevious: false }),
            'survey.update': { ...edit, surveyId, revision: 1 },
            'survey.close': { surveyId },
          };
          const input = { worldId, ...payload[route], ...(category === 'invalidInput' ? { unknown: true } : {}) };
          const result = await rpc(route, input, caller);
          const mutation = !QUERIES.includes(route);
          const expected =
            category === 'unauthenticated'
              ? 401
              : category === 'invalidInput'
                ? 400
                : category === 'otherUser' && forAdmin
                  ? 403
                  : category === 'otherUser' && (mutation || route === 'affair.request')
                    ? 404
                    : category === 'sanctioned' && forAdmin
                      ? 401
                      : category === 'sanctioned' && mutation
                        ? 403
                        : 200;
          expect(result.status, `${route} ${category}: ${JSON.stringify(result.error)}`).toBe(expected);
          if (result.status === 200) {
            const text = JSON.stringify(result.data);
            expect(text).not.toContain((await db.world.findUniqueOrThrow({ where: { id: worldId } })).seed);
            for (const row of userIds) expect(text).not.toContain(row);
          }
          expect(hashState(await snapshot(worldId))).toBe(before);
          if (expected !== 200) expect(await surveys()).toEqual(saved);
          // 상태 해시에는 대기 입력이 들지 않는다. 막힌 요청이 엔진에 넘길 입력을 남기지 않았는지 따로 본다.
          const added = (await inputs()).filter((row) => !queued.some((old) => old.id === row.id));
          expect((await inputs()).slice(0, queued.length)).toEqual(queued);
          const queues = route === 'affair.submit' || route === 'survey.vote';
          if (expected !== 200 || !queues) expect(added).toEqual([]);
          else {
            expect(added.filter((row) => row.kind !== 'general.active')).toMatchObject([
              {
                userId: player.id,
                generalId: player.generalId,
                kind: route === 'survey.vote' ? 'affair.vote' : 'affair.vacation',
                idempotencyKey: expect.stringContaining(requestId),
                status: 'PENDING',
              },
            ]);
            expect(added.every((row) => row.userId === player.id)).toBe(true);
          }
        } finally {
          await db.inputEvent.deleteMany({ where: { worldId, status: 'PENDING' } });
          await db.surveyComment.deleteMany({ where: { surveyId } });
          await db.survey.deleteMany({ where: { worldId, id: { not: surveyId } } });
          await db.survey.update({ where: { id: surveyId }, data: { closedAt: null } });
          if (sanction) await db.sanction.delete({ where: { id: sanction.id } });
        }
      }),
      120_000,
    );

// ---------------------------------------------------------------- 신상

it('AC-INT-32-6 무작위 유니크, 장비 버리기, 주인 확인, 휴가, 설문이 저장되고 재생된다', async () => {
  const worldId = await build();
  await controlClock(db, worldId, 'start');
  const [first, second] = [await join(worldId, '첫째'), await join(worldId, '둘째')];
  await setBalance(first, 3500);
  await db.user.update({ where: { id: second.id }, data: { nickname: `별명${second.id.slice(0, 6)}` } });

  // 저장이 실패하면 포인트와 주문이 모두 되돌아간다.
  const order = envelope(worldId, first, { type: 'buyUnique' });
  expect((await rpc('affair.submit', order, first)).data).toMatchObject({ status: 'pending' });
  await expect(advance(worldId, await clock(worldId), true)).rejects.toThrow('affair-save-failure');
  expect(await balance(first)).toBe(3500);
  await advance(worldId, await clock(worldId));
  expect((await rpc('affair.submit', order, first)).data).toMatchObject({ status: 'applied' });
  expect(await balance(first)).toBe(500);
  expect(await board(worldId, first)).toMatchObject({
    points: 500,
    uniqueOrdered: true,
    allowed: { buyUnique: { ok: false } },
  });
  expect(await act(worldId, second, { type: 'buyUnique' })).toMatchObject({ status: 'rejected', code: 'NO_POINTS' });
  expect(await act(worldId, first, { type: 'checkOwner', generalId: second.generalId })).toMatchObject({
    status: 'rejected',
    code: 'NO_POINTS',
  });

  // 다섯째 달부터는 명령을 실행하면 반드시 받는다.
  await advance(worldId, 5 * M);
  await recordTestTurns(db, worldId, first.generalId, 'travel');
  await advance(worldId, 6 * M + 9999);
  const state = (await snapshot(worldId)).state;
  expect(state.events!.uniqueOrders).toEqual([]);
  const held = heldUniques(state, first.generalId);
  expect(Object.keys(held)).toHaveLength(1);
  const mine = (await board(worldId, first)).items;
  expect(mine).toMatchObject([{ slot: Object.keys(held)[0], unique: true }]);
  const slot = mine[0]!.slot;
  // 화면에서 본 물건이 아니면 버리지 않는다.
  expect(await act(worldId, first, { type: 'dropItem', slot, itemKey: 'item-other' })).toMatchObject({
    status: 'rejected',
    code: 'CONFLICT',
  });
  expect((await board(worldId, first)).items).toEqual(mine);
  const { key: itemKey } = mine[0]!;
  expect(await act(worldId, first, { type: 'dropItem', slot, itemKey })).toMatchObject({ status: 'applied' });
  expect((await board(worldId, first)).items).toEqual([]);
  expect(
    await db.publicNationEvent.count({ where: { worldId, kind: 'event', text: { startsWith: '【망실】' } } }),
  ).toBe(1);

  await setBalance(first, 1500);
  const owner = await act(worldId, first, { type: 'checkOwner', generalId: second.generalId });
  const nickname = `별명${second.id.slice(0, 6)}`;
  expect(owner).toMatchObject({ status: 'applied', text: `그 장수의 주인은 ${nickname}입니다.` });
  expect(await balance(first)).toBe(500);
  // 장수의 기록은 장수를 넘겨받은 사람도 읽는다. 확인한 이름은 값을 낸 계정의 유산 내역에만 남긴다.
  const records = await db.generalLog.findMany({ where: { worldId, generalId: first.generalId } });
  expect(records.some((row) => row.text.includes('주인을 확인했습니다'))).toBe(true);
  expect(records.filter((row) => row.text.includes(nickname))).toEqual([]);
  const paid = await db.heritageEntry.findMany({ where: { worldId, kind: 'OWNER_CHECK' } });
  expect(paid).toMatchObject([{ userId: first.id, delta: -1000 }]);
  expect(JSON.stringify(paid[0]!.detail)).toContain(nickname);
  // 메인 화면의 삭제 예정일도 엔진이 휴가를 치는 만큼(세 배) 미뤄진다.
  const removalMonth = async () => {
    const response = await fetch(`${base}/trpc/home.get?input=${encodeURIComponent(JSON.stringify({ worldId }))}`, {
      headers: { cookie: second.cookie },
    });
    const { result } = (await response.json()) as {
      result: { data: { general: { autoplay: { removalOn: { year: number; month: number } } } } };
    };
    const { year, month } = result.data.general.autoplay.removalOn;
    return year * 12 + month;
  };
  const usual = await removalMonth();
  const hidden = await act(worldId, second, { type: 'vacation' });
  expect(hidden).toMatchObject({ status: 'applied' });
  expect((await board(worldId, second)).vacationing).toBe(true);
  const { turnTermMinutes } = await db.world.findUniqueOrThrow({ where: { id: worldId } });
  const wait = inactiveRemovalTick(0, turnTermMinutes) / M;
  expect((await removalMonth()) - usual).toBeGreaterThanOrEqual(wait * 2);
  expect((await board(worldId, first)).vacationing).toBe(false);
  expect(await act(worldId, first, { type: 'uprise' })).toMatchObject({ status: 'rejected' });

  // 설문: 만들기, 고치기, 투표 보상, 두 번 투표 거절, 공개 시점
  const admin = await user('ADMIN');
  const old = (await rpc('survey.create', survey(worldId), admin)).data!.id;
  const surveyId = (await rpc('survey.create', survey(worldId, { reveal: 'after_end' }), admin)).data!.id;
  const { closePrevious: _close, ...edit } = survey(worldId, { multiple: 2, reveal: 'after_end' });
  void _close;
  expect((await rpc('survey.update', { ...edit, surveyId, revision: 1 }, admin)).status).toBe(200);
  // 다른 관리자가 먼저 고친 설문은 다시 읽고 고친다.
  expect(await rpc('survey.update', { ...edit, title: '늦은 수정', surveyId, revision: 1 }, admin)).toMatchObject({
    status: 409,
    error: { message: '그사이 설문 내용이 바뀌었습니다. 다시 읽고 고쳐 주세요.' },
  });
  expect((await db.survey.findUniqueOrThrow({ where: { id: surveyId } })).title).toBe(edit.title);
  expect((await rpc('survey.update', { ...edit, surveyId: old, revision: 1 }, admin)).status).toBe(409);
  // 표가 없어도 마감이 지난 설문은 고쳐서 다시 열지 못한다.
  const past = new Date(now - 3_600_000);
  const { id: ended } = await db.survey.create({
    data: {
      worldId,
      title: '지난 설문',
      body: '',
      options: ['가', '나'],
      multiple: 1,
      reveal: 'after_vote',
      endsAt: past,
    },
  });
  expect((await rpc('survey.update', { ...edit, surveyId: ended, revision: 1 }, admin)).status).toBe(409);
  expect((await db.survey.findUniqueOrThrow({ where: { id: ended } })).endsAt).toEqual(past);
  await db.survey.delete({ where: { id: ended } });
  const gold = (await snapshot(worldId)).state.generals[first.generalId]!.gold;
  const vote = { worldId, surveyId, revision: 2, requestId: randomUUID(), expectedGeneralId: first.generalId };
  // 고치기 전 내용을 보고 누른 표는 받지 않는다.
  expect((await rpc('survey.vote', { ...vote, revision: 1, choices: [0] }, first)).status).toBe(409);
  expect((await rpc('survey.vote', { ...vote, choices: [0, 1, 2] }, first)).status).toBe(400);
  expect((await rpc('survey.vote', { ...vote, choices: [2, 0] }, first)).data).toMatchObject({ status: 'pending' });
  await advance(worldId, await clock(worldId));
  const listed = (await rpc('survey.list', { worldId }, first)).data!;
  const reward = listed.gold!;
  expect((await rpc('affair.request', { worldId, requestId: vote.requestId }, first)).data).toMatchObject({
    status: 'applied',
    text: expect.stringContaining(String(reward)),
  });
  expect((await snapshot(worldId)).state.generals[first.generalId]!.gold).toBe(gold + reward);
  expect(listed.rows.map((row) => [row.id, row.open, row.mine, row.counts])).toEqual([
    [surveyId, true, [0, 2], null],
    [old, false, null, [0, 0, 0]],
  ]);
  const again = { ...vote, requestId: randomUUID(), choices: [1] };
  expect((await rpc('survey.vote', again, first)).status).toBe(200);
  await advance(worldId, await clock(worldId));
  expect((await rpc('affair.request', { worldId, requestId: again.requestId }, first)).data).toMatchObject({
    status: 'rejected',
    reason: '이미 투표했습니다.',
  });
  expect((await rpc('survey.update', { ...edit, surveyId, revision: 2 }, admin)).status).toBe(409);
  expect((await rpc('survey.comment', { worldId, surveyId, text: ' 좋습니다 ' }, first)).status).toBe(200);
  expect((await rpc('survey.comments', { worldId, surveyId }, second)).data!.rows).toMatchObject([
    { name: '첫째', nation: null, text: '좋습니다' },
  ]);
  expect((await rpc('survey.close', { worldId, surveyId }, admin)).status).toBe(200);
  expect((await rpc('survey.list', { worldId }, second)).data!.rows[0]).toMatchObject({
    open: false,
    voters: 1,
    counts: [1, 0, 1],
  });

  // 접수한 뒤 적용하기 전에 내용이 바뀌면 엔진이 거절한다.
  const late = (await rpc('survey.create', survey(worldId), admin)).data!.id;
  const stale = {
    worldId,
    surveyId: late,
    revision: 1,
    requestId: randomUUID(),
    expectedGeneralId: first.generalId,
    choices: [0],
  };
  expect((await rpc('survey.vote', stale, first)).data).toMatchObject({ status: 'pending' });
  const change = { ...edit, reveal: 'after_vote' as const, surveyId: late, revision: 1 };
  expect((await rpc('survey.update', change, admin)).status).toBe(200);
  await advance(worldId, await clock(worldId));
  expect((await rpc('affair.request', { worldId, requestId: stale.requestId }, first)).data).toMatchObject({
    status: 'rejected',
    reason: expect.stringContaining('설문 내용이 바뀌었습니다'),
  });
  expect(await db.surveyBallot.count({ where: { surveyId: late } })).toBe(0);

  // 장수를 넘겨받은 사람은 앞 주인이 고른 답도, 투표한 뒤 보이는 결과도 보지 못한다.
  await db.surveyBallot.create({
    data: { surveyId: late, generalId: second.generalId, userId: first.id, choices: [1], rewarded: false },
  });
  expect((await rpc('survey.list', { worldId }, second)).data!.rows[0]).toMatchObject({
    id: late,
    revision: 2,
    mine: [],
    voters: 1,
    counts: null,
  });
  await checkReplay(worldId);
}, 300_000);

it('AC-INT-32-6 후보로 장수를 만들고 다시 고르며, 첫 달에는 바로 거병하고 두 턴이 지나면 장수를 지운다', async () => {
  const worldId = await build();
  await controlClock(db, worldId, 'start');
  const chooser = await user();
  const offer = (await rpc('affair.candidates', { worldId }, chooser)).data!;
  if (!offer.enabled) throw Error('후보가 없습니다.');
  expect(offer.rows).toHaveLength(CANDIDATE_RULES.count);
  const pick = offer.rows[4]!;
  const choice = { window: offer.window, index: 4 };
  const payload = { ...pick.stats, sex: pick.sex, candidate: choice };
  const player = await join(worldId, pick.name, payload, chooser);
  const made = (await snapshot(worldId)).state.generals[player.generalId]!;
  expect(made).toMatchObject({ name: pick.name, combatSpecial: pick.specialty });
  expect(Object.values(made.proficiency!)).toEqual(expect.arrayContaining(pick.proficiency.map((row) => row.value)));
  const early = await board(worldId, chooser);
  expect(early).toMatchObject({ early: true, repick: { allowed: { ok: false, code: 'TOO_EARLY' } } });

  // 만든 지 두 턴이 지나지 않으면 지우지 못한다.
  const leaver = await join(worldId, '떠날이');
  const waiting = { ok: false, reason: '만든 뒤 2턴이 지나야 지울 수 있습니다.' };
  expect((await board(worldId, leaver)).allowed.leave).toMatchObject(waiting);
  expect(await act(worldId, leaver, { type: 'leave' })).toMatchObject({ status: 'rejected', reason: waiting.reason });

  // 내 계정의 초상만 쓸 수 있다.
  const { id: portraitId } = await db.accountPortrait.create({
    data: { userId: player.id, png: new Uint8Array([1]) },
  });
  const stranger = await join(worldId, '남이');
  expect(await act(worldId, stranger, { type: 'portrait', portraitId })).toMatchObject({ status: 'rejected' });
  expect(await act(worldId, player, { type: 'portrait', portraitId })).toMatchObject({ status: 'applied' });
  expect((await board(worldId, chooser)).portrait).toEqual({ current: portraitId, own: portraitId });

  const rebel = await join(worldId, '거병이');
  expect(await act(worldId, rebel, { type: 'uprise' })).toMatchObject({ status: 'applied' });
  expect((await snapshot(worldId)).state.generals[rebel.generalId]).toMatchObject({ officerLevel: 12 });
  expect(await act(worldId, rebel, { type: 'leave' })).toMatchObject({ status: 'rejected' });

  // 월드의 시계로 두 턴이 지나면 첫 달이 지났어도 지운다. 화면이 묻는 답과 엔진의 판정이 같다.
  const { tick: madeAt } = await db.inputEvent.findFirstOrThrow({
    where: { worldId, generalId: leaver.generalId, kind: 'general.create' },
  });
  await advance(worldId, madeAt! + 2 * M);
  expect(await board(worldId, leaver)).toMatchObject({ early: false, allowed: { leave: { ok: true } } });
  expect(await act(worldId, leaver, { type: 'leave' })).toMatchObject({ status: 'applied' });
  expect(await db.general.findFirst({ where: { worldId, userId: leaver.id } })).toBeNull();

  await advance(worldId, 12 * M + 5);
  const closed = { ok: false, reason: '월드를 시작한 뒤 12달 안에만 장수를 지울 수 있습니다.' };
  expect((await board(worldId, stranger)).allowed.leave).toMatchObject(closed);
  expect(await act(worldId, stranger, { type: 'leave' })).toMatchObject({ status: 'rejected', reason: closed.reason });
  const next = (await rpc('affair.candidates', { worldId }, chooser)).data!;
  if (!next.enabled) throw Error('후보가 없습니다.');
  const other = next.rows.find((row) => !row.taken)!;
  const action = { type: 'repick' as const, window: next.window, index: other.index, personality: '대의' };
  expect(await act(worldId, player, action)).toMatchObject({ status: 'applied' });
  expect((await snapshot(worldId)).state.generals[player.generalId]).toMatchObject({
    name: other.name,
    ...other.stats,
    personality: '대의',
  });
  expect((await board(worldId, chooser)).repick!.allowed).toMatchObject({ code: 'TOO_EARLY' });
  await checkReplay(worldId);
}, 300_000);

// ---------------------------------------------------------------- 사건

it('AC-INT-32-6 빈 땅 시나리오의 사건과 부대장이 저장되고 재생된다', async () => {
  const worldId = await build((initial) => {
    for (const nation of initial.nations) nation.level = 3;
  }, true);
  await controlClock(db, worldId, 'start');
  await join(worldId, '첫째');
  await advance(worldId, 13 * M + 1);
  const { events, generals } = (await snapshot(worldId)).state;
  expect(events).toMatchObject({ crowd: true, nations: true });
  expect(events!.leaders.ids.length).toBeGreaterThan(0);
  for (const id of events!.leaders.ids) expect(generals[id]!.userId).toBeNull();
  const news = await db.publicNationEvent.findMany({ where: { worldId, kind: 'event' }, select: { text: true } });
  expect(news.length).toBeGreaterThan(0);
  await checkReplay(worldId);
}, 300_000);

it('AC-INT-32-6 통일한 뒤 이민족을 부르면 월드가 이어지고 확정된 결과는 그대로다', async () => {
  const worldId = await build((initial) => {
    // 나라 둘 가운데 하나만 남긴다. 첫 달에 통일로 끝난다.
    initial.cities.forEach((city) => {
      city.nationId = 1;
    });
    // 이민족의 도시는 규모 4다.
    const last = initial.cities.at(-1)!;
    last.level = 4;
    const map = initial.operationalMap as { sites: { anchorKey?: number; level?: number }[] };
    map.sites.find((site) => site.anchorKey === last.cityKey)!.level = 4;
    initial.nations = initial.nations.slice(0, 1);
    initial.generals = initial.generals.filter((row) => row.nationId !== 2);
    initial.diplomacies = [];
  });
  const player = await user();
  // 군주를 사람이 맡은 월드로 만든다.
  await db.world.update({ where: { id: worldId }, data: { runtimeOptions: { entry: { npcPlay: 'on' } } } });
  await controlClock(db, worldId, 'start');
  const other = await join(worldId, '구경꾼');
  const slot = await db.general.findFirstOrThrow({ where: { worldId, officerLevel: 12 } });
  const possess = randomUUID();
  await db.inputEvent.create({
    data: {
      worldId,
      userId: player.id,
      kind: POSSESSION_KIND,
      idempotencyKey: possess,
      payload: { generalId: slot.id, userId: player.id },
      status: 'PENDING',
    },
  });
  await advance(worldId, await clock(worldId));
  const possessed = await db.inputEvent.findFirstOrThrow({ where: { worldId, idempotencyKey: possess } });
  expect(possessed.status, JSON.stringify(possessed.result)).toBe('APPLIED');
  const ruler = { ...player, generalId: slot.id };
  for (let month = 1; month < 6 && (await db.world.findUniqueOrThrow({ where: { id: worldId } })).status !== 'ENDED';)
    await advance(worldId, month++ * M + 1);
  const result = await db.worldResult.findUniqueOrThrow({ where: { worldId } });
  expect(result.reason).toBe('UNIFIED');
  expect((await board(worldId, ruler)).invasion).toMatchObject({ allowed: { ok: true }, current: null });
  expect((await board(worldId, other)).invasion.allowed.ok).toBe(false);

  // 끝난 월드의 설문은 보상 없이 바로 적는다.
  const { id: surveyId } = await db.survey.create({
    data: { worldId, title: '마무리', body: '', options: ['가', '나'], multiple: 1, reveal: 'after_vote' },
  });
  const vote = {
    worldId,
    surveyId,
    revision: 1,
    requestId: randomUUID(),
    expectedGeneralId: ruler.generalId,
    choices: [1],
  };
  expect((await rpc('survey.vote', { ...vote, revision: 2 }, ruler)).status).toBe(409);
  expect((await rpc('survey.vote', vote, ruler)).data).toMatchObject({ status: 'applied', text: null });
  // 응답을 잃고 다시 보내거나 물어도 저장한 결과를 알려 준다. 새 표는 받지 않는다.
  expect((await rpc('survey.vote', vote, ruler)).data).toMatchObject({ status: 'applied', text: null });
  expect((await rpc('affair.request', { worldId, requestId: vote.requestId }, ruler)).data).toMatchObject({
    status: 'applied',
  });
  expect((await rpc('survey.vote', { ...vote, choices: [0] }, ruler)).status).toBe(409);
  expect((await rpc('survey.vote', { ...vote, requestId: randomUUID() }, ruler)).status).toBe(409);
  expect(await db.surveyBallot.count({ where: { surveyId } })).toBe(1);

  expect(await act(worldId, other, { type: 'invade', level: 'easy' })).toMatchObject({ status: 'rejected' });
  expect(await act(worldId, ruler, { type: 'invade', level: 'easy' })).toMatchObject({ status: 'applied' });
  const opened = await db.world.findUniqueOrThrow({ where: { id: worldId } });
  expect(opened).toMatchObject({ status: 'RUNNING', endedAt: null });
  expect((await board(worldId, ruler)).invasion.current).toMatchObject({ level: 'easy', won: null });
  const again = await rpc('affair.submit', envelope(worldId, ruler, { type: 'invade', level: 'easy' }), ruler);
  expect(again.status).toBe(412);
  // 싸우는 동안 산 유니크는 월드가 닫힐 때까지 받지 못하면 돌려준다.
  await setBalance(other, 3500);
  expect(await act(worldId, other, { type: 'buyUnique' })).toMatchObject({ status: 'applied' });
  expect(await balance(other)).toBe(500);
  await advance(worldId, opened.monthlyTick + 3 * M);
  // 싸움이 끝나면 월드가 다시 닫힌다.
  const status = async () => (await db.world.findUniqueOrThrow({ where: { id: worldId } })).status;
  for (let month = 4; month < 80 && (await status()) !== 'ENDED'; month++)
    await advance(worldId, opened.monthlyTick + month * M);
  expect(await status()).toBe('ENDED');
  expect((await board(worldId, other)).invasion.current!.won).not.toBeNull();
  expect(await db.worldResult.findUniqueOrThrow({ where: { worldId } })).toEqual(result);
  expect(await balance(other)).toBe(3500);
  const closed = (await snapshot(worldId)).state;
  expect(closed.events!.uniqueOrders).toEqual([]);
  expect(closed.contest).toMatchObject({ tournament: { open: null }, auction: { open: [], unique: [] } });
  const archive = await exportReplay(db, worldId);
  expect(replayToEnd(archive)).toEqual(archive.end);
  expect(replayEpilogue(archive).months).toBeGreaterThanOrEqual(2);
}, 300_000);
