import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { enqueueNationFalls, enqueueReachedDates, troopLossNotifications } from '../apps/engine/src/notifications';
import { loadWorld } from '../apps/engine/src/worldLoader';
import { dispatchWebPushBatch, pruneWebPush, type WebPushService } from '../apps/server/src/notifications/webPush';
import { importWebPushKeys } from '../apps/server/src/notifications/webPushCrypto';
import { enqueueNotifications } from '../packages/db/src/index';
import { notificationEvents } from '../packages/shared/src/notifications';
import { accountHttp, expectStatus, type TestUser } from './fixtures/accountHttp';
import { fakeBrowser, openVapid, pushReceiver, vapidPair, type FakeBrowser } from './fixtures/pushReceiver';

// AC-INT-32-6: 브라우저 알림의 등록, 사건 넣기, 암호화 전송, 재시도를 가짜 수신 서버까지 잇는다.
const http = accountHttp();
const off = accountHttp();
const { db, query, mutate } = http;
const receiver = await pushReceiver();
const pair = vapidPair();
const service: WebPushService = {
  keys: await importWebPushKeys('mailto:ops@example.invalid', pair.publicKey, pair.privateKey),
  transport: receiver.transport,
  resolve: async (hostname) => [{ address: hostname === 'inside.example' ? '10.0.0.1' : '8.8.8.8', family: 4 }],
};
beforeAll(async () => {
  await http.start({ webPush: service });
  await off.start();
});
beforeEach(async () => {
  await db.webPushDelivery.deleteMany();
  receiver.received.length = 0;
  receiver.state.status = 201;
});
afterAll(async () => {
  await receiver.stop();
  await off.stop();
  await http.stop();
});

const key = (browser: FakeBrowser) => ({
  endpoint: browser.endpoint,
  p256dh: browser.p256dh,
  auth: browser.auth,
  expiresAt: null,
});
async function subscribe(user: TestUser) {
  const browser = fakeBrowser(randomUUID());
  expectStatus(await mutate('notification.push.subscribe', key(browser), user), 200, '구독');
  return browser;
}
const dispatch = () => dispatchWebPushBatch(db, service, { publicOrigin: 'https://game.example' });
const due = () => db.webPushDelivery.updateMany({ data: { nextAttemptAt: new Date(0) } });
const world = (id: string) => db.world.findUniqueOrThrow({ where: { id } });
const event = (worldId: string, userId: string, dedupeKey: string = randomUUID()) => ({
  worldId,
  userId,
  event: 'attacked' as const,
  dedupeKey,
  payload: { worldId, worldName: '천하', year: 191, month: 3, text: '낙양에서 공격을 받았습니다.' },
});

it('AC-INT-32-6 받기로 한 브라우저마다 암호화한 알림이 한 번씩 간다', async () => {
  const user = await http.user();
  const worldId = await http.world({ 1: user });
  const [first, second] = [await subscribe(user), await subscribe(user)];
  const entry = event(worldId, user.id);
  await db.$transaction((tx) => enqueueNotifications(tx, [entry]));
  await db.$transaction((tx) => enqueueNotifications(tx, [entry]));
  expect(await dispatch()).toEqual({ claimed: 2, more: false });
  expect(receiver.received).toHaveLength(2);
  for (const browser of [first, second]) {
    const got = receiver.received.find((row) => browser.endpoint.endsWith(row.path))!;
    expect(JSON.parse(browser.open(got.body))).toEqual({
      title: '천하 공격받음',
      body: '191년 3월, 낙양에서 공격을 받았습니다.',
      url: `https://game.example/w/${worldId}`,
      tag: `${worldId}:attacked`,
    });
    expect(got.ttl).toBe('3600');
    expect(openVapid(got.authorization)).toMatchObject({
      key: pair.publicKey,
      claims: { aud: 'https://push.example' },
    });
  }
  expect(await dispatch()).toEqual({ claimed: 0, more: false });

  // 선전포고는 나라마다 따로 남아 서로 덮지 않는다.
  const wars = [1, 2].map(() => ({
    ...event(worldId, user.id),
    event: 'war.declared' as const,
  }));
  await db.$transaction((tx) => enqueueNotifications(tx, wars));
  await dispatch();
  const tags = receiver.received
    .filter((row) => first.endpoint.endsWith(row.path))
    .map((row) => (JSON.parse(first.open(row.body)) as { tag: string }).tag);
  expect(tags).toHaveLength(3);
  expect(new Set(tags).size).toBe(3);

  // 종류를 끄면 넣지 않는다.
  await mutate('notification.push.setEvents', { events: ['turn.failed'] }, user);
  expect(await db.$transaction((tx) => enqueueNotifications(tx, [event(worldId, user.id)]))).toBe(0);
}, 60_000);

