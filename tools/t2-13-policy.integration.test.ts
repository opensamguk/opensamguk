import { BALANCE } from '../packages/rules/src/balance';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb } from '../packages/db/src/index';
import { DEFENSE_STANCE_KIND } from '../packages/rules/src/battle/defenders';
import { NATION_RESTRICTIONS_KIND } from '../packages/rules/src/personnel/nationRestrictions';
import { NPC_NATION_POLICY_KIND } from '../packages/rules/src/npc/policy';
import { NATION_DELEGATION_KIND } from '../packages/rules/src/npc/delegation';
import { NATION_FINANCE_KIND } from '../packages/rules/src/personnel/financeRates';
import type { PolicyKey, PolicySlot } from '../packages/rules/src/policy';
import { inactiveRemovalTick } from '../packages/rules/src/policy/inactiveRemoval';
import { commandInitial, testUnits } from '../packages/rules/test/commandFixture';
import { renewLeaseDuringTest } from '../apps/engine/test/leaseHeartbeat';
import { saveFixtureWorld as saveInitialWorld } from '../e2e/worldFixture';
import { acquireLease, releaseLease } from '../apps/engine/src/lease';
import { TurnLoop } from '../apps/engine/src/turnLoop';
import { controlClock } from '../apps/engine/src/world/clock';
import { exportReplay, replayArchive } from '../apps/engine/src/replay';
import { buildServer } from '../apps/server/src/server';
import { hashPassword } from '../apps/server/src/auth/password';
import { newSession } from '../apps/server/src/auth/session';
import { authzCase } from '../apps/server/src/authz/case';
import { settlePendingBattle } from '../apps/engine/test/tacticalSettlement';
import { deleteTestUsers } from '../apps/engine/test/deleteTestUsers';
import { recruitmentFixtureData } from './fixtures/recruitment';
import { holdNpcDraft } from './npc-draft-fixture';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('전용 테스트 DB가 필요합니다.');
const db = createDb(url);
const now = 1_800_000_000_000;
const origin = 'http://127.0.0.1:5173';
const app = await buildServer({ db, now: () => now, logging: false, publicOrigin: origin });
const worlds: string[] = [],
  users: string[] = [];
const leases: NonNullable<Awaited<ReturnType<typeof acquireLease>>>[] = [];
let base: string, passwordHash: string;
const password = randomUUID();
beforeAll(async () => {
  passwordHash = await hashPassword(password);
  base = await app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  for (const lease of leases) await releaseLease(db, lease);
  await app.close();
  await db.world.deleteMany({ where: { id: { in: worlds } } });
  await deleteTestUsers(db, users);
  await db.$disconnect();
});
async function user(status: 'ACTIVE' | 'SANCTIONED' = 'ACTIVE') {
  const email = `t213-${randomUUID()}@example.invalid`;
  const row = await db.user.create({ data: { email, passwordHash, status } });
  users.push(row.id);
  const session = newSession(now);
  await db.session.create({ data: { id: session.id, userId: row.id, expiresAt: session.expiresAt } });
  return { id: row.id, email, cookie: `sid=${session.token}`, sessionId: session.id };
}
async function fixture(
  options: {
    farmMax?: boolean;
    npc?: boolean;
    rankedPayroll?: boolean;
    wallIncome?: boolean;
    memberId?: string;
    term?: number;
    // 전쟁이 없고 장수 1의 국가만 사람 나라다.
    peace?: boolean;
  } = {},
) {
  const alice = await user(),
    bob = await user();
  const initial = commandInitial();
  if (options.peace) {
    initial.diplomacies = [];
    initial.nations[0]!.isNpc = false;
  }
  if (options.farmMax) initial.cities[0]!.agriculture = initial.cities[0]!.agricultureMax;
  if (options.wallIncome) initial.cities[0]!.defence = 300;
  initial.generals = initial.generals.slice(0, 2).map((general, i) => ({
    ...general,
    userId: i ? (options.npc ? null : bob.id) : alice.id,
    ...(options.rankedPayroll
      ? { nationId: 1, officerLevel: i ? 1 : general.officerLevel, dedication: i ? 0 : 10000 }
      : {}),
    nextTurnTick: i ? 5000 : 100,
  }));
  if (options.memberId)
    initial.generals.push({
      ...commandInitial().generals[2]!,
      userId: options.memberId,
      nationId: 1,
      officerLevel: 1,
      nextTurnTick: 5000,
    });
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '방침 실제 HTTP',
    turnTermMinutes: options.term ?? 30,
    endYear: null,
    // 방침은 형식3 생성 시부터 제공된다.
    replayFormat: 3,
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const baseline = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
  return { alice, bob, worldId, lease, baseline, loop: new TurnLoop(db, lease) };
}
async function rpc<T = Record<string, unknown>>(path: string, input: unknown, cookie?: string, mutation = false) {
  const encoded = JSON.stringify({ 0: input });
  const response = await fetch(
    `${base}/trpc/${path}?batch=1${mutation ? '' : `&input=${encodeURIComponent(encoded)}`}`,
    {
      method: mutation ? 'POST' : 'GET',
      headers: { origin, ...(cookie ? { cookie } : {}), ...(mutation ? { 'content-type': 'application/json' } : {}) },
      ...(mutation ? { body: encoded } : {}),
    },
  );
  const body = ((await response.json()) as Array<{ result?: { data: T }; error?: { data: { code: string } } }>)[0]!;
  return { status: response.status, data: body.result?.data, error: body.error?.data.code };
}
type Slots = { ok: boolean; revision: number; reason?: string; slots: PolicySlot[] };
async function appliedPolicy(f: Awaited<ReturnType<typeof fixture>>, policy: PolicyKey) {
  const request = rpc('general.setPolicy', { worldId: f.worldId, policy }, f.alice.cookie, true);
  await expect
    .poll(() => db.inputEvent.count({ where: { worldId: f.worldId, kind: 'general.setPolicy', status: 'PENDING' } }))
    .toBe(1);
  expect(
    (await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } })).defaultPolicy,
  ).toBe('none');
  await f.loop.advanceTo(0);
  const response = await request;
  expect(response.data).toMatchObject({ status: 'applied', policy: { current: policy, pending: null } });
}

it(
  '접수 직후 상태는 그대로이고 엔진 commit 뒤 적용되며 직접 휴식·빈칸과 12개월 재생을 보존한다',
  authzCase('general.setPolicy', 'success', async () => {
    const f = await fixture();
    await appliedPolicy(f, 'farm');
    const slots = Array.from({ length: 30 }, (_, i) => (i === 0 ? { commandKey: 'rest' } : null));
    const saved = await rpc<Slots>('turns.set', { worldId: f.worldId, revision: 1, slots }, f.alice.cookie, true);
    expect(saved.data!.slots.slice(0, 2).map((slot) => slot.explicit)).toEqual([true, false]);
    const before = await db.city.findUniqueOrThrow({ where: { worldId_cityKey: { worldId: f.worldId, cityKey: 1 } } });
    await f.loop.advanceTo(100);
    expect(
      (await db.city.findUniqueOrThrow({ where: { worldId_cityKey: { worldId: f.worldId, cityKey: 1 } } })).agriculture,
    ).toBe(before.agriculture);
    const restarted = new TurnLoop(db, f.lease);
    await restarted.advanceTo(10100);
    expect(
      (await db.city.findUniqueOrThrow({ where: { worldId_cityKey: { worldId: f.worldId, cityKey: 1 } } })).agriculture,
    ).toBeGreaterThan(before.agriculture);
    const home = await rpc<{ turnsPreview: PolicySlot[]; general: { policy: { key: string } } }>(
      'home.get',
      { worldId: f.worldId },
      f.alice.cookie,
    );
    expect(home.data!.general.policy.key).toBe('farm');
    expect(home.data!.turnsPreview.every((slot) => slot.explicit === false)).toBe(true);
    await restarted.advanceTo(120000);
    const archive = await exportReplay(db, f.worldId);
    expect(archive.version).toBe(3);
    expect(replayArchive(archive, 12)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
    expect((await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } })).userId).toBe(
      f.alice.id,
    );
  }),
);

it(
  '조회·STALE는 활동이 아니고 shift·repeat·재시작 뒤에도 explicit을 유지한다',
  authzCase('general.policy', 'success', async () => {
    const f = await fixture();
    await f.loop.advanceTo(50);
    const slots = Array.from({ length: 30 }, (_, i) =>
      i === 0 ? { commandKey: 'rest' } : i === 2 ? { commandKey: 'commerce' } : null,
    );
    let saved = await rpc<Slots>('turns.set', { worldId: f.worldId, revision: 1, slots }, f.alice.cookie, true);
    await f.loop.advanceTo(60);
    const active = (await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } }))
      .lastActiveTick;
    const stale = await rpc<Slots>('turns.set', { worldId: f.worldId, revision: 1, slots }, f.alice.cookie, true);
    expect(stale.data).toMatchObject({ ok: false, reason: 'STALE' });
    expect(stale.data!.slots[0]!.explicit).toBe(true);
    const policy = await rpc('general.policy', { worldId: f.worldId }, f.alice.cookie);
    expect(policy.data).toMatchObject({ current: 'none', pending: null, inactiveAfterDays: 14 });
    expect(
      (await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } })).lastActiveTick,
    ).toBe(active);
    saved = await rpc<Slots>(
      'turns.edit',
      { worldId: f.worldId, revision: saved.data!.revision, op: { shift: -1 } },
      f.alice.cookie,
      true,
    );
    expect(saved.data!.slots.slice(0, 2).map((slot) => slot.explicit)).toEqual([false, true]);
    saved = await rpc<Slots>(
      'turns.edit',
      { worldId: f.worldId, revision: saved.data!.revision, op: { repeat: { from: 0, to: 1, times: 1 } } },
      f.alice.cookie,
      true,
    );
    expect(saved.data!.slots.slice(0, 4).map((slot) => slot.explicit)).toEqual([false, true, false, true]);
    await new TurnLoop(db, f.lease).advanceTo(100);
    const read = await rpc<Slots>('turns.get', { worldId: f.worldId }, f.alice.cookie);
    expect(read.data!.slots.slice(0, 3).map((slot) => slot.explicit)).toEqual([true, false, true]);
    expect(read.data!.slots[29]!.explicit).toBe(false);
  }),
);

for (const path of ['general.policy', 'general.setPolicy'])
  for (const category of ['unauthenticated', 'otherUser', 'sanctioned', 'invalidInput'] as const) {
    it(
      `${path} ${category} 실제 HTTP 거부`,
      authzCase(path, category, async () => {
        const f = await fixture();
        const outsider =
          category === 'otherUser' ? await user() : category === 'sanctioned' ? await user('SANCTIONED') : f.alice;
        const input =
          category === 'invalidInput'
            ? { worldId: f.worldId, policy: 'attack', unexpected: true }
            : { worldId: f.worldId, ...(path === 'general.setPolicy' ? { policy: 'farm' } : {}) };
        const before = await db.inputEvent.count({ where: { worldId: f.worldId } });
        const response = await rpc(
          path,
          input,
          category === 'unauthenticated' ? undefined : outsider.cookie,
          path === 'general.setPolicy',
        );
        expect(response.error).toBe(
          category === 'otherUser' ? 'NOT_FOUND' : category === 'invalidInput' ? 'BAD_REQUEST' : 'UNAUTHORIZED',
        );
        expect(await db.inputEvent.count({ where: { worldId: f.worldId } })).toBe(before);
        if (category === 'otherUser') {
          const injected = await rpc(
            path,
            { worldId: f.worldId, generalId: 1, ...(path === 'general.setPolicy' ? { policy: 'farm' } : {}) },
            outsider.cookie,
            path === 'general.setPolicy',
          );
          expect(injected.error).toBe('BAD_REQUEST');
          expect(await db.inputEvent.count({ where: { worldId: f.worldId } })).toBe(before);
        }
      }),
    );
  }

it('같은 방침 중복은 입력 하나이고 다른 값은 충돌하며 5초 뒤 pending 재조회로 확인한다', async () => {
  const f = await fixture();
  const first = rpc('general.setPolicy', { worldId: f.worldId, policy: 'farm' }, f.alice.cookie, true);
  await expect.poll(() => db.inputEvent.count({ where: { worldId: f.worldId, kind: 'general.setPolicy' } })).toBe(1);
  const second = rpc('general.setPolicy', { worldId: f.worldId, policy: 'farm' }, f.alice.cookie, true);
  const conflict = await rpc('general.setPolicy', { worldId: f.worldId, policy: 'commerce' }, f.alice.cookie, true);
  expect(conflict.error).toBe('CONFLICT');
  expect((await first).data).toEqual({ status: 'pending' });
  expect((await second).data).toEqual({ status: 'pending' });
  expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: 'general.setPolicy' } })).toBe(1);
  expect((await rpc('general.policy', { worldId: f.worldId }, f.alice.cookie)).data).toMatchObject({
    current: 'none',
    pending: 'farm',
  });
  await f.loop.advanceTo(0);
  expect((await rpc('general.policy', { worldId: f.worldId }, f.alice.cookie)).data).toMatchObject({
    current: 'farm',
    pending: null,
  });
});

it('엔진 제재 거절은 상태·활동을 바꾸지 않고 이유를 재조회하며 세션 만료도 결과를 숨긴다', async () => {
  const f = await fixture();
  const request = rpc('general.setPolicy', { worldId: f.worldId, policy: 'farm' }, f.alice.cookie, true);
  await expect.poll(() => db.inputEvent.count({ where: { worldId: f.worldId, status: 'PENDING' } })).toBe(1);
  await db.user.update({ where: { id: f.alice.id }, data: { status: 'SANCTIONED' } });
  await f.loop.advanceTo(0);
  expect((await request).error).toBe('UNAUTHORIZED');
  await db.user.update({ where: { id: f.alice.id }, data: { status: 'ACTIVE' } });
  expect((await rpc('general.policy', { worldId: f.worldId }, f.alice.cookie)).data).toMatchObject({
    current: 'none',
    lastRejected: { policy: 'farm', reason: 'ACTOR_INACTIVE' },
  });
  const general = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } });
  expect(general.lastActiveTick).toBe(0);
  expect(general.lastActiveAt).toEqual(f.baseline.lastActiveAt);
  const pending = rpc('general.setPolicy', { worldId: f.worldId, policy: 'farm' }, f.alice.cookie, true);
  await expect.poll(() => db.inputEvent.count({ where: { worldId: f.worldId, status: 'PENDING' } })).toBe(1);
  await db.session.delete({ where: { id: f.alice.sessionId } });
  await f.loop.advanceTo(0);
  expect((await pending).error).toBe('UNAUTHORIZED');
});

it('로그인은 여러 월드 활동을 중복 없이 접수하고 ENDED와 실패·조회는 활동이 아니다', async () => {
  const f = await fixture();
  const initial = commandInitial();
  initial.generals = [{ ...initial.generals[0]!, userId: f.alice.id }];
  const other = await saveInitialWorld(db, initial, {
    name: '다른 활동 월드',
    turnTermMinutes: 60,
    endYear: null,
    replayFormat: 3,
  });
  const ended = await saveInitialWorld(db, initial, {
    name: '끝난 활동 월드',
    turnTermMinutes: 60,
    endYear: null,
    replayFormat: 3,
  });
  worlds.push(other.worldId, ended.worldId);
  await db.world.update({ where: { id: ended.worldId }, data: { status: 'ENDED' } });
  const login = { email: f.alice.email, password };
  await Promise.all([rpc('auth.login', login, undefined, true), rpc('auth.login', login, undefined, true)]);
  for (const worldId of [f.worldId, other.worldId])
    expect(await db.inputEvent.count({ where: { worldId, kind: 'general.active', status: 'PENDING' } })).toBe(1);
  expect(await db.inputEvent.count({ where: { worldId: ended.worldId, kind: 'general.active' } })).toBe(0);
  const before = await db.inputEvent.count({ where: { userId: f.alice.id, kind: 'general.active' } });
  await rpc('auth.login', { ...login, password: randomUUID() }, undefined, true);
  await rpc('general.policy', { worldId: f.worldId }, f.alice.cookie);
  expect(await db.inputEvent.count({ where: { userId: f.alice.id, kind: 'general.active' } })).toBe(before);
  await f.loop.advanceTo(50);
  expect(
    (await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } })).lastActiveTick,
  ).toBe(50);
  expect((await rpc('general.setPolicy', { worldId: ended.worldId, policy: 'farm' }, f.alice.cookie, true)).error).toBe(
    'PRECONDITION_FAILED',
  );
});

it('방침 실패는 같은 턴에서 비용 없이 휴식하고 실제 장수 로그에 이유를 남긴다', async () => {
  const f = await fixture({ farmMax: true });
  await db.general.update({ where: { worldId_id: { worldId: f.worldId, id: 1 } }, data: { injury: 20 } });
  await appliedPolicy(f, 'farm');
  const before = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } });
  await f.loop.advanceTo(100);
  const after = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } });
  expect(after.gold).toBe(before.gold);
  expect(after.injury).toBeLessThan(before.injury);
  const sequence = (await db.world.findUniqueOrThrow({ where: { id: f.worldId } })).actionSequence;
  const log = await db.generalLog.findFirstOrThrow({
    where: { worldId: f.worldId, generalId: 1, tick: 100, sequence },
  });
  expect(log.commandKey).toBe('rest');
  expect(log.text).toBe('기본 방침 실패: 이미 최대치입니다. 대신 휴식했습니다.');
});

it('활동과 방침을 id 순으로 집행하며 commit 실패는 상태·결과·sequence를 함께 되돌린다', async () => {
  const f = await fixture();
  await rpc('auth.login', { email: f.alice.email, password }, undefined, true);
  const request = rpc('general.setPolicy', { worldId: f.worldId, policy: 'farm' }, f.alice.cookie, true);
  await expect.poll(() => db.inputEvent.count({ where: { worldId: f.worldId, status: 'PENDING' } })).toBe(2);
  const failing = new TurnLoop(db, f.lease, {
    beforeCommit: async () => {
      throw new Error('시험 commit 중단');
    },
  });
  await expect(failing.advanceTo(50)).rejects.toThrow('시험 commit 중단');
  expect((await db.world.findUniqueOrThrow({ where: { id: f.worldId } })).actionSequence).toBe(2);
  expect(await db.inputEvent.count({ where: { worldId: f.worldId, status: 'PENDING' } })).toBe(2);
  expect(
    (await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } })).lastActiveAt,
  ).toEqual(f.baseline.lastActiveAt);
  await f.loop.advanceTo(50);
  expect((await request).data).toMatchObject({ status: 'applied' });
  const events = await db.inputEvent.findMany({
    where: { worldId: f.worldId, kind: { not: 'general.possess' } },
    orderBy: { id: 'asc' },
  });
  expect(events.map((event) => [event.kind, event.sequence, event.status])).toEqual([
    ['general.active', 3, 'APPLIED'],
    ['general.setPolicy', 4, 'APPLIED'],
  ]);
});