it('AC-INT-32-6 로그아웃하거나 로그인이 끊긴 브라우저에는 보내지 않고, 넣은 뒤에 끈 종류도 보내지 않는다', async () => {
  const user = await http.user();
  const worldId = await http.world({ 1: user });
  const push = () => db.$transaction((tx) => enqueueNotifications(tx, [event(worldId, user.id)]));
  const row = () => db.webPushDelivery.findFirstOrThrow({ where: { subscription: { userId: user.id } } });
  await subscribe(user);

  // 넣은 뒤에 종류를 끈다.
  await push();
  expectStatus(await mutate('notification.push.setEvents', { events: ['turn.failed'] }, user), 200, '끄기');
  await dispatch();
  expect(await row()).toMatchObject({ status: 'GAVE_UP', resultCode: 'EVENT_OFF' });
  expectStatus(await mutate('notification.push.setEvents', { events: [...notificationEvents] }, user), 200, '켜기');

  // 로그인 기한이 지났다.
  await db.webPushDelivery.deleteMany();
  await push();
  const session = await db.session.findFirstOrThrow({ where: { userId: user.id } });
  await db.session.update({ where: { id: session.id }, data: { expiresAt: new Date(0) } });
  await dispatch();
  expect(await row()).toMatchObject({ status: 'GAVE_UP', resultCode: 'SESSION' });
  await db.session.update({ where: { id: session.id }, data: { expiresAt: session.expiresAt } });

  // 로그아웃하면 구독과 기다리던 알림이 함께 사라진다.
  await subscribe(user);
  await push();
  await db.session.delete({ where: { id: session.id } });
  expect(await db.webPushSubscription.count({ where: { userId: user.id } })).toBe(0);
  expect(await push()).toBe(0);
  await dispatch();
  expect(receiver.received).toEqual([]);
}, 60_000);

it('AC-INT-32-6 앞 알림이 오래 걸려도 다른 서버가 뒤의 알림을 이어받아 두 번 보내지 않는다', async () => {
  const user = await http.user();
  const worldId = await http.world({ 1: user });
  await subscribe(user);
  await db.$transaction((tx) =>
    enqueueNotifications(tx, [event(worldId, user.id), event(worldId, user.id), event(worldId, user.id)]),
  );
  let calls = 0;
  const slow: WebPushService = {
    ...service,
    transport: async (request) => {
      calls += 1;
      if (calls === 1) {
        // 보내는 동안 맡아 둔 것은 지금 보내는 하나뿐이다. 나머지는 다른 서버가 처음부터 맡는다.
        expect(await db.webPushDelivery.count({ where: { status: 'SENDING' } })).toBe(1);
        expect(await dispatch()).toEqual({ claimed: 2, more: false });
      }
      return receiver.transport(request);
    },
  };
  expect(await dispatchWebPushBatch(db, slow, { publicOrigin: 'https://game.example' })).toEqual({
    claimed: 1,
    more: false,
  });
  expect(receiver.received).toHaveLength(3);
  expect(await db.webPushDelivery.count({ where: { status: 'SENT', attempts: 1 } })).toBe(3);
}, 60_000);