it('방침 월드에서 HTTP 장수 생성 뒤 빈칸·활동과 형식3의 12개월 재생이 일치한다', async () => {
  const f = await fixture();
  const newcomer = await user();
  const request = rpc(
    'general.create',
    {
      worldId: f.worldId,
      name: '새방침장수',
      leadership: 55,
      strength: 55,
      intel: 55,
      politics: 55,
      charm: 55,
      sex: 'MALE',
      portraitId: 10001,
    },
    newcomer.cookie,
    true,
  );
  await expect
    .poll(() => db.inputEvent.count({ where: { worldId: f.worldId, kind: 'general.create', status: 'PENDING' } }))
    .toBe(1);
  await f.loop.advanceTo(0);
  expect((await request).data).toMatchObject({ status: 'created' });
  const general = await db.general.findUniqueOrThrow({
    where: { worldId_userId: { worldId: f.worldId, userId: newcomer.id } },
  });
  expect(general).toMatchObject({ defaultPolicy: 'none', lastActiveTick: 0, userId: newcomer.id });
  expect(general.lastActiveAt).not.toBeNull();
  expect(await db.generalTurn.count({ where: { worldId: f.worldId, generalId: general.id, explicit: false } })).toBe(
    30,
  );
  await f.loop.advanceTo(120000);
  const archive = await exportReplay(db, f.worldId);
  expect(archive.version).toBe(3);
  expect(replayArchive(archive, 12)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('방침 월드 NPC는 빈칸에서도 AI를 실행하고 12개월 실제 엔진과 재생이 일치한다', async () => {
  const f = await fixture({ npc: true });
  renewLeaseDuringTest(db, f.lease);
  expect(await db.generalTurn.count({ where: { worldId: f.worldId, generalId: 2, explicit: false } })).toBe(30);
  await f.loop.advanceTo(5000);
  const sequence = (await db.world.findUniqueOrThrow({ where: { id: f.worldId } })).actionSequence;
  const log = await db.generalLog.findFirstOrThrow({
    where: { worldId: f.worldId, generalId: 2, tick: 5000, sequence },
  });
  expect(log.commandKey).not.toBe('rest');
  expect(log.text).not.toContain('기본 방침');
  const npc = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 2 } } });
  expect(npc.userId).toBeNull();
  expect(npc.lastActiveTick).toBeNull();
  await f.loop.advanceTo(120000);
  const archive = await exportReplay(db, f.worldId);
  expect(replayArchive(archive, 12)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

// 합성 지도의 생성 원본에도 변경한 도시 값과 연결을 기록한다.
function syncFixtureMap(initial: Parameters<typeof saveInitialWorld>[1]) {
  const map = initial.operationalMap;
  if (!map) return;
  for (const city of initial.cities) city.connections.sort((a, b) => a - b);
  for (const site of map.sites) {
    if (site.kind !== 'CITY') continue;
    const city = initial.cities.find((row) => row.cityKey === site.anchorKey);
    if (!city) continue;
    site.name = city.name;
    site.level = city.level;
    site.region = city.region;
    site.position = { x: city.x, y: city.y };
    for (const field of ['population', 'agriculture', 'commerce', 'security', 'defence', 'wall'] as const) {
      site.initial![field] = city[field];
      site.max![field] = city[`${field}Max`];
    }
  }
  map.routes = initial.cities.flatMap((city) =>
    city.connections
      .filter((key) => city.cityKey < key)
      .map((key) => ({
        id: `route:${city.cityKey}:${key}`,
        from: `city:${city.cityKey}`,
        to: `city:${key}`,
        mode: 'LAND' as const,
        direction: 'BOTH' as const,
        enabled: true,
      })),
  );
}

it(
  '수비 기준을 접수하고 엔진이 적용한 뒤 실제 홈 조회와 재생에 반영한다',
  authzCase(DEFENSE_STANCE_KIND, 'success', async () => {
    const f = await fixture();
    const input = { worldId: f.worldId, threshold: 999 };
    const request = () => rpc(DEFENSE_STANCE_KIND, input, f.alice.cookie, true);
    const home = () => rpc('home.get', { worldId: f.worldId }, f.alice.cookie);
    expect((await home()).data).toMatchObject({
      general: {
        defense: { minimumTraining: 80, minimumMorale: 80, stance: { enabled: true, pendingThreshold: null } },
      },
    });
    expect((await request()).data).toEqual({ status: 'pending' });
    expect((await request()).data).toEqual({ status: 'pending' });
    expect((await rpc(DEFENSE_STANCE_KIND, { ...input, threshold: 60 }, f.alice.cookie, true)).error).toBe('CONFLICT');
    expect((await home()).data).toMatchObject({
      general: { defense: { stance: { enabled: true, pendingThreshold: 999 } } },
    });
    expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: DEFENSE_STANCE_KIND } })).toBe(1);
    await f.loop.advanceTo(0);
    expect((await home()).data).toMatchObject({
      general: { defense: { participating: false, stance: { enabled: false, pendingThreshold: null } } },
    });
    await f.loop.advanceTo(10000);
    const archive = await exportReplay(db, f.worldId);
    expect(replayArchive(archive, 1)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
  }),
);

for (const category of ['unauthenticated', 'otherUser', 'sanctioned', 'invalidInput'] as const) {
  it(
    `수비 기준 접근 경계 ${category}`,
    authzCase(DEFENSE_STANCE_KIND, category, async () => {
      const f = await fixture();
      const actor =
        category === 'otherUser' ? await user() : category === 'sanctioned' ? await user('SANCTIONED') : f.alice;
      const result = await rpc(
        DEFENSE_STANCE_KIND,
        { worldId: f.worldId, threshold: category === 'invalidInput' ? 70 : 60 },
        category === 'unauthenticated' ? undefined : actor.cookie,
        true,
      );
      expect(result.error).toBe(
        {
          unauthenticated: 'UNAUTHORIZED',
          otherUser: 'NOT_FOUND',
          sanctioned: 'UNAUTHORIZED',
          invalidInput: 'BAD_REQUEST',
        }[category],
      );
      expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: DEFENSE_STANCE_KIND } })).toBe(0);
    }),
  );
}

const editedNpcPolicy = {
  recruitTarget: 4000,
  trainingTarget: 85,
  moraleTarget: 75,
  rewardGoldTarget: 12000,
  rewardRiceTarget: 3000,
  reserveRice: 5000,
  seizeGoldAbove: 18000,
  seizeRiceAbove: 9000,
  minRecruitPopulation: 9000,
  safeRecruitPopulationPercent: 15,
  reserveGold: 500,
  minReward: 250,
  maxReward: 5000,
  minWarCrew: 1500,
  minNpcWarLeadership: 40,
  cureThreshold: 10,
  generalPriority: ['recruit', 'farm'],
  nationPriority: ['nation_reward'],
};

/** 세수는 국고가 아니라 도시 창고에 들어간다. */
// 부곡 병력을 도시 창고의 금으로 모으려면 월 세입이 먼저 들어와야 한다. 전장 배치가 들어갈 도시 간격도 함께 둔다.
function enrich(initial: ReturnType<typeof commandInitial>) {
  for (const city of initial.cities) Object.assign(city, { x: city.cityKey * 64, y: 64 });
  Object.assign(initial.cities[0]!, {
    commerce: 2_000_000,
    commerceMax: 2_000_000,
    agriculture: 2_000_000,
    agricultureMax: 2_000_000,
  });
}
// 첫 칸에 명령 하나를 예약하고 그 장수의 턴까지 진행해 성공을 확인한다.
async function runCommand(loop: TurnLoop, worldId: string, cookie: string, commandKey: string, args: unknown) {
  const actor = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
  const slots = Array.from({ length: 30 }, (_, slot) => (slot === 0 ? { commandKey, args } : null));
  expect((await rpc('turns.set', { worldId, revision: actor.turnRevision, slots }, cookie, true)).data).toMatchObject({
    ok: true,
  });
  await loop.advanceTo(actor.nextTurnTick);
  const log = await db.generalLog.findFirstOrThrow({
    where: { worldId, generalId: 1, tick: actor.nextTurnTick, commandKey },
  });
  expect(log.kind, log.text).toBe('success');
}

async function cityStock(worldId: string, resource: 'gold' | 'rice') {
  const world = await db.world.findUniqueOrThrow({ where: { id: worldId } });
  const { cities } = world.cityResourcesState as { cities: Record<string, Record<'gold' | 'rice', number>> };
  // 국가 예상은 그 국가의 모든 도시를 더한 값이다.
  const owned = await db.city.findMany({ where: { worldId, nationId: 1 }, select: { cityKey: true } });
  return owned.reduce((sum, { cityKey }) => sum + cities[cityKey]![resource], 0);
}

it('국가 세율과 지급률을 예산 예상과 실제 월말 정산에 적용한다', async () => {
  const f = await fixture();
  const input = { worldId: f.worldId, nationId: 1, rates: { taxPercent: 30, salaryPercent: 200 } };
  const request = (body: unknown, cookie?: string) => rpc(NATION_FINANCE_KIND, body, cookie, true);
  const query = () =>
    rpc<{ financeEstimate: { gold: { gross: number; net: number; perGeneral: number } } }>(
      'nation.get',
      { worldId: f.worldId, nationId: 1 },
      f.alice.cookie,
    );
  await authzCase(NATION_FINANCE_KIND, 'unauthenticated', async () => {
    expect((await request(input)).error).toBe('UNAUTHORIZED');
  })();
  await authzCase(NATION_FINANCE_KIND, 'otherUser', async () => {
    expect((await request(input, f.bob.cookie)).error).toBe('FORBIDDEN');
  })();
  await authzCase(NATION_FINANCE_KIND, 'sanctioned', async () => {
    expect((await request(input, (await user('SANCTIONED')).cookie)).error).toBe('UNAUTHORIZED');
  })();
  await authzCase(NATION_FINANCE_KIND, 'invalidInput', async () => {
    expect((await request({ ...input, rates: { taxPercent: 31, salaryPercent: 200 } }, f.alice.cookie)).error).toBe(
      'BAD_REQUEST',
    );
  })();
  await authzCase(NATION_FINANCE_KIND, 'success', async () => {
    const before = (await query()).data!.financeEstimate.gold.gross;
    expect((await request(input, f.alice.cookie)).data).toEqual({ status: 'pending' });
    expect((await request(input, f.alice.cookie)).data).toEqual({ status: 'pending' });
    expect((await query()).data).toMatchObject({ financeEditor: { pending: input.rates } });
    await f.loop.advanceTo(0);
    const result = await query();
    expect(result.data).toMatchObject({ taxRate: 0.3, salaryRate: 2, financeEditor: { pending: null } });
    const gold = result.data!.financeEstimate.gold;
    expect(gold.gross).toBeGreaterThan(before);
    // 봉급은 그달 세수 안에서만 나간다.
    expect(gold.net).toBeGreaterThanOrEqual(0);
    expect(gold.net).toBeLessThan(gold.gross);
    await f.loop.advanceTo(9999);
    const where = { worldId_id: { worldId: f.worldId, id: 1 } };
    const stock = await cityStock(f.worldId, 'gold');
    const general = await db.general.findUniqueOrThrow({ where });
    await f.loop.advanceTo(10000);
    expect(await cityStock(f.worldId, 'gold')).toBe(stock + gold.net);
    expect((await db.general.findUniqueOrThrow({ where })).gold).toBe(afterJanuary(general.gold + gold.perGeneral));
    const archive = await exportReplay(db, f.worldId);
    expect(replayArchive(archive, 1)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
  })();
});

/** 1월 봉급을 받은 뒤 쌓아 둔 금이 많은 장수는 일부가 줄어든다(원작 반년 정산). */
const afterJanuary = (gold: number) => Math.round(gold * (gold > 10_000 ? 0.97 : gold > 1_000 ? 0.99 : 1));

it('둔전 쌀이 도시와 국가 전망과 실제 4월 월말 재생에 반영된다', async () => {
  const f = await fixture({ wallIncome: true });
  await f.loop.advanceTo(39999);
  const city = await rpc<{ incomeEstimate: { rice: { wallIncome: number } } }>(
    'city.get',
    { worldId: f.worldId, cityKey: 1 },
    f.alice.cookie,
  );
  const nation = await rpc<{ financeEstimate: { rice: { wallIncome: number; net: number } } }>(
    'nation.get',
    { worldId: f.worldId, nationId: 1 },
    f.alice.cookie,
  );
  const estimate = nation.data!.financeEstimate.rice;
  expect(estimate.wallIncome).toBeGreaterThan(0);
  expect(city.data!.incomeEstimate.rice.wallIncome).toBeGreaterThan(0);
  const before = await cityStock(f.worldId, 'rice');
  await f.loop.advanceTo(40000);
  expect(await cityStock(f.worldId, 'rice')).toBe(before + estimate.net);
  const archive = await exportReplay(db, f.worldId);
  expect(replayArchive(archive, 4)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('공헌도별 지급액을 장수에게 예고하고 같은 금액을 월말에 지급한다', async () => {
  const f = await fixture({ rankedPayroll: true });
  const home = async (cookie: string) =>
    (await rpc<{ general: { salaryEstimate: { gold: number } } }>('home.get', { worldId: f.worldId }, cookie)).data!
      .general.salaryEstimate.gold;
  await f.loop.advanceTo(9999);
  const estimates = await Promise.all([home(f.alice.cookie), home(f.bob.cookie)]);
  expect(estimates[0]).toBeGreaterThan(estimates[1]!);
  const generals = () => db.general.findMany({ where: { worldId: f.worldId }, orderBy: { id: 'asc' } });
  const before = await generals();
  await f.loop.advanceTo(10000);
  expect((await generals()).map(({ gold }) => gold)).toEqual(
    before.map((general, index) => afterJanuary(general.gold + estimates[index]!)),
  );
  const archive = await exportReplay(db, f.worldId);
  expect(replayArchive(archive, 1)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('국가 게시판과 기밀실을 현재 소속과 직책으로 분리한다', async () => {
  const f = await fixture();
  const member = await user();
  await db.general.update({
    where: { worldId_id: { worldId: f.worldId, id: 2 } },
    data: { userId: member.id, nationId: 1, officerLevel: 1 },
  });
  await db.general.create({
    data: { ...commandInitial().generals[2]!, worldId: f.worldId, id: 3, userId: f.bob.id, nationId: 2 },
  });
  const board = { worldId: f.worldId, nationId: 1, confidential: false };
  const secret = { ...board, confidential: true };
  const content = { type: 'post', title: '군량 회의', body: '이번 달 보급 계획' };
  const write = (input: unknown, cookie?: string) => rpc<{ id: string }>('nationBoard.write', input, cookie, true);
  const list = (input: unknown, cookie?: string) => rpc('nationBoard.list', input, cookie);
  let postId = '';
  await authzCase('nationBoard.write', 'success', async () => {
    const created = await write({ ...board, content }, f.alice.cookie);
    expect(created.status).toBe(200);
    postId = created.data!.id;
    expect(
      (await write({ ...board, content: { type: 'reply', postId, body: '알겠습니다' } }, member.cookie)).status,
    ).toBe(200);
    expect((await write({ ...secret, content: { ...content, title: '기밀 작전' } }, f.alice.cookie)).status).toBe(200);
  })();
  await authzCase('nationBoard.list', 'success', async () => {
    expect((await list(board, member.cookie)).data).toMatchObject({
      canReadConfidential: false,
      items: [
        { id: postId, title: content.title, authorName: '장수1', replyCount: 1, replies: [{ body: '알겠습니다' }] },
      ],
    });
    expect((await list(secret, f.alice.cookie)).data).toMatchObject({ items: [{ title: '기밀 작전' }] });
  })();
  await authzCase('nationBoard.list', 'otherUser', async () => {
    expect((await list(secret, member.cookie)).error).toBe('FORBIDDEN');
    expect((await list(board, f.bob.cookie)).error).toBe('FORBIDDEN');
  })();
  await authzCase('nationBoard.write', 'otherUser', async () => {
    expect((await write({ ...secret, content }, member.cookie)).error).toBe('FORBIDDEN');
    expect(
      (await write({ ...secret, content: { type: 'reply', postId, body: '다른 범위' } }, f.alice.cookie)).error,
    ).toBe('NOT_FOUND');
    expect((await write({ ...board, content }, f.bob.cookie)).error).toBe('FORBIDDEN');
  })();
  const sanctioned = await user('SANCTIONED');
  const older = (input: unknown, cookie?: string) => rpc('nationBoard.replies', input, cookie);
  const replies = await db.nationBoardReply.createManyAndReturn({
    data: Array.from({ length: 21 }, (_, index) => ({
      postId,
      authorName: '장수1',
      body: `댓글 ${index + 1}`,
      sentAt: new Date(1000 + index),
    })),
  });
  const olderInput = { ...board, postId, cursor: replies.find((row) => row.body === '댓글 3')!.id };
  await authzCase('nationBoard.replies', 'success', async () => {
    expect((await older(olderInput, member.cookie)).data).toMatchObject({
      items: [{ body: '댓글 1' }, { body: '댓글 2' }],
      next: null,
    });
  })();
  await authzCase('nationBoard.replies', 'otherUser', async () => {
    expect((await older(olderInput, f.bob.cookie)).error).toBe('FORBIDDEN');
    expect((await older({ ...olderInput, confidential: true }, f.alice.cookie)).error).toBe('NOT_FOUND');
  })();
  for (const path of ['nationBoard.list', 'nationBoard.write', 'nationBoard.replies'] as const) {
    const call = path === 'nationBoard.list' ? list : path === 'nationBoard.write' ? write : older;
    const input =
      path === 'nationBoard.list' ? board : path === 'nationBoard.write' ? { ...board, content } : olderInput;
    await authzCase(path, 'unauthenticated', async () => {
      expect((await call(input)).error).toBe('UNAUTHORIZED');
    })();
    await authzCase(path, 'sanctioned', async () => {
      expect((await call(input, sanctioned.cookie)).error).toBe('UNAUTHORIZED');
    })();
    await authzCase(path, 'invalidInput', async () => {
      expect((await call({ ...input, confidential: 'false' }, f.alice.cookie)).error).toBe('BAD_REQUEST');
    })();
  }
});

it(
  '군주의 NPC 운영 기준을 다음 엔진 처리에 적용하고 재생한다',
  authzCase(NPC_NATION_POLICY_KIND, 'success', async () => {
    const f = await fixture();
    const input = { worldId: f.worldId, nationId: 1, policy: editedNpcPolicy };
    const query = () => rpc('nation.get', { worldId: f.worldId, nationId: 1 }, f.alice.cookie);
    expect((await query()).data).toMatchObject({ npcPolicy: { recruitTarget: 12500, editor: { pending: null } } });
    const request = () => rpc(NPC_NATION_POLICY_KIND, input, f.alice.cookie, true);
    expect((await request()).data).toEqual({ status: 'pending' });
    expect((await request()).data).toEqual({ status: 'pending' });
    expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: NPC_NATION_POLICY_KIND } })).toBe(1);
    expect((await query()).data).toMatchObject({
      npcPolicy: { recruitTarget: 12500, editor: { pending: editedNpcPolicy } },
    });
    await f.loop.advanceTo(0);
    expect((await query()).data).toMatchObject({
      npcPolicy: {
        ...editedNpcPolicy,
        editor: { pending: null },
        history: [{ sequence: expect.any(Number), generalName: '장수1', previous: null, current: editedNpcPolicy }],
      },
    });
    const nextPolicy = { ...editedNpcPolicy, trainingTarget: 90 };
    expect((await rpc(NPC_NATION_POLICY_KIND, { ...input, policy: nextPolicy }, f.alice.cookie, true)).data).toEqual({
      status: 'pending',
    });
    await f.loop.advanceTo(0);
    expect((await query()).data).toMatchObject({
      npcPolicy: { history: [{ previous: editedNpcPolicy, current: nextPolicy }, { previous: null }] },
    });
    expect((await rpc('nation.get', { worldId: f.worldId, nationId: 1 }, f.bob.cookie)).data).not.toHaveProperty(
      'npcPolicy',
    );
    await f.loop.advanceTo(10000);
    const archive = await exportReplay(db, f.worldId);
    expect(replayArchive(archive, 1)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
  }),
);

for (const category of ['unauthenticated', 'otherUser', 'sanctioned', 'invalidInput'] as const) {
  it(
    `NPC 운영 기준 권한 ${category}`,
    authzCase(NPC_NATION_POLICY_KIND, category, async () => {
      const f = await fixture();
      const actor = category === 'otherUser' ? f.bob : category === 'sanctioned' ? await user('SANCTIONED') : f.alice;
      const result = await rpc(
        NPC_NATION_POLICY_KIND,
        {
          worldId: f.worldId,
          nationId: 1,
          policy: { ...editedNpcPolicy, trainingTarget: category === 'invalidInput' ? 101 : 85 },
        },
        category === 'unauthenticated' ? undefined : actor.cookie,
        true,
      );
      expect(result.error).toBe(
        {
          unauthenticated: 'UNAUTHORIZED',
          otherUser: 'FORBIDDEN',
          sanctioned: 'UNAUTHORIZED',
          invalidInput: 'BAD_REQUEST',
        }[category],
      );
      expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: NPC_NATION_POLICY_KIND } })).toBe(0);
    }),
  );
}