it('AC-INT-32-6 잠깐의 실패는 다시 보내고, 사라진 구독은 지운다', async () => {
  const user = await http.user();
  const worldId = await http.world({ 1: user });
  await subscribe(user);
  await db.$transaction((tx) => enqueueNotifications(tx, [event(worldId, user.id)]));
  receiver.state.status = 503;
  await dispatch();
  const row = () => db.webPushDelivery.findFirstOrThrow({ where: { subscription: { userId: user.id } } });
  expect(await row()).toMatchObject({ status: 'RETRY', attempts: 1, resultCode: 'HTTP_503' });
  expect(await dispatch()).toMatchObject({ claimed: 0 });
  await db.webPushDelivery.updateMany({ data: { attempts: 7 } });
  await due();
  await dispatch();
  expect(await row()).toMatchObject({ status: 'GAVE_UP', attempts: 8 });

  receiver.state.status = 410;
  await db.$transaction((tx) => enqueueNotifications(tx, [event(worldId, user.id)]));
  await dispatch();
  expect((await query('notification.push.get', undefined, user)).data).toMatchObject({ browsers: [] });
  await db.webPushSubscription.updateMany({ where: { userId: user.id }, data: { disabledAt: new Date(0) } });
  await pruneWebPush(db);
  expect(await db.webPushSubscription.count({ where: { userId: user.id } })).toBe(0);

  // 제재된 계정에는 보내지 않는다.
  receiver.received.length = 0;
  await subscribe(user);
  await db.$transaction((tx) => enqueueNotifications(tx, [event(worldId, user.id)]));
  await http.ban(user);
  await dispatch();
  expect(receiver.received).toEqual([]);
}, 60_000);

it('AC-INT-32-6 병력 전멸, 나라 멸망, 정한 연월, 개인 서신이 알림이 된다', async () => {
  const [user, friend] = [await http.user(), await http.user()];
  const worldId = await http.world({ 1: user, 2: friend });
  await subscribe(user);
  const events = async () =>
    (
      await db.webPushDelivery.findMany({ where: { subscription: { userId: user.id } }, orderBy: { event: 'asc' } })
    ).map((row) => `${row.event}: ${(row.payload as { text: string }).text}`);
  await db.$transaction(async (tx) => {
    const record = await world(worldId);
    const before = await loadWorld(tx, worldId);
    before.generals[1]!.crew = 500;
    const next = structuredClone(before);
    next.generals[1]!.crew = 0;
    await enqueueNotifications(tx, troopLossNotifications(record, before, next, [2, 1], 100));
    // 싸우지 않고 병력이 없어진 것은 알리지 않는다.
    expect(troopLossNotifications(record, before, next, [], 100)).toEqual([]);
    const nationId = before.generals[1]!.nationId!;
    delete next.nations[nationId];
    await enqueueNationFalls(tx, worldId, before, next, 100);
  });

  const { startYear } = await world(worldId);
  const date = { worldId, date: { year: startYear, month: 3 } };
  expectStatus(await mutate('notification.push.setDate', date, user), 200, '연월');
  await db.$transaction(async (tx) => enqueueReachedDates(tx, await world(worldId), 10_000));
  expect(await db.notificationDate.count({ where: { userId: user.id } })).toBe(1);
  await db.$transaction(async (tx) => enqueueReachedDates(tx, await world(worldId), 20_000));
  expect(await db.notificationDate.count({ where: { userId: user.id } })).toBe(0);

  const letter = { worldId, scope: 'PRIVATE', toGeneralId: 1, body: '비밀 본문' };
  expectStatus(await mutate('message.send', letter, friend), 200, '서신');
  expect(await events()).toEqual([
    `date.reached: ${startYear}년 3월이 되었습니다.`,
    'message.private: 새 개인 서신이 왔습니다.',
    expect.stringMatching(/^nation\.destroyed: .+ 나라가 멸망했습니다\.$/),
    'troops.lost: 싸움에서 병력을 모두 잃었습니다.',
  ]);
}, 60_000);

it('AC-INT-32-6 열쇠가 없는 서버는 준비 중이라고 알리고, 꾸민 주소는 받지 않는다', async () => {
  const user = await http.user();
  const browser = fakeBrowser(randomUUID());
  expect((await off.query('notification.push.get', undefined, user)).data).toMatchObject({ publicKey: null });
  const denied = await off.mutate('notification.push.subscribe', key(browser), user);
  expect(denied).toMatchObject({ status: 412, error: { message: '브라우저 알림은 준비 중입니다.' } });
  for (const endpoint of ['https://inside.example/a', 'https://127.0.0.1/a', 'http://push.example/a'])
    expectStatus(await mutate('notification.push.subscribe', { ...key(browser), endpoint }, user), 400, endpoint);
  expectStatus(await mutate('notification.push.subscribe', { ...key(browser), auth: 'AA' }, user), 400, '짧은 열쇠');
  expect(await db.webPushSubscription.count({ where: { userId: user.id } })).toBe(0);

  // 같은 브라우저로 다른 계정이 등록하면 앞 계정의 구독은 사라진다.
  const next = await http.user();
  await mutate('notification.push.subscribe', key(browser), user);
  const reply = await mutate('notification.push.subscribe', key(browser), next);
  expect(reply.data).toMatchObject({ publicKey: pair.publicKey, events: [...notificationEvents] });
  expect(JSON.stringify(reply.data)).not.toContain(browser.endpoint);
  expect(await db.webPushSubscription.count({ where: { userId: user.id } })).toBe(0);
}, 60_000);