const delegation = { nation: true, war: false, promotion: true, finance: true, capital: false };
it(
  'AC-INT-32-6 군주가 맡긴 업무는 자리를 비운 뒤에만 실행하고 재생한다',
  authzCase(NATION_DELEGATION_KIND, 'success', async () => {
    const f = await fixture({ term: 1440 });
    const input = { worldId: f.worldId, nationId: 1, delegation };
    const query = () => rpc('nation.get', { worldId: f.worldId, nationId: 1 }, f.alice.cookie);
    const initial = { nation: true, war: false, promotion: false, finance: false, capital: false };
    expect((await query()).data).toMatchObject({ delegation: { value: initial, pending: null } });
    const request = () => rpc(NATION_DELEGATION_KIND, input, f.alice.cookie, true);
    expect((await request()).data).toEqual({ status: 'pending' });
    expect((await request()).data).toEqual({ status: 'pending' });
    expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: NATION_DELEGATION_KIND } })).toBe(1);
    expect((await query()).data).toMatchObject({ delegation: { value: initial, pending: delegation } });
    expect((await rpc(NATION_DELEGATION_KIND, { ...input, delegation: initial }, f.alice.cookie, true)).error).toBe(
      'CONFLICT',
    );
    await f.loop.advanceTo(0);
    expect((await query()).data).toMatchObject({ delegation: { value: delegation, pending: null } });
    expect((await rpc('nation.get', { worldId: f.worldId, nationId: 1 }, f.bob.cookie)).data).not.toHaveProperty(
      'delegation',
    );
    const rates = async () =>
      (await db.nation.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } })).financeRates;
    // 3월에는 아직 접속한 것으로 본다. 이듬해 6월은 자리를 비운 지 14일이 넘었다.
    await f.loop.advanceTo(30_000);
    expect(await rates()).toBeNull();
    await f.loop.advanceTo(180_000);
    expect(await rates()).toMatchObject({ taxPercent: expect.any(Number), salaryPercent: expect.any(Number) });
    const archive = await exportReplay(db, f.worldId);
    expect(replayArchive(archive, archive.months.length)).toEqual(
      archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })),
    );
  }),
);

for (const category of ['unauthenticated', 'otherUser', 'sanctioned', 'invalidInput'] as const) {
  it(
    `AC-INT-32-6 군주 업무 위임 권한 ${category}`,
    authzCase(NATION_DELEGATION_KIND, category, async () => {
      const f = await fixture();
      const actor = category === 'otherUser' ? f.bob : category === 'sanctioned' ? await user('SANCTIONED') : f.alice;
      const result = await rpc(
        NATION_DELEGATION_KIND,
        {
          worldId: f.worldId,
          nationId: 1,
          delegation: { ...delegation, war: category === 'invalidInput' ? 'yes' : false },
        },
        category === 'unauthenticated' ? undefined : actor.cookie,
        true,
      );
      expect(result.error).toBe(
        {
          unauthenticated: 'UNAUTHORIZED',
          otherUser: 'FORBIDDEN',
          sanctioned: 'UNAUTHORIZED',
          invalidInput: 'BAD_REQUEST',
        }[category],
      );
      expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: NATION_DELEGATION_KIND } })).toBe(0);
    }),
  );
}

it.each([true, false])(
  'AC-INT-32-6 원조를 받은 NPC 나라가 불가침을 제의하고 사람 나라가 답한다: 수락 %s',
  async (accept) => {
    const f = await fixture({ npc: true, peace: true, term: 1440 });
    const { worldId } = f;
    type Tabs = { tabs: Array<{ officerLevel: number; office: object; revision: number }> };
    const { office, revision } = (await rpc<Tabs>('nationTurns.get', { worldId }, f.alice.cookie)).data!.tabs.find(
      (tab) => tab.officerLevel === 12,
    )!;
    const aid = { commandKey: 'nation_aid', args: { nationId: 2, resource: 'gold', amount: 100 } };
    const slots = Array.from({ length: 12 }, (_, slot) => (slot === 0 ? aid : null));
    expect(
      (await rpc('nationTurns.set', { worldId, office, revision, slots }, f.alice.cookie, true)).data,
    ).toMatchObject({ ok: true });
    await f.loop.advanceTo(4999);
    expect(await db.inputEvent.count({ where: { worldId, kind: 'treaty.propose' } })).toBe(0);
    await f.loop.advanceTo(9000);
    // 도시 하나의 기준 세입이 202라 원조 100은 11개월이다.
    const clauses = [{ kind: 'nonAggression', months: 11 }];
    expect(await db.inputEvent.findMany({ where: { worldId, kind: 'treaty.propose' } })).toMatchObject([
      { userId: '__engine__', generalId: 2, status: 'APPLIED', payload: { toNationId: 1, clauses } },
    ]);
    const treaty = await db.treaty.findFirstOrThrow({ where: { worldId } });
    expect(treaty).toMatchObject({ fromNationId: 2, toNationId: 1, status: 'PROPOSED', clauses });
    const answer = rpc(
      'treaty.respond',
      { worldId, requestId: randomUUID(), treatyId: String(treaty.id), accept },
      f.alice.cookie,
      true,
    );
    await expect
      .poll(() => db.inputEvent.count({ where: { worldId, kind: 'treaty.respond', status: 'PENDING' } }), {
        timeout: 20_000,
      })
      .toBe(1);
    await f.loop.advanceTo(9001);
    expect((await answer).data).toMatchObject({ status: 'applied' });
    expect(await db.diplomacy.findMany({ where: { worldId } })).toMatchObject(
      accept ? [{ nationA: 1, nationB: 2, state: 'NON_AGGRESSION' }] : [],
    );
    await f.loop.advanceTo(80_000);
    expect(await db.inputEvent.count({ where: { worldId, kind: 'treaty.propose' } })).toBe(1);
    const archive = await exportReplay(db, worldId);
    expect(replayArchive(archive, archive.months.length)).toEqual(
      archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })),
    );
  },
);

it(
  '수뇌가 임관을 막으면 공개 조회와 다음 엔진 재생에 반영한다',
  authzCase(NATION_RESTRICTIONS_KIND, 'success', async () => {
    const f = await fixture();
    const input = { worldId: f.worldId, nationId: 1, setting: 'recruitment', blocked: true };
    const request = () => rpc(NATION_RESTRICTIONS_KIND, input, f.alice.cookie, true);
    expect((await request()).data).toEqual({ status: 'pending' });
    expect((await request()).data).toEqual({ status: 'pending' });
    expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: NATION_RESTRICTIONS_KIND } })).toBe(1);
    await f.loop.advanceTo(0);
    expect((await rpc('nation.get', { worldId: f.worldId, nationId: 1 }, f.bob.cookie)).data).toMatchObject({
      restrictions: { recruitmentBlocked: true },
    });
    expect((await rpc('world.map', { worldId: f.worldId }, f.bob.cookie)).data).toMatchObject({
      nations: expect.arrayContaining([expect.objectContaining({ id: 1, recruitmentBlocked: true })]),
    });
    expect((await rpc(NATION_RESTRICTIONS_KIND, { ...input, setting: 'war' }, f.alice.cookie, true)).error).toBe(
      'PRECONDITION_FAILED',
    );
    await f.loop.advanceTo(10000);
    expect((await rpc(NATION_RESTRICTIONS_KIND, { ...input, setting: 'war' }, f.alice.cookie, true)).data).toEqual({
      status: 'pending',
    });
    await f.loop.advanceTo(10000);
    const own = () => rpc('nation.get', { worldId: f.worldId, nationId: 1 }, f.alice.cookie);
    expect((await own()).data).toMatchObject({ restrictions: { warBlocked: true, editor: { warChanges: 1 } } });
    await f.loop.advanceTo(20000);
    expect((await own()).data).toMatchObject({ restrictions: { warBlocked: true, editor: { warChanges: 3 } } });
    const archive = await exportReplay(db, f.worldId);
    expect(replayArchive(archive, 2)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
  }),
);

for (const category of ['unauthenticated', 'otherUser', 'sanctioned', 'invalidInput'] as const) {
  it(
    `국가 제한 설정 권한 ${category}`,
    authzCase(NATION_RESTRICTIONS_KIND, category, async () => {
      const f = await fixture();
      const actor = category === 'otherUser' ? f.bob : category === 'sanctioned' ? await user('SANCTIONED') : f.alice;
      const result = await rpc(
        NATION_RESTRICTIONS_KIND,
        {
          worldId: f.worldId,
          nationId: 1,
          setting: category === 'invalidInput' ? 'all' : 'recruitment',
          blocked: true,
        },
        category === 'unauthenticated' ? undefined : actor.cookie,
        true,
      );
      expect(result.error).toBe(
        {
          unauthenticated: 'UNAUTHORIZED',
          otherUser: 'FORBIDDEN',
          sanctioned: 'UNAUTHORIZED',
          invalidInput: 'BAD_REQUEST',
        }[category],
      );
      expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: NATION_RESTRICTIONS_KIND } })).toBe(0);
    }),
  );
}