it('AC-INT-32-6 길이만 맞고 쓸 수 없는 열쇠로는 정상 구독을 바꾸지 못한다', async () => {
  const user = await http.user();
  const browser = await subscribe(user);
  const saved = () => db.webPushSubscription.findMany({ where: { userId: user.id } });
  const before = await saved();
  // 곡선 위에 없는 점이다. 앞 글자와 길이는 진짜 열쇠와 같다.
  const p256dh = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url');
  expect(p256dh).toHaveLength(browser.p256dh.length);
  expectStatus(await mutate('notification.push.subscribe', { ...key(browser), p256dh }, user), 400, '쓸 수 없는 열쇠');
  expect(await saved()).toEqual(before);
}, 60_000);

it('AC-INT-32-6 연월 알림 등록과 엔진의 알림 저장이 겹쳐도 엇갈려 멈추지 않는다', async () => {
  const user = await http.user();
  const worldId = await http.world({ 1: user });
  await subscribe(user);
  const { startYear } = await world(worldId);
  let sent: ReturnType<typeof mutate> | undefined;
  // 엔진은 월드를 잠근 채 계정을 읽는다. 등록이 계정을 먼저 잡고 월드를 기다리면 여기서 교착이 난다.
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${worldId} FOR UPDATE`;
      sent = mutate('notification.push.setDate', { worldId, date: { year: startYear, month: 3 } }, user);
      for (let tries = 0; ; tries++) {
        const [row] = await db.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (row!.waiting > 0) break;
        if (tries > 100) throw Error('등록이 월드 잠금에 닿지 않았습니다.');
        await delay(50);
      }
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR SHARE`;
      expect(await enqueueNotifications(tx, [event(worldId, user.id)])).toBe(1);
    },
    { timeout: 30_000 },
  );
  expectStatus(await sent!, 200, '연월');
  expect(await db.notificationDate.count({ where: { userId: user.id } })).toBe(1);
}, 60_000);

const ROUTES = ['get', 'subscribe', 'unsubscribe', 'setEvents', 'setDate'] as const;
for (const name of ROUTES)
  http.authz(`notification.push.${name}`, async (category) => {
    const [owner, other] = [await http.user(), await http.user()];
    const worldId = await http.world({ 1: owner });
    await subscribe(owner);
    const { id } = await db.webPushSubscription.findFirstOrThrow({ where: { userId: owner.id } });
    const inputs: Record<(typeof ROUTES)[number], object | undefined> = {
      get: undefined,
      subscribe: key(fakeBrowser(randomUUID())),
      unsubscribe: { id },
      setEvents: { events: [] },
      setDate: { worldId, date: { year: 300, month: 1 } },
    };
    const state = async () => ({
      browsers: await db.webPushSubscription.findMany({ where: { userId: owner.id } }),
      preference: await db.webPushPreference.findUnique({ where: { userId: owner.id } }),
      dates: await db.notificationDate.findMany({ where: { userId: owner.id } }),
    });
    const before = await state();
    // 대상이 없는 절차에서 다른 사람 갈래는 남의 계정 번호를 끼워 넣는 요청이다.
    const injects = category === 'otherUser' && ['get', 'subscribe', 'setEvents'].includes(name);
    const input = category === 'invalidInput' || injects ? { ...inputs[name], userId: other.id } : inputs[name];
    const caller = await http.caller(category, owner);
    const reply = await (name === 'get' ? query : mutate)(`notification.push.${name}`, input, caller);
    const foreign = injects ? 400 : name === 'setDate' ? 404 : 200;
    const expected = { success: 200, unauthenticated: 401, sanctioned: 401, otherUser: foreign, invalidInput: 400 };
    expectStatus(reply, expected[category], `${name} ${category}`);
    // 남의 브라우저 번호로 지우기를 불러도 그 구독은 남는다.
    if (category !== 'success') expect(await state()).toEqual(before);
    else if (name !== 'get') expect(await state()).not.toEqual(before);
  });