it('미접속 퇴장은 예고 뒤 월말에 적용되고 사용자를 분리하며 재생된다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.generals = initial.generals.slice(0, 2).map((general, index) => ({
    ...general,
    userId: index === 0 ? alice.id : null,
    nextTurnTick: 1000000,
  }));
  const term = 1440;
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '미접속 퇴장 실제 PG',
    turnTermMinutes: term,
    endYear: null,
    replayFormat: 3,
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  const tick = inactiveRemovalTick(0, term);
  const home = () => rpc('home.get', { worldId }, alice.cookie);
  expect((await home()).data).toMatchObject({ general: { autoplay: { removalOn: expect.any(Object) } } });
  await loop.advanceTo(tick - 10000);
  expect((await home()).status).toBe(200);
  await loop.advanceTo(tick);
  expect((await home()).error).toBe('NOT_FOUND');
  expect(await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } })).toMatchObject({
    userId: null,
    removedAt: tick,
    nationId: null,
    lastActiveTick: null,
    lastActiveAt: null,
  });
  expect(await db.generalLog.count({ where: { worldId, generalId: 1, commandKey: 'general.inactive-removal' } })).toBe(
    1,
  );
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 29)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('성격의 공헌 보정을 실제 장수 턴에 적용하고 같은 결과를 재생한다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.generals = initial.generals.slice(0, 2).map((general, index) => ({
    ...general,
    userId: index === 0 ? alice.id : null,
    personality: index === 0 ? 'che_은둔' : null,
    nextTurnTick: index === 0 ? 100 : 5000,
  }));
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '성격 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  const home = () => rpc('home.get', { worldId }, alice.cookie);
  expect((await home()).data).toMatchObject({
    general: { personalityEffects: { name: '은둔', dedicationPercent: 90 } },
  });
  const turns = Array.from({ length: 30 }, (_, slot) =>
    slot === 0 ? { commandKey: 'donate', args: { resource: 'gold', amount: 100 } } : null,
  );
  expect((await rpc('turns.set', { worldId, revision: 1, slots: turns }, alice.cookie, true)).data).toMatchObject({
    ok: true,
  });
  await loop.advanceTo(100);
  expect(await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } })).toMatchObject({
    dedication: initial.generals[0]!.dedication + 90,
  });
  await loop.advanceTo(10000);
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 1)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('병종 숙련을 징병으로 얻고 변환 명령으로 옮겨도 DB와 재생 결과가 일치한다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.generals = initial.generals.slice(0, 2).map((general, index) => ({
    ...general,
    userId: index === 0 ? alice.id : null,
    crew: index === 0 ? 0 : general.crew,
    nextTurnTick: index === 0 ? 100 : 100000,
  }));
  enrich(initial);
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '숙련전환 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
    featureData: recruitmentFixtureData(initial),
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  const commands = await rpc<Array<{ key: string }>>('commands.list', { worldId }, alice.cookie);
  expect(commands.data).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'convert_proficiency' })]));
  await loop.advanceTo(10_000);
  await runCommand(loop, worldId, alice.cookie, 'conscript', { amount: 1000, crewType: 1100, unitId: 'new' });
  const read = () => db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
  expect((await read()).proficiency).toEqual({ 1: 1000 });
  expect((await read()).statExperience).toMatchObject({ leadership: 1 });
  await runCommand(loop, worldId, alice.cookie, 'convert_proficiency', { srcArmType: 1, destArmType: 2 });
  expect((await read()).proficiency).toEqual({ 1: 600, 2: 360 });
  expect((await read()).statExperience).toMatchObject({ leadership: 3 });
  await loop.advanceTo(30_000);
  const home = await rpc('home.get', { worldId }, alice.cookie);
  expect(home.data).toMatchObject({
    general: {
      proficiency: expect.arrayContaining([
        expect.objectContaining({ armType: 1, value: 600, grade: 'F' }),
        expect.objectContaining({ armType: 2, value: 360, grade: 'F' }),
      ]),
    },
  });
  const ranking = await rpc('ranking.generals', { worldId, by: 'proficiency2' }, alice.cookie);
  expect(ranking.data).toMatchObject({
    top: [
      expect.objectContaining({ generalId: 1, value: 360, proficiency: { 1: 600, 2: 360 } }),
      expect.objectContaining({ generalId: 2, value: 0 }),
    ],
  });
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 3)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('내정 특기의 할인과 효과가 실제 턴에 적용되고 월말 기록을 재생한다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.generals = initial.generals.slice(0, 2).map((general, index) => ({
    ...general,
    userId: index === 0 ? alice.id : null,
    special: index === 0 ? 'che_경작' : null,
    nextTurnTick: index === 0 ? 100 : 5000,
  }));
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '내정 특기 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  const home = await rpc('home.get', { worldId }, alice.cookie);
  expect(home.data).toMatchObject({ general: { domesticSpecialty: { name: '경작', cost: 0.8 } } });
  const slots = Array.from({ length: 30 }, (_, slot) => (slot === 0 ? { commandKey: 'farm', args: {} } : null));
  expect((await rpc('turns.set', { worldId, revision: 1, slots }, alice.cookie, true)).data).toMatchObject({
    ok: true,
  });
  await loop.advanceTo(100);
  const row = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
  // 첫해 개발비 20에 경작 특기의 0.8을 곱한다.
  expect(row.gold).toBe(initial.generals[0]!.gold - 16);
  await loop.advanceTo(10000);
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 1)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('내정 성공으로 지력이 오르고 다음 월말을 재생한다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.generals = initial.generals.slice(0, 1).map((general) => ({
    ...general,
    userId: alice.id,
    nextTurnTick: 100,
    statExperience: { leadership: 0, strength: 0, intel: 29 },
  }));
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '능력치 성장 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  const home = () => rpc('home.get', { worldId }, alice.cookie);
  expect((await home()).data).toMatchObject({ general: { statUpgradeLimit: 30, statExperience: { intel: 29 } } });
  const slots = Array.from({ length: 30 }, (_, slot) => (slot === 0 ? { commandKey: 'farm', args: {} } : null));
  expect((await rpc('turns.set', { worldId, revision: 1, slots }, alice.cookie, true)).data).toMatchObject({
    ok: true,
  });
  await loop.advanceTo(100);
  expect((await home()).data).toMatchObject({
    general: { intel: initial.generals[0]!.intel + 1, statExperience: { intel: 0 } },
  });
  await loop.advanceTo(10000);
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 1)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('병종 특기의 징병 할인과 월말 재생이 일치한다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.generals = initial.generals.slice(0, 2).map((general, index) => ({
    ...general,
    userId: index === 0 ? alice.id : null,
    special: index === 0 ? 'che_보병' : null,
    crew: index === 0 ? 0 : general.crew,
    nextTurnTick: index === 0 ? 100 : 100000,
  }));
  enrich(initial);
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '병종 특기 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
    featureData: recruitmentFixtureData(initial),
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  const home = await rpc('home.get', { worldId }, alice.cookie);
  expect(home.data).toMatchObject({ general: { combatSpecialty: { name: '보병', armType: 1 } } });
  await loop.advanceTo(10_000);
  const args = { amount: 100, crewType: 1100, unitId: 'new' };
  const before = await cityStock(worldId, 'gold');
  await runCommand(loop, worldId, alice.cookie, 'conscript', args);
  const unit = testUnits.crewTypes.find((type) => type.id === 1100)!;
  const cost = Math.ceil(args.amount * unit.cost * BALANCE.CONSCRIPT_COST_FACTOR * 0.9);
  expect(await cityStock(worldId, 'gold')).toBe(before - cost);
  const { units } = (await db.world.findUniqueOrThrow({ where: { id: worldId } })).campaignState as {
    units: { ownerId: number; troops: number }[];
  };
  expect(units).toEqual([expect.objectContaining({ ownerId: 1, troops: args.amount })]);
  await loop.advanceTo(20_000);
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 2)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('부대 창설, 가입, 집합, 추방을 실제 DB와 월말 재생에서 확인한다', async () => {
  const [alice, bob, outsider] = await Promise.all([user(), user(), user()]);
  const initial = commandInitial();
  initial.generals = initial.generals.slice(0, 3).map((general, index) => ({
    ...general,
    userId: null,
    nationId: index === 1 ? 1 : general.nationId,
    cityKey: index === 1 ? 4 : general.cityKey,
    officerLevel: index === 1 ? 1 : general.officerLevel,
    nextTurnTick: index === 0 ? 100 : 100000,
  }));
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '부대 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
  });
  worlds.push(worldId);
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  const operator = await user();
  await db.user.update({ where: { id: operator.id }, data: { role: 'ADMIN' } });
  expect(
    (
      await rpc(
        'admin.world.requestSetting',
        {
          worldId,
          expectedUserId: operator.id,
          idempotencyKey: randomUUID(),
          reason: '부대 시험에서 NPC 맡기를 허용합니다.',
          setting: { kind: 'admin.world.setOption', key: 'entry.npcPlay', value: 'on' },
        },
        operator.cookie,
        true,
      )
    ).status,
  ).toBe(200);
  await loop.advanceTo(0);
  for (const [index, actor] of [alice, bob, outsider].entries()) {
    const generalId = index + 1;
    const idempotencyKey = randomUUID();
    await holdNpcDraft(db, worldId, actor.id, [generalId]);
    const request = rpc(
      'entry.possess',
      { worldId, generalId, expectedUserId: actor.id, idempotencyKey },
      actor.cookie,
      true,
    );
    await expect.poll(() => db.inputEvent.count({ where: { worldId, idempotencyKey, status: 'PENDING' } })).toBe(1);
    await loop.advanceTo(0);
    expect((await request).data).toEqual({ status: 'possessed', generalId });
  }
  await controlClock(db, worldId, 'start', now);
  expect((await rpc('nation.get', { worldId, nationId: 1 }, alice.cookie)).data).toMatchObject({
    generals: expect.arrayContaining([expect.objectContaining({ id: 1, isHuman: true, possessedNpc: true })]),
  });
  const update = (cookie: string, change: object) =>
    rpc(
      'troop.update',
      { worldId, expectedGeneralId: [alice.cookie, bob.cookie, outsider.cookie].indexOf(cookie) + 1, change },
      cookie,
      true,
    );
  const list = (cookie: string) => rpc('troop.list', { worldId }, cookie);
  const create = { action: 'create', name: '청주병' };
  const requested = await update(alice.cookie, create);
  await authzCase('troop.update', 'success', async () => {
    expect(requested.data).toMatchObject({ status: 'pending' });
    expect((await update(alice.cookie, create)).data).toEqual(requested.data);
  })();
  await loop.advanceTo(0);
  await authzCase('troop.list', 'success', async () => {
    expect(await list(alice.cookie)).toMatchObject({
      status: 200,
      data: { myTroop: 1, troops: [{ name: '청주병', members: [] }] },
    });
  })();
  await authzCase('troop.list', 'otherUser', async () => {
    expect((await list(outsider.cookie)).data).toMatchObject({ myTroop: null, troops: [] });
  })();
  const join = { action: 'join', leaderId: 1 };
  await authzCase('troop.update', 'otherUser', async () => {
    expect((await update(outsider.cookie, join)).status).toBe(400);
    expect(
      (await rpc('troop.update', { worldId, expectedGeneralId: 1, change: { action: 'leave' } }, bob.cookie, true))
        .status,
    ).toBe(409);
  })();
  expect((await update(bob.cookie, join)).data).toMatchObject({ status: 'pending' });
  await loop.advanceTo(0);
  expect((await list(bob.cookie)).data).toMatchObject({ myTroop: 1, troops: [{ members: [{ id: 2, cityKey: 4 }] }] });
  const slots = Array.from({ length: 30 }, (_, slot) => (slot === 0 ? { commandKey: 'troop_gather', args: {} } : null));
  expect((await rpc('turns.set', { worldId, revision: 1, slots }, alice.cookie, true)).data).toMatchObject({
    ok: true,
  });
  expect((await list(bob.cookie)).data).toMatchObject({
    troops: [{ gatherSlots: [true, false, false, false, false] }],
  });
  await loop.advanceTo(100);
  expect((await list(bob.cookie)).data).toMatchObject({ troops: [{ members: [{ id: 2, cityKey: 1 }] }] });
  expect((await update(alice.cookie, { action: 'kick', memberId: 2 })).data).toMatchObject({ status: 'pending' });
  await loop.advanceTo(100);
  expect((await list(bob.cookie)).data).toMatchObject({ myTroop: null, troops: [{ members: [] }] });
  expect((await update(bob.cookie, join)).data).toMatchObject({ status: 'pending' });
  await loop.advanceTo(100);
  const expelCommand = async () =>
    (await rpc<Array<{ key: string }>>('nationCommands.list', { worldId }, alice.cookie)).data?.find(
      (command) => command.key === 'nation_troop_expel',
    );
  expect(await expelCommand()).toMatchObject({
    available: null,
    troopTargets: [{ generalId: 2, troopName: '청주병' }],
  });
  const tabs = await rpc<{ tabs: Array<{ officerLevel: number; office: object; revision: number }> }>(
    'nationTurns.get',
    { worldId },
    alice.cookie,
  );
  const office = tabs.data!.tabs.find((tab) => tab.officerLevel === 12)!;
  const nationalSlots = Array.from({ length: 12 }, (_, slot) =>
    slot === 0 ? { commandKey: 'nation_troop_expel', args: { generalId: 2 } } : null,
  );
  expect(
    (
      await rpc(
        'nationTurns.set',
        {
          worldId,
          office: office.office,
          revision: office.revision,
          slots: nationalSlots,
        },
        alice.cookie,
        true,
      )
    ).data,
  ).toMatchObject({ ok: true });
  await loop.advanceTo(10100);
  expect((await list(bob.cookie)).data).toMatchObject({ myTroop: null, troops: [{ members: [] }] });
  expect(await expelCommand()).toMatchObject({ available: false, troopTargets: [] });
  await loop.advanceTo(20000);
  expect((await rpc('ranking.generals', { worldId, by: 'dedication' }, alice.cookie)).data).toMatchObject({
    top: expect.arrayContaining([expect.objectContaining({ generalId: 1, isHuman: true, possessedNpc: true })]),
  });
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 2)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

for (const path of ['troop.list', 'troop.update'] as const) {
  for (const category of ['unauthenticated', 'sanctioned', 'invalidInput'] as const) {
    it(
      `부대 접근 경계 ${path} ${category}`,
      authzCase(path, category, async () => {
        const f = await fixture();
        const mutation = path === 'troop.update';
        const actor = category === 'sanctioned' ? await user('SANCTIONED') : f.alice;
        const input = {
          worldId: category === 'invalidInput' ? 1 : f.worldId,
          ...(mutation ? { expectedGeneralId: 1, change: { action: 'leave' } } : {}),
        };
        const result = await rpc(path, input, category === 'unauthenticated' ? undefined : actor.cookie, mutation);
        expect(result.error).toBe(category === 'invalidInput' ? 'BAD_REQUEST' : 'UNAUTHORIZED');
        if (mutation) expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: path } })).toBe(0);
      }),
    );
  }
}

it('실제 출병의 사상자와 공성 기여와 단기 수입을 월말에 재생한다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.generals = initial.generals.slice(0, 2).map((general, index) => ({
    ...general,
    userId: index === 0 ? alice.id : null,
    intel: index === 0 ? 100 : general.intel,
    nextTurnTick: index === 0 ? 100 : 100000,
  }));
  initial.unitSet.crewTypes.find(({ id }) => id === 1100)!.magicCoef = 1;
  initial.nations[0]!.level = 1;
  enrich(initial);
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '전투계략 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
    featureData: recruitmentFixtureData(initial),
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  // 쌀 세입이 들어오는 4월이 지나야 군량을 싣는다.
  await loop.advanceTo(40_000);
  await runCommand(loop, worldId, alice.cookie, 'recruit', { amount: 1000, crewType: 1100, unitId: 'new' });
  await runCommand(loop, worldId, alice.cookie, 'attack', { cityKey: 2 });
  await settlePendingBattle(db, worldId);
  // 전투계략 확률에 쓰는 능력치를 전장 부대가 들고 간다. 발동 계산은 rules의 battle/tactics.test.ts가 본다.
  expect((await db.battle.findFirstOrThrow({ where: { worldId } })).state).toMatchObject({
    settled: true,
    result: 'attack',
    units: [
      expect.objectContaining({
        side: 'attack',
        combat: expect.objectContaining({
          traits: expect.objectContaining({ stats: expect.objectContaining({ intel: 100 }) }),
        }),
      }),
    ],
  });
  const projection = await rpc<{ financeEstimate: { warIncome: number; gold: { net: number } } }>(
    'nation.get',
    { worldId, nationId: 1 },
    alice.cookie,
  );
  const estimate = projection.data!.financeEstimate;
  expect(estimate.warIncome).toBeGreaterThan(0);
  const where = { worldId_id: { worldId, id: 1 } };
  const before = await db.nation.findUniqueOrThrow({ where });
  expect(await db.city.count({ where: { worldId, warCasualties: { gt: 0 } } })).toBe(2);
  const siege = await db.city.findUniqueOrThrow({ where: { worldId_cityKey: { worldId, cityKey: 2 } } });
  expect(siege.conflict).not.toBeNull();
  await loop.advanceTo(60_000);
  // 단기 수입은 국고로, 세수는 도시 창고로 들어간다.
  expect((await db.nation.findUniqueOrThrow({ where })).gold).toBe(before.gold + estimate.warIncome);
  expect(await db.city.count({ where: { worldId, warCasualties: { gt: 0 } } })).toBe(0);
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 6)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('동률인 공성 기여의 순위대로 도시를 양도하고 월말 해시를 재생한다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.cities[1] = { ...initial.cities[1]!, wall: 1, conflict: { 1: 10, 3: 11.05 }, conflictOrder: [3, 1] };
  initial.cities[2]!.nationId = 3;
  initial.nations.push({ ...initial.nations[1]!, id: 3, name: '국가3', capitalCityKey: 3 });
  initial.generals[0]!.userId = alice.id;
  for (const general of initial.generals.slice(1)) general.nextTurnTick = 100000;
  enrich(initial);
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '공성 양도 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
    featureData: recruitmentFixtureData(initial),
  });
  worlds.push(worldId);
  await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockAnchorAt: new Date(now) } });
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  // 쌀 세입이 들어오는 4월이 지나야 군량을 싣는다.
  await loop.advanceTo(40_000);
  await runCommand(loop, worldId, alice.cookie, 'recruit', { amount: 1000, crewType: 1100, unitId: 'new' });
  await runCommand(loop, worldId, alice.cookie, 'attack', { cityKey: 2 });
  await settlePendingBattle(db, worldId);
  expect(await db.city.findUniqueOrThrow({ where: { worldId_cityKey: { worldId, cityKey: 2 } } })).toMatchObject({
    nationId: 3,
    conflict: {},
    conflictOrder: [],
  });
  expect(await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } })).toMatchObject({
    cityKey: 1,
  });
  expect((await rpc('records.activity', { worldId, scope: 'world' }, alice.cookie)).data).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({ kind: 'transfer', text: '도시2 공략 후 국가1에서 국가3에 양도' }),
    ]),
  });
  await loop.advanceTo(60_000);
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 6)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('수뇌 임명 기준을 후보 목록과 엔진에 적용한다', async () => {
  const alice = await user();
  const initial = commandInitial();
  initial.nations[0]!.level = 2;
  for (const [index, general] of initial.generals.slice(2).entries()) {
    Object.assign(general, { nationId: 1, cityKey: 1, officerLevel: 1, strength: 69 + index, nextTurnTick: 100000 });
  }
  initial.generals[0]!.nextTurnTick = 100000;
  initial.generals[1]!.nextTurnTick = 100000;
  syncFixtureMap(initial);
  const { worldId } = await saveInitialWorld(db, initial, {
    name: '수뇌 임명 실제 PG',
    turnTermMinutes: 30,
    endYear: null,
    replayFormat: 3,
  });
  worlds.push(worldId);
  const lease = await acquireLease(db, worldId);
  if (!lease) throw new Error('시험 실행권이 없습니다.');
  leases.push(lease);
  const loop = new TurnLoop(db, lease);
  const operator = await user();
  await db.user.update({ where: { id: operator.id }, data: { role: 'ADMIN' } });
  expect(
    (
      await rpc(
        'admin.world.requestSetting',
        {
          worldId,
          expectedUserId: operator.id,
          idempotencyKey: randomUUID(),
          reason: '수뇌 임명 시험에서 NPC 맡기를 허용합니다.',
          setting: { kind: 'admin.world.setOption', key: 'entry.npcPlay', value: 'on' },
        },
        operator.cookie,
        true,
      )
    ).status,
  ).toBe(200);
  await loop.advanceTo(0);
  const idempotencyKey = randomUUID();
  await holdNpcDraft(db, worldId, alice.id, [1]);
  const possession = rpc(
    'entry.possess',
    {
      worldId,
      generalId: 1,
      expectedUserId: alice.id,
      idempotencyKey,
    },
    alice.cookie,
    true,
  );
  await expect.poll(() => db.inputEvent.count({ where: { worldId, idempotencyKey, status: 'PENDING' } })).toBe(1);
  await loop.advanceTo(0);
  expect((await possession).data).toMatchObject({ status: 'possessed' });
  await controlClock(db, worldId, 'start', now);
  expect((await rpc('personnel.officers', { worldId }, alice.cookie)).data).toMatchObject({
    levels: expect.arrayContaining([
      expect.objectContaining({
        officerLevel: 10,
        eligibleIds: [4],
        qualification: expect.stringContaining('무력 70'),
      }),
      expect.objectContaining({ officerLevel: 11, eligibleIds: [3, 4] }),
    ]),
  });
  const appoint = (generalId: number) =>
    rpc('personnel.appoint', { worldId, requestId: randomUUID(), generalId, officerLevel: 10 }, alice.cookie, true);
  expect((await appoint(3)).error).toBe('BAD_REQUEST');
  const accepted = appoint(4);
  await expect
    .poll(() => db.inputEvent.count({ where: { worldId, kind: 'personnel.appoint', status: 'PENDING' } }))
    .toBe(1);
  await loop.advanceTo(0);
  expect((await accepted).status).toBe(200);
  expect(await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 4 } } })).toMatchObject({
    officerLevel: 10,
  });
  await loop.advanceTo(10000);
  const archive = await exportReplay(db, worldId);
  expect(replayArchive(archive, 1)).toEqual(archive.months.map(({ tick, stateHash }) => ({ tick, stateHash })));
});

it('기밀실 소속 연차를 설정하고 다른 국가와 신규 장수의 접근을 막는다', async () => {
  const member = await user();
  const f = await fixture({ memberId: member.id });
  await db.world.update({ where: { id: f.worldId }, data: { clockMode: 'ACCELERATED' } });
  const policy = { worldId: f.worldId, nationId: 1, setting: 'confidential', confidentialYears: 1 };
  const secret = { worldId: f.worldId, nationId: 1, confidential: true };
  const read = (cookie: string) => rpc('nationBoard.list', secret, cookie);
  expect((await read(member.cookie)).error).toBe('FORBIDDEN');
  expect((await rpc(NATION_RESTRICTIONS_KIND, { ...policy, confidentialYears: 100 }, f.alice.cookie, true)).error).toBe(
    'BAD_REQUEST',
  );
  expect((await rpc(NATION_RESTRICTIONS_KIND, policy, f.alice.cookie, true)).data).toEqual({ status: 'pending' });
  await f.loop.advanceTo(0);
  expect((await read(member.cookie)).data).toMatchObject({ canReadConfidential: true });
  expect((await read(f.bob.cookie)).error).toBe('FORBIDDEN');
  expect((await rpc('nation.get', { worldId: f.worldId, nationId: 1 }, member.cookie)).data).toMatchObject({
    restrictions: { confidentialYears: 1 },
  });
  expect((await rpc(NATION_RESTRICTIONS_KIND, { ...policy, confidentialYears: 2 }, f.alice.cookie, true)).data).toEqual(
    { status: 'pending' },
  );
  await f.loop.advanceTo(0);
  expect((await read(member.cookie)).error).toBe('FORBIDDEN');
  expect((await read(f.alice.cookie)).data).toMatchObject({ canReadConfidential: true });
  expect((await rpc('nation.get', { worldId: f.worldId, nationId: 1 }, member.cookie)).data).toMatchObject({
    restrictions: { confidentialYears: 2 },
  });
});
