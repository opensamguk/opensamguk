// Integration fixture uses the approved engine persistence path.
// eslint-disable-next-line opensamguk/no-cross-package-relative
import { saveFixtureWorld as saveInitialWorld } from '../../../engine/test/worldFixture';
import { randomUUID } from 'node:crypto';
import { arch, cpus, platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { readFile } from 'node:fs/promises';
import type { inferRouterOutputs } from '@trpc/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@opensamguk/db';
import { cityRegionName, REPUTATION_POINTS } from '@opensamguk/rules';
import { readFixture } from '../../test/readFixture';
import { buildServer } from '../server';
import type { AppRouter } from '../router';
import { newSession } from '../auth/session';
import { authzCase } from '../authz/case';
// 통합 시험의 계정 정리만 엔진 시험 도우미를 쓴다.
// eslint-disable-next-line opensamguk/no-cross-package-relative
import { deleteAllTestUsers } from '../../../engine/test/deleteTestUsers';

type Out = inferRouterOutputs<AppRouter>;
type Results = {
  'world.summary': Out['world']['summary'];
  'world.map': Out['world']['map'];
  'home.get': Out['home']['get'];
  'city.get': Out['city']['get'];
  'nation.get': Out['nation']['get'];
  'treaty.relations': Out['treaty']['relations'];
  'message.recipients': Out['message']['recipients'];
  'ranking.heritage': Out['ranking']['heritage'];
  'diplomaticDocuments.list': Out['diplomaticDocuments']['list'];
  'diplomaticDocuments.send': Out['diplomaticDocuments']['send'];
  'diplomaticDocuments.respond': Out['diplomaticDocuments']['respond'];
  'diplomaticDocuments.delegates': Out['diplomaticDocuments']['delegates'];
  'diplomaticDocuments.setDelegate': Out['diplomaticDocuments']['setDelegate'];
  'commands.recruitCandidates': Out['commands']['recruitCandidates'];
  'commands.joinCandidates': Out['commands']['joinCandidates'];
  'records.general': Out['records']['general'];
  'records.battles': Out['records']['battles'];
  'records.activity': Out['records']['activity'];
  'records.nation': Out['records']['nation'];
  'records.nationEvents': Out['records']['nationEvents'];
  'records.world': Out['records']['world'];
  'records.season': Out['records']['season'];
};
const routes = [
  'world.summary',
  'world.map',
  'home.get',
  'city.get',
  'nation.get',
  'treaty.relations',
  'commands.recruitCandidates',
  'commands.joinCandidates',
  'records.general',
  'records.activity',
  'records.nation',
  'records.world',
] as const;
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('전용 테스트 DB가 필요합니다.');
const db = createDb(url);
const now = 1_800_000_000_003;
const anchor = now - 603;
const app = await buildServer({ db, now: () => now, logging: false });
const users: Array<{ id: string; cookie: string }> = [];
let base: string;
let worldId: string;
let otherWorldId: string;
let state: Awaited<ReturnType<typeof readFixture>>;

async function query<R extends keyof Results>(
  route: R,
  input: unknown,
  cookie: string | null = users[0]!.cookie,
  method = 'GET',
) {
  const response = await fetch(
    `${base}/trpc/${route}?batch=1&input=${encodeURIComponent(JSON.stringify({ 0: input }))}`,
    {
      method,
      headers: {
        origin: 'http://127.0.0.1:5173',
        ...(cookie ? { cookie } : {}),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify({ 0: input }) } : {}),
    },
  );
  type Envelope = { result?: { data: Results[R] }; error?: { data: { code: string } } };
  const payload = (await response.json()) as Envelope | Envelope[];
  const body = Array.isArray(payload) ? payload[0]! : payload;
  return { status: response.status, data: body.result?.data as Results[R], error: body.error?.data.code };
}
const routeInput = (route: keyof Results, id = worldId) => ({
  worldId: id,
  ...(route === 'city.get' ? { cityKey: state.cities[0]!.cityKey } : {}),
  ...(route === 'nation.get' ? { nationId: 1 } : {}),
});

async function fixtureWorld(label: string) {
  const initial = structuredClone(state);
  initial.generals = initial.generals.map((general, index) => ({
    ...general,
    userId: index === 0 ? users[0]!.id : index === 2 ? users[1]!.id : index === 3 ? users[2]!.id : null,
  }));
  const { worldId: id } = await saveInitialWorld(db, initial, { name: label, turnTermMinutes: 1, endYear: null });
  await db.world.update({
    where: { id },
    data: {
      status: 'RUNNING',
      clockTick: 100,
      clockAnchorAt: new Date(anchor),
    },
  });
  await db.generalTurn.deleteMany({ where: { worldId: id, generalId: 1 } });
  await db.generalTurn.createMany({
    data: Array.from({ length: 30 }, (_, slot) => ({
      worldId: id,
      generalId: 1,
      slot,
      commandKey: 'rest',
      explicit: true,
      args: { label, slot },
    })),
  });
  await db.generalLog.createMany({
    data: state.generals.flatMap((general) =>
      Array.from({ length: 35 }, (_, index) => ({
        worldId: id,
        generalId: general.id,
        tick: (index + 1) * 10_000,
        commandKey: 'rest',
        kind: 'success',
        text: `${label}-actor-${general.id}-log-${index + 1}`,
      })),
    ),
  });
  const summary = (nationId: number) => ({
    nationId,
    cities: 1,
    generals: nationId === 1 ? 2 : 1,
    gold: 77000 + nationId,
    rice: 88000 + nationId,
    power: 999999,
  });
  await db.nationHistory.createMany({
    data: state.nations.flatMap((nation) =>
      Array.from({ length: 35 }, (_, index) => ({
        worldId: id,
        nationId: nation.id,
        tick: (index + 1) * 10_000,
        data: { ...summary(nation.id), events: [`${label}-monthly-event-${index + 1}`] },
      })),
    ),
  });
  // 사건이 LIMIT 31 앞·사이·뒤를 채워도 요약 페이지와 cursor는 바뀌지 않는다.
  await db.nationHistory.createMany({
    data: state.nations.flatMap((nation) =>
      [
        ...Array.from({ length: 40 }, (_, index) => 400000 + index),
        ...Array.from({ length: 35 }, (_, index) => (index + 1) * 10000 - 1),
        ...Array.from({ length: 40 }, (_, index) => index + 1),
      ].map((tick) => ({
        worldId: id,
        nationId: nation.id,
        tick,
        data: { events: [`${label}-nation-${nation.id}-event-${tick}`] },
      })),
    ),
  });
  await db.yearbookSnapshot.createMany({
    data: Array.from({ length: 35 }, (_, index) => ({
      worldId: id,
      tick: (index + 1) * 10_000,
      year: 191 + Math.floor(index / 12),
      month: (index % 12) + 1,
      sequence: index + 1,
      stateHash: 'private-state-hash',
      data: {
        nations: state.nations.map((nation) => summary(nation.id)),
        cities: state.cities.map(({ cityKey, nationId }) => ({ cityKey, nationId })),
      },
    })),
  });
  return id;
}

beforeAll(async () => {
  await db.world.deleteMany();
  await deleteAllTestUsers(db);
  state = await readFixture();
  // 조회 공개 범위 검사는 생성 기록과 별도로 병력이 있는 상태를 직접 저장한다.
  for (let index = 0; index < 4; index++) {
    const session = newSession(now);
    const user = await db.user.create({
      data: {
        email: `read-api-${index}@example.com`,
        passwordHash: 'not-used-for-session-auth',
        sessions: { create: { id: session.id, expiresAt: session.expiresAt } },
      },
    });
    users.push({ id: user.id, cookie: `sid=${session.token}` });
  }
  worldId = await fixtureWorld('primary');
  otherWorldId = await fixtureWorld('other');
  base = await app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  await app.close();
  await db.world.deleteMany();
  await deleteAllTestUsers(db);
  await db.$disconnect();
});

describe('T1-12 / AC-M1-19 실제 TCP HTTP·PostgreSQL 조회', () => {
  it('도시 계절 사건은 소속 도시와 공백지에 이름과 종류를 표시한다', async () => {
    const id = await fixtureWorld('seasonal-event');
    const cityKey = state.cities.find(({ nationId }) => nationId === 1)!.cityKey;
    await db.city.update({
      where: { worldId_cityKey: { worldId: id, cityKey } },
      data: { state: 2, stateTerm: 3 },
    });
    expect((await query('city.get', { worldId: id, cityKey })).data.events).toEqual([
      { kind: 'boom', name: '호황', favorable: true, monthsRemaining: 3 },
    ]);
    expect((await query('city.get', { worldId: id, cityKey }, users[3]!.cookie)).data.events).toBeUndefined();
    const marker = (monthsRemaining: number) => ({ kind: 'conflict', name: '교전', favorable: false, monthsRemaining });
    const mapEvents = async () =>
      (await query('world.map', { worldId: id })).data.cities.find(({ key }) => key === cityKey)?.events;
    const setState = (stateNumber: number, stateTerm: number) =>
      db.city.update({
        where: { worldId_cityKey: { worldId: id, cityKey } },
        data: { state: stateNumber, stateTerm },
      });
    expect(await mapEvents()).toMatchObject([{ kind: 'boom', monthsRemaining: 3 }]);
    await setState(43, 3);
    expect(await mapEvents()).toEqual([marker(3)]);
    await setState(32, 2);
    expect(await mapEvents()).toMatchObject([{ kind: 'stratagem', monthsRemaining: 2 }]);
    await setState(0, 0);
    expect(await mapEvents()).toBeUndefined();
    const neutralCity = state.cities.find(({ nationId }) => nationId === null);
    if (neutralCity) {
      await db.city.update({
        where: { worldId_cityKey: { worldId: id, cityKey: neutralCity.cityKey } },
        data: { state: 7, stateTerm: 3 },
      });
      expect(
        (await query('city.get', { worldId: id, cityKey: neutralCity.cityKey }, users[3]!.cookie)).data.events,
      ).toEqual([{ kind: 'flood', name: '홍수', favorable: false, monthsRemaining: 3 }]);
    }
  });

  it('유산 순위는 현재 월드의 사용과 획득만 세고 통일 전에는 장수와 국가를 가린다', async () => {
    const id = await fixtureWorld('heritage-ranking');
    try {
      await db.heritageEntry.createMany({
        data: [
          { worldId: id, kind: 'CREATION_SPEND', delta: -3_000, detail: { version: 2 } },
          { worldId: id, kind: 'BENEFIT_SPEND', delta: -4_000, detail: { heritageSpecialty: 'reset' } },
          { worldId: id, kind: 'SEASON_CREDIT', delta: 2_000 },
          { worldId: id, kind: 'CREATION_REFUND', delta: 3_000 },
          { worldId: otherWorldId, kind: 'SEASON_CREDIT', delta: 5_000 },
        ].map((row) => ({ detail: {}, ...row, userId: users[0]!.id, key: randomUUID() })),
      });
      const entry = (points: number, name: string | null, nationName: string | null) => ({
        rank: 1,
        points,
        name,
        nationName,
      });
      const anonymous = {
        identitiesVisible: false,
        spent: [entry(7_000, null, null)],
        earned: [entry(2_000, null, null)],
      };
      await authzCase('ranking.heritage', 'success', async () => {
        expect(await query('ranking.heritage', { worldId: id })).toMatchObject({ status: 200, data: anonymous });
      })();
      await authzCase('ranking.heritage', 'otherUser', async () => {
        expect(await query('ranking.heritage', { worldId: id }, users[3]!.cookie)).toMatchObject({
          status: 200,
          data: anonymous,
        });
      })();
      await db.seasonGeneral.create({
        data: {
          worldId: id,
          generalId: 1,
          userId: users[0]!.id,
          name: '최종 장수',
          nationId: 1,
          nationName: '통일 국가',
          officerLevel: 12,
          dedication: 0,
          experience: 0,
          wins: 0,
          captures: 0,
        },
      });
      await db.world.update({ where: { id }, data: { status: 'ENDED' } });
      const result = await db.worldResult.create({
        data: {
          worldId: id,
          reason: 'END_YEAR',
          endedYear: state.startYear,
          endedMonth: 12,
          endedTick: 120000,
          endedSequence: 1,
          remainingNations: 2,
          finalStateHash: 'fixture',
          endedAt: new Date(now),
        },
      });
      expect((await query('ranking.heritage', { worldId: id })).data.identitiesVisible).toBe(false);
      await db.worldResult.update({
        where: { worldId: result.worldId },
        data: { reason: 'UNIFIED', winnerNationId: 1 },
      });
      expect((await query('ranking.heritage', { worldId: id }, users[3]!.cookie)).data).toEqual({
        identitiesVisible: true,
        spent: [entry(7_000, '최종 장수', '통일 국가')],
        earned: [entry(2_000, '최종 장수', '통일 국가')],
      });
    } finally {
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`ALTER TABLE "HeritageEntry" DISABLE TRIGGER "HeritageEntry_immutable"`;
        await tx.heritageEntry.deleteMany({ where: { worldId: { in: [id, otherWorldId] }, userId: users[0]!.id } });
        await tx.$executeRaw`ALTER TABLE "HeritageEntry" ENABLE TRIGGER "HeritageEntry_immutable"`;
      });
      await db.world.delete({ where: { id } });
    }
  });

  it('외교 문서는 당사국에만 보이고 승인된 후속 문서가 기존 합의를 대체한다', async () => {
    const world = await fixtureWorld('diplomatic-documents');
    const changeOfficer = (index: number, nationId: number, officerLevel: number) =>
      db.general.update({
        where: { worldId_userId: { worldId: world, userId: users[index]!.id } },
        data: { nationId, officerLevel },
      });
    await db.nation.create({
      data: { ...state.nations[0]!, worldId: world, id: 3, capitalCityKey: null, name: '제삼국' },
    });
    await changeOfficer(0, 1, 12);
    await changeOfficer(1, 2, 12);
    await changeOfficer(2, 3, 12);
    const payload = {
      worldId: world,
      requestId: randomUUID(),
      toNationId: 2,
      brief: '공동 방어 협의',
      detail: '양국 외교부만 볼 본문',
    };
    const send = (input: typeof payload & { previousId?: number } = payload) =>
      query('diplomaticDocuments.send', input, users[0]!.cookie, 'POST');
    const list = (index: number) => query('diplomaticDocuments.list', { worldId: world }, users[index]!.cookie);
    const delegate = (index: number, generalId: number, role: 'ADVISER' | 'AMBASSADOR' | null) =>
      query('diplomaticDocuments.setDelegate', { worldId: world, generalId, role }, users[index]!.cookie, 'POST');
    const respond = (id: number, action: 'accept' | 'decline' | 'withdraw', index = 1) =>
      query('diplomaticDocuments.respond', { worldId: world, id, action }, users[index]!.cookie, 'POST');
    const [sent, retry] = await Promise.all([send(), send()]);
    await authzCase('diplomaticDocuments.send', 'success', async () => expect(sent.status).toBe(200))();
    expect(retry.data).toEqual(sent.data);
    expect((await send({ ...payload, brief: '다른 내용' })).status).toBe(409);
    await authzCase('diplomaticDocuments.list', 'otherUser', async () =>
      expect((await list(2)).data.items).toEqual([]),
    )();
    await authzCase('diplomaticDocuments.respond', 'otherUser', async () => {
      expect((await respond(sent.data.id, 'accept', 2)).status).toBe(404);
    })();
    await changeOfficer(1, 2, 1);
    expect((await list(1)).data.items).toMatchObject([{ brief: payload.brief, detail: null }]);
    expect((await respond(sent.data.id, 'accept')).status).toBe(403);
    const actingGeneral = await changeOfficer(2, 2, 12);
    const recipientGeneral = await changeOfficer(1, 2, 1);
    await authzCase('diplomaticDocuments.setDelegate', 'otherUser', async () => {
      expect((await delegate(0, recipientGeneral.id, 'ADVISER')).status).toBe(404);
    })();
    await authzCase('diplomaticDocuments.setDelegate', 'success', async () => {
      expect((await delegate(2, recipientGeneral.id, 'ADVISER')).status).toBe(200);
    })();
    expect((await list(1)).data.items).toMatchObject([{ detail: payload.detail }]);
    expect((await respond(sent.data.id, 'accept')).status).toBe(403);
    expect((await delegate(1, recipientGeneral.id, 'AMBASSADOR')).status).toBe(403);
    expect((await delegate(2, recipientGeneral.id, 'AMBASSADOR')).status).toBe(200);
    expect((await query('message.recipients', { worldId: world })).data.generals).toContainEqual(
      expect.objectContaining({ id: recipientGeneral.id, isAmbassador: true }),
    );
    await authzCase('diplomaticDocuments.respond', 'success', async () => {
      expect((await respond(sent.data.id, 'accept')).data.status).toBe('ACTIVE');
    })();
    const successor = { ...payload, previousId: sent.data.id, brief: '후속 문서' };
    const rejected = await send({ ...successor, requestId: randomUUID() });
    expect((await respond(rejected.data.id, 'decline')).data.status).toBe('CANCELLED');
    expect((await list(1)).data.items.map(({ status }) => status)).toEqual(['CANCELLED', 'ACTIVE']);
    const next = await send({ ...successor, requestId: randomUUID() });
    expect(next.status).toBe(200);
    expect((await send({ ...successor, requestId: randomUUID() })).status).toBe(409);
    expect((await respond(next.data.id, 'accept')).data.status).toBe('ACTIVE');
    await authzCase('diplomaticDocuments.list', 'success', async () => {
      expect((await list(0)).data.items.map(({ status }) => status)).toEqual(['ACTIVE', 'CANCELLED', 'REPLACED']);
    })();
    await authzCase('diplomaticDocuments.delegates', 'success', async () => {
      expect((await query('diplomaticDocuments.delegates', { worldId: world }, users[1]!.cookie)).data).toMatchObject({
        canAppoint: false,
        members: [{ id: recipientGeneral.id, role: 'AMBASSADOR' }],
      });
    })();
    await authzCase('diplomaticDocuments.delegates', 'otherUser', async () => {
      expect((await query('diplomaticDocuments.delegates', { worldId: world })).data.members).not.toContainEqual(
        expect.objectContaining({ id: recipientGeneral.id }),
      );
    })();
    await authzCase('diplomaticDocuments.send', 'otherUser', async () => {
      expect((await query('diplomaticDocuments.send', payload, users[2]!.cookie, 'POST')).status).toBe(409);
    })();
    await changeOfficer(1, 3, 1);
    await changeOfficer(1, 2, 1);
    expect((await list(1)).data.items[0]?.detail).toBeNull();
    expect(await db.diplomaticDelegate.count({ where: { worldId: world, generalId: recipientGeneral.id } })).toBe(0);
    expect((await query('message.recipients', { worldId: world })).data.generals).toContainEqual(
      expect.objectContaining({ id: recipientGeneral.id, isAmbassador: false }),
    );
    expect((await delegate(2, actingGeneral.id, 'ADVISER')).status).toBe(400);
  });
  const additionalAccess = [
    ['diplomaticDocuments.list', 'GET', {}],
    ['diplomaticDocuments.delegates', 'GET', {}],
    ['diplomaticDocuments.send', 'POST', { requestId: randomUUID(), toNationId: 2, brief: '문서', detail: '' }],
    ['diplomaticDocuments.respond', 'POST', { id: 1, action: 'accept' }],
    ['diplomaticDocuments.setDelegate', 'POST', { generalId: 1, role: 'ADVISER' }],
    ['records.nationEvents', 'GET', {}],
    ['ranking.heritage', 'GET', {}],
  ] as const;
  for (const [route, method, fields] of additionalAccess) {
    it.each(['unauthenticated', 'invalidInput', 'sanctioned'] as const)(`${route} %s`, async (category) => {
      await authzCase(route, category, async () => {
        const input = { ...fields, worldId: category === 'invalidInput' ? '' : worldId };
        if (category === 'sanctioned')
          await db.user.update({ where: { id: users[0]!.id }, data: { status: 'SANCTIONED' } });
        try {
          const result = await query(route, input, category === 'unauthenticated' ? null : users[0]!.cookie, method);
          expect(result.status).toBe(category === 'invalidInput' ? 400 : 401);
        } finally {
          if (category === 'sanctioned')
            await db.user.update({ where: { id: users[0]!.id }, data: { status: 'ACTIVE' } });
        }
      })();
    });
  }
  it('AC-INT-26 외교 관계표는 모든 국가 쌍과 공개 외교 상태만 반환한다', async () => {
    const world = await fixtureWorld('relations');
    await db.nation.create({
      data: { ...state.nations[0]!, worldId: world, id: 3, name: '제삼국', capitalCityKey: null },
    });
    await db.diplomacy.create({
      data: { worldId: world, nationA: 1, nationB: 2, state: 'NON_AGGRESSION', untilTick: 0 },
    });
    const result = await query('treaty.relations', { worldId: world });
    expect(result.status).toBe(200);
    expect(result.data.nations).toEqual([
      ...state.nations.map(({ id, name, color }) => ({ id, name, color })),
      { id: 3, name: '제삼국', color: state.nations[0]!.color },
    ]);
    expect(result.data.pairs).toEqual([
      { nationA: 1, nationB: 2, relation: 'NON_AGGRESSION', relationEndAt: { year: state.startYear, month: 1 } },
      { nationA: 1, nationB: 3, relation: 'NONE', relationEndAt: null },
      { nationA: 2, nationB: 3, relation: 'NONE', relationEndAt: null },
    ]);
    for (const user of users.slice(2)) {
      const publicView = await query('treaty.relations', { worldId: world }, user.cookie);
      expect(publicView.data.pairs).toEqual(
        result.data.pairs.map((pair) => ({ ...pair, relation: 'NONE', relationEndAt: null })),
      );
    }
    const other = await query('treaty.relations', { worldId: otherWorldId });
    expect(other.data.pairs).toEqual([{ nationA: 1, nationB: 2, relation: 'NONE', relationEndAt: null }]);
  });
  it('군주만 소속국의 NPC 국가 명령 후보와 점수를 본다', async () => {
    const id = await fixtureWorld('npc-nation-orders');
    const preset = JSON.parse(
      await readFile(new URL('../../../../resources/preset/regular.json', import.meta.url), 'utf8'),
    );
    await db.world.update({
      where: { id },
      data: { preset, runtimeOptions: { rules: { npc: { aggression: 0.5 } } } },
    });
    await db.general.update({
      where: { worldId_id: { worldId: id, id: 1 } },
      data: { officerLevel: 12 },
    });
    const ruler = (await query('nation.get', { worldId: id, nationId: 1 })).data;
    expect(ruler.npcPolicy?.aggression).toBe(0.5);
    expect(ruler.npcPolicy?.nationOrders).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'nation_rest', score: 0 })]),
    );
    expect(ruler.npcPolicy?.generalOrders).toEqual(
      expect.arrayContaining([expect.objectContaining({ key: 'rest', score: 0 })]),
    );
    expect((await query('nation.get', { worldId: id, nationId: 2 })).data).not.toHaveProperty('npcPolicy');
  });

  it('AC-INT-26 군주 등용 후보는 실제 명령 사전 검사와 같다', async () => {
    const world = await fixtureWorld('recruit');
    await db.general.update({
      where: { worldId_id: { worldId: world, id: 1 } },
      data: { officerLevel: 12 },
    });
    const candidate = state.generals[3]!,
      rival = state.generals[2]!;
    const result = await query('commands.recruitCandidates', { worldId: world });
    expect(result.status).toBe(200);
    // 다른 나라 장수는 소속국만 알려 주고 있는 도시는 숨긴다.
    expect(result.data).toEqual([
      {
        id: rival.id,
        name: rival.name,
        portraitId: rival.portraitId ?? null,
        isHuman: true,
        nationName: state.nations.find((nation) => nation.id === rival.nationId)!.name,
        cityKey: null,
        cityName: null,
      },
      {
        id: candidate.id,
        name: candidate.name,
        portraitId: candidate.portraitId ?? null,
        isHuman: true,
        nationName: null,
        cityKey: candidate.cityKey,
        cityName: state.cities[0]!.name,
      },
    ]);
    // 군주는 다른 나라에서도 고를 수 없다.
    const others = (await query('commands.recruitCandidates', { worldId: world }, users[2]!.cookie)).data as {
      id: number;
    }[];
    expect(others.map(({ id }) => id)).not.toContain(1);
    expect((await query('commands.recruitCandidates', { worldId: world }, users[3]!.cookie)).status).toBe(404);
    // 이미 국가에 있는 장수는 따라 임관할 상대가 없다.
    expect((await query('commands.joinCandidates', { worldId: world })).data).toEqual([]);
    expect((await query('commands.joinCandidates', { worldId: world }, users[3]!.cookie)).status).toBe(404);
  });
  it('AC-INT-26 장수 동향은 공개 평판 스냅샷을 같은 tick의 끝까지 조회한다', async () => {
    const world = await fixtureWorld('activity');
    await db.general.update({ where: { worldId_id: { worldId: world, id: 1 } }, data: { portraitId: 101 } });
    await db.reputationEvent.createMany({
      data: Array.from({ length: 31 }, (_, index) => ({
        worldId: world,
        generalId: index + 1,
        year: state.startYear,
        month: 1,
        kind: 'domestic',
        score: REPUTATION_POINTS.domestic,
        tick: 1,
        generalName: `공개 장수 ${index + 1}`,
      })),
    });
    await db.publicNationEvent.create({
      data: { worldId: world, sequence: 1, tick: 1, kind: 'found', text: '공개 국가 건국' },
    });
    const first = await query('records.activity', { worldId: world }, users[3]!.cookie);
    expect(first.status).toBe(200);
    expect(first.data.items.map((item) => (item.source === 'reputation' ? item.generalId : null))).toEqual(
      Array.from({ length: 30 }, (_, index) => 31 - index),
    );
    expect(first.data.items[0]).toEqual({
      id: expect.any(String),
      source: 'reputation',
      generalId: 31,
      portraitId: null,
      year: state.startYear,
      month: 1,
      kind: 'domestic',
      score: REPUTATION_POINTS.domestic,
      tick: 1,
      data: { name: '공개 장수 31', nation: null, city: null },
      text: '공개 장수 31 내정 목표를 채웠다.',
      parts: [
        { t: 'general', id: 31, name: '공개 장수 31' },
        { t: 'text', v: '' },
        { t: 'text', v: ' 내정 목표를 채웠다.' },
      ],
      partsVersion: 1,
    });
    const next = await query('records.activity', { worldId: world, cursor: first.data.nextCursor });
    expect(next.data.items).toEqual([
      expect.objectContaining({ source: 'reputation', generalId: 1, portraitId: 101 }),
      expect.objectContaining({ source: 'nation', kind: 'found', text: '공개 국가 건국', portraitId: null }),
    ]);
    expect(next.data.nextCursor).toBeNull();
    const news = await query('records.activity', { worldId: world, scope: 'world' });
    expect(news.data.items).toEqual([expect.objectContaining({ source: 'nation', kind: 'found' })]);
    await db.publicNationEvent.create({
      data: { worldId: world, tick: 3, sequence: 2, kind: 'enlist', text: '공개 장수 1 공개 국가 임관' },
    });
    const activity = await query('records.activity', { worldId: world }, users[3]!.cookie);
    expect(activity.data.items[0]).toMatchObject({ kind: 'enlist', text: '공개 장수 1 공개 국가 임관' });
    expect(
      (await query('records.activity', { worldId: world, period: { year: state.startYear, month: 1 } })).data,
    ).toEqual(activity.data);
    expect(
      (await query('records.activity', { worldId: world, period: { year: state.startYear, month: 2 } })).data,
    ).toEqual({ items: [], nextCursor: null });
    expect((await query('records.activity', { worldId: world, scope: 'world' })).data.items).toEqual(news.data.items);
    expect((await query('records.activity', { worldId: otherWorldId })).data.items).toEqual([]);
    expect((await query('records.activity', { worldId: world, cursor: '?' })).status).toBe(400);
    await db.reputationEvent.createMany({
      data: [1, 2].map((generalId) => ({
        worldId: world,
        generalId,
        year: state.startYear,
        month: 1,
        kind: 'victory',
        score: REPUTATION_POINTS.victory,
        tick: 2,
        generalName: `공개 장수 ${generalId}`,
        cityKey: state.cities[0]!.cityKey,
        cityName: state.cities[0]!.name,
      })),
    });
    await db.generalLog.createMany({
      data: [
        { generalId: 1, commandKey: 'join', kind: 'success', text: '국가 임관' },
        { generalId: 1, commandKey: 'personnel.appoint', kind: 'success', text: '참모 임명' },
        { generalId: 1, commandKey: 'join', kind: 'failure', text: '실패한 임관' },
        { generalId: 2, commandKey: 'personnel.appoint', kind: 'success', text: '다른 장수 임명' },
      ].map((row, index) => ({ ...row, worldId: world, tick: 3 + index })),
    });
    const biography = await query('records.activity', { worldId: world, scope: 'biography' });
    expect(biography.data.items).toEqual([
      expect.objectContaining({ source: 'milestone', kind: 'personnel.appoint', text: '참모 임명' }),
      expect.objectContaining({ source: 'milestone', kind: 'join', text: '국가 임관' }),
      expect.objectContaining({ source: 'reputation', kind: 'victory', generalId: 1, portraitId: 101 }),
    ]);
    expect((await query('records.activity', { worldId: world, scope: 'biography' }, users[3]!.cookie)).status).toBe(
      404,
    );
  });
  it('AC-INT-26 지도 장수 초상은 도시 주둔 공개 범위를 따른다', async () => {
    const world = await fixtureWorld('map-generals');
    await db.general.update({
      where: { worldId_id: { worldId: world, id: 1 } },
      data: { portraitId: 10001 },
    });
    const input = { worldId: world };
    const open = await query('world.map', input, users[3]!.cookie);
    expect(open.data.generals[0]).toEqual({
      id: 1,
      name: state.generals[0]!.name,
      cityKey: state.cities[0]!.cityKey,
      nationId: 1,
      portraitId: 10001,
      isHuman: true,
    });
    expect(open.data.generals[1]).toHaveProperty('isHuman', false);
    await db.world.update({ where: { id: world }, data: { fogOfWar: true } });
    const foreign = await query('world.map', input, users[3]!.cookie);
    expect(foreign.status).toBe(200);
    expect(foreign.data.generals).toEqual([]);
    expect((await query('world.map', input)).data.generals).toEqual(open.data.generals);
  });
  it('분쟁 도시는 여러 현존 국가의 공략 비율을 보여 준다', async () => {
    const world = await fixtureWorld('siege-shares');
    const cityKey = state.cities[0]!.cityKey;
    await db.city.update({
      where: { worldId_cityKey: { worldId: world, cityKey } },
      data: { conflict: { 1: 3, 2: 1, 999: 100 } },
    });
    expect((await query('world.map', { worldId: world })).data).toMatchObject({
      conflicts: [
        {
          cityKey,
          shares: [
            { id: 1, percent: 75 },
            { id: 2, percent: 25 },
          ],
        },
      ],
    });
  });
  it('AC-INT-26 도시 관직(공조) 임지에서 초상·사람 여부와 주재 상태를 읽는다', async () => {
    const world = await fixtureWorld('secretary');
    const cityKey = state.cities[0]!.cityKey;
    await db.world.update({
      where: { id: world },
      data: {
        officeEffects: {
          version: 1,
          secretary: true,
          minimumAbility: 65,
          tax: { 3: 10, 4: 10, 11: 5 },
          supplyLoss: { 5: 10, 6: 10, 7: 10, 8: 10, 9: 10, 10: 10 },
        },
      },
    });
    await db.general.update({
      where: { worldId_id: { worldId: world, id: 1 } },
      data: {
        officerLevel: 2,
        officerCityKey: cityKey,
        portraitId: 10001,
        activeFromYear: state.startYear,
        nationJoinedTick: 0,
      },
    });
    const result = await query('city.get', { worldId: world, cityKey });
    expect(result.status).toBe(200);
    expect(result.data).not.toHaveProperty('secretaryEnabled');
    expect(result.data.officers).toContainEqual({
      generalId: 1,
      name: state.generals[0]!.name,
      officerLevel: 2,
      portraitId: 10001,
      isHuman: true,
      resident: true,
      tenureYears: 1,
    });
  });
  it('summary는 서버 시계와 공개 기수 설정을 반환한다', async () => {
    expect(await query('world.summary', { worldId })).toEqual({
      status: 200,
      error: undefined,
      data: {
        fogOfWar: false,
        name: 'primary',
        status: 'RUNNING',
        startYear: state.startYear,
        clockMode: 'REALTIME',
        endYear: null,
        result: null,
        gameDate: { year: state.startYear, month: 1 },
        nowTick: 200,
        msPerTick: 6,
        turnTermMinutes: 1,
        truce: null,
        quota: { humans: 3, max: 500 },
        npcCount: 1,
        scenarioType: null,
        serverTime: new Date(now).toISOString(),
        engine: null,
        engineStale: true,
        protection: { war: null, founding: null },
        technologyEra: { level: 1, nextYear: state.startYear + 5, threshold: 1000 },
      },
    });
  });

  it('AC-INT-26 실제 엔진 신호와 초반 보호가 끝나는 날짜를 공개한다', async () => {
    const world = await fixtureWorld('progress');
    const preset = JSON.parse(
      await readFile(new URL('../../../../resources/preset/regular.json', import.meta.url), 'utf8'),
    );
    await db.world.update({
      where: { id: world },
      data: { preset: { ...preset, protection: { ...preset.protection, foundUntilMonths: 1, peaceMonths: 13 } } },
    });
    const heartbeatAt = new Date(now - 2_000);
    await db.engineHeartbeat.create({
      data: { worldId: world, at: heartbeatAt, lastTick: 150, lagMs: 500, lastError: '내부 상세' },
    });
    const active = await query('world.summary', { worldId: world });
    expect(active.status).toBe(200);
    expect(active.data.engine).toEqual({ heartbeatAt: heartbeatAt.toISOString(), lastTick: 150, lagMs: 500 });
    expect(active.data.engineStale).toBe(false);
    expect(active.data.protection).toEqual({
      founding: { remainingMonths: 1, endsAt: { year: state.startYear, month: 2 } },
      war: { remainingMonths: 13, endsAt: { year: state.startYear + 1, month: 2 } },
    });
    await db.world.update({ where: { id: world }, data: { clockTick: 10_000 } });
    await db.engineHeartbeat.update({ where: { worldId: world }, data: { lagMs: 300_001 } });
    const advanced = (await query('world.summary', { worldId: world })).data;
    expect(advanced.protection.founding).toBeNull();
    expect(advanced.engineStale).toBe(true);
  });

  it('다른 계정과 장수 없는 계정도 같은 공개 시작 연도를 읽는다', async () => {
    const expected = (await query('world.summary', { worldId })).data;
    for (const user of users.slice(1)) {
      const result = await query('world.summary', { worldId }, user.cookie);
      expect(result.status).toBe(200);
      expect(result.data).toEqual(expected);
      expect(result.data.startYear).toBe(state.startYear);
    }
  });

  it.each([120000, 135000])('종료 결과 연월과 저장 tick %i에도 시작 연도는 같다', async (clockTick) => {
    const endedWorldId = await fixtureWorld('ended-year');
    try {
      await db.world.update({
        where: { id: endedWorldId },
        data: { status: 'ENDED', startYear: 300, endYear: 300, clockTick, clockMode: 'ACCELERATED' },
      });
      await db.worldResult.create({
        data: {
          worldId: endedWorldId,
          reason: 'END_YEAR',
          endedYear: 300,
          endedMonth: 12,
          endedTick: 120000,
          endedSequence: 1,
          remainingNations: state.nations.length,
          finalStateHash: 'ended-fixture-hash',
          endedAt: new Date(now),
        },
      });
      const before = await db.world.findUniqueOrThrow({ where: { id: endedWorldId }, include: { result: true } });
      const expected: Results['world.summary'] = {
        name: 'ended-year',
        fogOfWar: false,
        status: 'ENDED',
        startYear: 300,
        gameDate: { year: 300, month: 12 },
        clockMode: 'ACCELERATED',
        endYear: 300,
        result: {
          reason: 'END_YEAR',
          year: 300,
          month: 12,
          winner: null,
          remainingNations: state.nations.length,
          endedAt: new Date(now).toISOString(),
        },
        nowTick: clockTick,
        msPerTick: 6,
        turnTermMinutes: 1,
        truce: null,
        quota: { humans: 3, max: 500 },
        npcCount: 1,
        scenarioType: null,
        serverTime: new Date(now).toISOString(),
        engine: null,
        engineStale: null,
        protection: { war: null, founding: null },
        technologyEra: { level: 1, nextYear: 305, threshold: 1000 },
      };
      for (const user of users) {
        const result = await query('world.summary', { worldId: endedWorldId }, user.cookie);
        expect(result).toEqual({ status: 200, error: undefined, data: expected });
      }
      await db.removedNation.create({
        data: {
          worldId: endedWorldId,
          nationId: 80,
          name: '소멸국',
          color: '#000000',
          removedSequence: 1,
          removedTick: 1,
        },
      });
      await db.yearbookNation.create({
        data: { worldId: endedWorldId, tick: 10000, nationId: 1, name: '월간 기록 국가', color: '#000000' },
      });
      await db.seasonGeneral.create({
        data: {
          worldId: endedWorldId,
          generalId: 80,
          name: '재야 장수',
          officerLevel: 0,
          dedication: 0,
          experience: 0,
          wins: 0,
          captures: 0,
        },
      });
      const season = await query('records.season', { worldId: endedWorldId });
      expect(season.status).toBe(200);
      expect(season.data.statistics).toEqual({
        final: { nations: state.nations.length, generals: 1 },
        peak: { nations: state.nations.length, affiliatedGenerals: state.nations.length + 1 },
        nationNames: ['소멸국', '월간 기록 국가'],
      });
      expect(await db.world.findUniqueOrThrow({ where: { id: endedWorldId }, include: { result: true } })).toEqual(
        before,
      );
      await db.yearbookSnapshot.update({
        where: { worldId_tick: { worldId: endedWorldId, tick: 10000 } },
        data: { activeGenerals: 12 },
      });
      const traits = {
        philosophies: [{ name: '법가', count: 1 }],
        personalities: [{ name: '의리', count: 2 }],
        specialties: [{ name: '농업', count: 1 }],
      };
      await db.worldResult.update({ where: { worldId: endedWorldId }, data: { traitDistribution: traits } });
      expect((await query('records.season', { worldId: endedWorldId })).data.statistics).toMatchObject({
        peak: { generals: 12 },
        traits,
      });
    } finally {
      await db.world.delete({ where: { id: endedWorldId } });
    }
  });

  it('종료 기수의 국가열전은 해당 국가의 공개 사건만 같은 tick에서 이어 읽는다', async () => {
    const world = await fixtureWorld('season-chronicle');
    const input = { worldId: world, scope: 'world', nationId: 1 } as const;
    const nation = (id: number) => {
      const { name, color } = state.nations.find((row) => row.id === id)!;
      return { id, name, color };
    };
    try {
      expect((await query('records.activity', input)).status).toBe(404);
      expect((await query('records.activity', { ...input, scope: 'all' })).status).toBe(400);
      await db.world.update({ where: { id: world }, data: { status: 'ENDED' } });
      await db.worldResult.create({
        data: {
          worldId: world,
          reason: 'END_YEAR',
          endedYear: state.startYear,
          endedMonth: 12,
          endedTick: 120000,
          endedSequence: 40,
          remainingNations: state.nations.length,
          finalStateHash: 'season-chronicle-fixture',
          endedAt: new Date(now),
        },
      });
      await db.publicNationEvent.createMany({
        data: [
          ...Array.from({ length: 31 }, (_, index) => ({
            worldId: world,
            tick: 1,
            sequence: index + 1,
            kind: 'enlist',
            text: `국가 1 공개 임관 ${index + 1}`,
            nations: [nation(1)],
          })),
          {
            worldId: world,
            tick: 2,
            sequence: 32,
            kind: 'declare',
            text: '공개 선전포고',
            nations: [nation(1), nation(2)],
          },
          { worldId: world, tick: 3, sequence: 33, kind: 'fall', text: '다른 국가 멸망', nations: [nation(2)] },
          { worldId: world, tick: 4, sequence: 34, kind: 'found', text: '이전 공개 사건' },
        ],
      });
      const first = await query('records.activity', input, users[3]!.cookie);
      expect(first.status).toBe(200);
      expect(first.data.items).toHaveLength(30);
      expect(first.data.items[0]).toMatchObject({ kind: 'declare', text: '공개 선전포고' });
      const last = await query('records.activity', { ...input, cursor: first.data.nextCursor });
      expect(last.data.items).toMatchObject([
        { kind: 'enlist', text: '국가 1 공개 임관 2' },
        { kind: 'enlist', text: '국가 1 공개 임관 1' },
      ]);
      expect(last.data.nextCursor).toBeNull();
      const other = await query('records.activity', { ...input, nationId: 2 });
      expect(other.data.items).toMatchObject([{ kind: 'fall' }, { kind: 'declare' }]);
    } finally {
      await db.world.delete({ where: { id: world } });
    }
  });

  it('전략 대기는 소속국에서만 공통과 명령별 가능 연월을 반환한다', async () => {
    const id = await fixtureWorld('strategy-status');
    try {
      const stored = (await db.world.findUniqueOrThrow({ where: { id } })).nationStrategyState as {
        version: 1;
        nations: Record<string, unknown>;
      };
      await db.world.update({
        where: { id },
        data: {
          status: 'PAUSED',
          clockTick: 20000,
          nationStrategyState: JSON.parse(
            JSON.stringify({
              ...stored,
              nations: { ...stored.nations, '1': { strategicUntil: 4, commands: { nation_mobilize: 6 } } },
            }),
          ),
        },
      });
      const own = await query('nation.get', { worldId: id, nationId: 1 });
      expect(own.status).toBe(200);
      expect(own.data.strategyStatus).toMatchObject({
        remainingMonths: 2,
        availableAt: { year: 191, month: 5 },
        commands: expect.arrayContaining([
          { key: 'nation_mobilize', name: '백성동원', remainingMonths: 4, availableAt: { year: 191, month: 7 } },
        ]),
      });
      const foreign = await query('nation.get', { worldId: id, nationId: 1 }, users[2]!.cookie);
      expect(foreign.status).toBe(200);
      expect(foreign.data).not.toHaveProperty('strategyStatus');
    } finally {
      await db.world.delete({ where: { id } });
    }
  });

  it('94도시 지도는 정렬한 공개 도시·국가·장수 정보만 반환한다', async () => {
    const result = await query('world.map', { worldId });
    expect(result.status).toBe(200);
    expect(result.data).toEqual({
      emperorCityKey: state.cities.find((city) => city.name === '낙양')?.cityKey ?? state.cities[0]!.cityKey,
      background: null,
      conflicts: [],
      cities: state.cities.map((city) => ({
        key: city.cityKey,
        name: city.name,
        region: city.region,
        regionName: cityRegionName(city.region, 'che'),
        level: city.level,
        state: 0,
        stateTerm: 0,
        parentCityKey: null,
        detached: false,
        ruin: null,
        x: city.x,
        y: city.y,
        nationId: city.nationId,
        supplied: city.supplied,
        links: city.connections,
      })),
      nations: state.nations.map(({ id, name, color, capitalCityKey, description }) => ({
        recruitmentBlocked: false,
        id,
        name,
        color,
        capitalCityKey,
        description,
      })),
      generals: state.generals.map(({ id, name, cityKey, nationId, portraitId }, index) => ({
        id,
        name,
        cityKey,
        nationId,
        portraitId: portraitId ?? null,
        isHuman: index !== 1,
      })),
    });
    expect(result.data.cities).toHaveLength(94);
    for (const city of result.data.cities)
      for (const key of city.links) {
        expect(result.data.cities.find((other) => other.key === key)?.links).toContain(city.key);
      }
    for (const user of users.slice(1))
      expect((await query('world.map', { worldId }, user.cookie)).data).toEqual(result.data);
  });

  it('home은 본인 상세·도시·국가·예턴5개·개인 로그10개와 정확한 다음 시각을 반환한다', async () => {
    const { status, data } = await query('home.get', { worldId });
    expect(status).toBe(200);
    expect(Object.keys(data).sort()).toEqual([
      'city',
      'general',
      'heritageBenefitsEnabled',
      'land',
      'nation',
      'nextTurnAt',
      'presence',
      'recentLogs',
      'refreshScore',
      'turnSchedule',
      'turnsPreview',
    ]);
    expect(data.general).toMatchObject({ id: 1, gold: 11001, rice: 12001, crew: 0, train: 41, atmos: 51 });
    expect(data.general.battleStats).toBeNull();
    expect(data.presence).toEqual({ nationIds: [], allies: [] });
    expect(data.city).toMatchObject({ population: state.cities[0]!.population });
    expect(data.nation).toMatchObject({
      id: 1,
      cityCount: 1,
      generalCount: 2,
      taxRate: 0.2,
      gold: state.nations[0]!.gold,
    });
    expect(data.nextTurnAt).toBe(new Date(anchor + 2400).toISOString());
    expect(data.turnSchedule).toEqual(
      Array.from({ length: 30 }, (_, slot) => new Date(anchor + 2400 + slot * 60_000).toISOString()),
    );
    expect(data.turnsPreview).toEqual(
      Array.from({ length: 5 }, (_, slot) => ({
        slot,
        commandKey: 'rest',
        args: { label: 'primary', slot },
        name: '휴식',
        explicit: true,
      })),
    );
    expect(data.recentLogs.map((log) => log.text)).toEqual(
      Array.from({ length: 10 }, (_, index) => `primary-actor-1-log-${35 - index}`),
    );
    expect((await query('home.get', { worldId }, users[1]!.cookie)).data.general).toMatchObject({ id: 3, gold: 11003 });
    expect((await query('home.get', { worldId: otherWorldId })).data.recentLogs[0]!.text).toBe('other-actor-1-log-35');
    for (const field of ['userId', 'worldId', 'affinity', 'turnRevision', 'email', 'passwordHash'])
      expect(data.general).not.toHaveProperty(field);
  });

  it('도시 공개 범위와 주둔 장수 상세는 별도로 검사한다', async () => {
    const input = { worldId, cityKey: state.cities[0]!.cityKey };
    const ally = (await query('city.get', input)).data;
    expect(ally).toMatchObject({ population: state.cities[0]!.population, wall: state.cities[0]!.wall });
    expect(ally.defense).toEqual({
      minimumTraining: 80,
      minimumMorale: 80,
      troops: 0,
      generals: [],
    });
    expect((await query('home.get', { worldId })).data.general.defense).toMatchObject({
      participating: false,
      troops: 0,
    });
    expect(ally.generals.slice(0, 2)).toMatchObject([
      { id: 1, gold: 11001 },
      { id: 2, gold: 11002 },
    ]);
    expect(ally.generals.slice(2)).toMatchObject(
      state.generals.slice(2).map(({ id, name, nationId, leadership, strength, intel, crew }) => ({
        id,
        name,
        nationId,
        isHuman: id !== 2,
        leadership,
        strength,
        intel,
        crew,
      })),
    );
    expect(ally.enemyCrew).toBe(state.generals[2]!.crew);
    expect(ally.generals[2]).not.toHaveProperty('gold');
    expect(ally.generals[2]).not.toHaveProperty('train');
    const resident = (await query('city.get', input, users[1]!.cookie)).data;
    expect(resident.defense).toBeUndefined();
    expect(resident).toHaveProperty('population');
    expect(resident.generals[0]).toMatchObject({
      id: 1,
      name: state.generals[0]!.name,
      nationId: 1,
      isHuman: true,
      leadership: state.generals[0]!.leadership,
      crew: state.generals[0]!.crew,
    });
    expect(resident.generals[0]).not.toHaveProperty('gold');
    for (const user of users) {
      const unseen = (await query('city.get', { worldId, cityKey: state.cities[2]!.cityKey }, user.cookie)).data;
      expect(unseen).toMatchObject({
        populationMax: state.cities[2]!.populationMax,
        defence: state.cities[2]!.defence,
        wall: state.cities[2]!.wall,
      });
      for (const field of ['population', 'agriculture', 'commerce', 'security', 'trust'])
        expect(unseen).not.toHaveProperty(field);
    }
    const spectator = (await query('city.get', input, users[3]!.cookie)).data;
    expect(spectator).not.toHaveProperty('population');
    expect(spectator.regionName).toBe(cityRegionName(state.cities[0]!.region, 'che'));
    expect(spectator.region).toBe(state.cities[0]!.region);
    expect(spectator.generals).toEqual(
      state.generals.map(({ id, name, nationId }) => ({ id, name, nationId, isHuman: id !== 2 })),
    );
  });

  it('적 국가·재야·미생성 계정은 국고·군량·세율·장수 상세를 받지 않는다', async () => {
    const enemy = (await query('nation.get', { worldId, nationId: 2 })).data;
    expect(Object.keys(enemy).sort()).toEqual([
      'cities',
      'cityCount',
      'color',
      'generalCount',
      'generals',
      'id',
      'name',
      'philosophy',
      'population',
      'populationMax',
      'rank',
      'restrictions',
      'wandering',
    ]);
    // 임관 제한만 공개하고 전쟁 제한과 기밀 기간은 소속국에만 보인다.
    expect(Object.keys(enemy.restrictions)).toEqual(['recruitmentBlocked']);
    expect(enemy).toMatchObject({
      philosophy: state.nations[1]!.philosophy,
      population: state.cities[1]!.population,
    });
    expect(enemy.generals).toMatchObject([
      {
        id: 3,
        name: state.generals[2]!.name,
        nationId: 2,
        isHuman: true,
        leadership: state.generals[2]!.leadership,
        age: state.generals[2]!.age,
      },
    ]);
    expect(enemy.generals[0]).not.toHaveProperty('crew');
    expect(enemy.cities[0]).toHaveProperty('wallMax', state.cities[1]!.wallMax);
    expect(enemy.cities[0]).not.toHaveProperty('wall');
    expect(enemy.cities).toHaveLength(1);
    for (const user of users.slice(1)) {
      const nation = (await query('nation.get', { worldId, nationId: 1 }, user.cookie)).data;
      for (const field of [
        'gold',
        'rice',
        'taxRate',
        'tech',
        'capitalCityKey',
        'financeEstimate',
        'salaryRate',
        'npcPolicy',
      ])
        expect(nation).not.toHaveProperty(field);
      expect(nation.generals).toMatchObject(
        state.generals.slice(0, 2).map(({ id, name, nationId, leadership }) => ({
          id,
          name,
          nationId,
          isHuman: id !== 2,
          leadership,
        })),
      );
      for (const general of nation.generals) {
        expect(general).not.toHaveProperty('crew');
        expect(general).not.toHaveProperty('gold');
      }
    }
    const own = (await query('nation.get', { worldId, nationId: 1 })).data;
    expect(own).toMatchObject({ gold: state.nations[0]!.gold, rice: state.nations[0]!.rice, taxRate: 0.2 });
    expect(own).toHaveProperty('financeEstimate.gold.month', 1);
    expect(own).toHaveProperty('financeEstimate.rice.month', 4);
    expect(own).toHaveProperty('financeEstimate.destination', 'city');
    expect(own.generals[1]).toMatchObject({ id: 2, gold: 11002, crew: 0 });
    expect(own.cities[0]).toHaveProperty('population', state.cities[0]!.population);
    expect(own.cities[0]).toHaveProperty('populationMax', state.cities[0]!.populationMax);
    expect(own.npcPolicy).toMatchObject({
      recruitTarget: 12500,
      trainingTarget: 90,
      moraleTarget: 90,
      rewardGoldTarget: 10000,
    });
    expect(own.npcPolicy).not.toHaveProperty('nationOrders');
    expect(own).toHaveProperty('salaryRate', 0.5);
    expect(own.cities[0]).toHaveProperty('incomeEstimate.gold', own.financeEstimate?.gold.gross);
    expect(own.cities[0]).toHaveProperty('incomeEstimate.rice', own.financeEstimate?.rice.gross);
    expect(enemy.cities[0]).not.toHaveProperty('incomeEstimate');
    const cityKey = own.cities[0]!.key;
    expect((await query('city.get', { worldId, cityKey })).data.incomeEstimate).toMatchObject({
      gold: { month: 1, amount: own.financeEstimate?.gold.gross },
      rice: { month: 4, amount: own.financeEstimate?.rice.gross },
    });
    expect((await query('city.get', { worldId, cityKey }, users[3]!.cookie)).data.incomeEstimate).toBeUndefined();
    const home = (await query('home.get', { worldId })).data;
    expect(home.nation).toMatchObject({
      population: own.population,
      populationMax: own.populationMax,
      salaryRate: own.salaryRate,
      financeEstimate: own.financeEstimate,
    });
    expect(home.general.salaryEstimate).toEqual({
      gold: own.financeEstimate?.gold.perGeneral,
      rice: own.financeEstimate?.rice.perGeneral,
    });
  });

  it('AC-M1-19 소유 도시를 자국에서만 지역과 규모 기준으로 정렬한다', async () => {
    const id = await fixtureWorld('nation-city-order');
    const keys = state.cities
      .slice(0, 4)
      .map((city) => city.cityKey)
      .sort((a, b) => a - b);
    const [first, second, third, fourth] = keys;
    try {
      await db.$transaction(
        [
          { region: 2, level: 9 },
          { region: 1, level: 4 },
          { region: 1, level: 7 },
          { region: 1, level: 7 },
        ].map((data, index) =>
          db.city.update({
            where: { worldId_cityKey: { worldId: id, cityKey: keys[index]! } },
            data: { ...data, nationId: 1, supplied: true },
          }),
        ),
      );
      const input = { worldId: id, nationId: 1 };
      const own = (await query('nation.get', input)).data.cities;
      const foreign = (await query('nation.get', input, users[1]!.cookie)).data.cities;
      expect(own.map((city) => city.key)).toEqual([third, fourth, second, first]);
      expect(foreign.map((city) => city.key)).toEqual(keys);
      expect(own.map((city) => ('region' in city ? city.region : null))).toEqual([1, 1, 1, 2]);
      expect(own.find((city) => city.key === first)).toHaveProperty('riceMarket.rate', expect.any(Number));
      for (const city of foreign) {
        expect(city).not.toHaveProperty('region');
        expect(city).not.toHaveProperty('riceMarket');
      }
    } finally {
      await db.world.delete({ where: { id } });
    }
  });

  it('재야 home은 국가 null·본인 상세만 반환하고 없는 예턴을 휴식5개로 채운다', async () => {
    const { data } = await query('home.get', { worldId }, users[2]!.cookie);
    expect(data.nation).toBeNull();
    expect(data.general).not.toHaveProperty('salaryEstimate');
    expect(data.general).toMatchObject({ id: 4, nationId: null, gold: 11004 });
    expect(data.turnsPreview).toEqual(
      Array.from({ length: 5 }, (_, slot) => ({ slot, commandKey: 'rest', args: {}, name: '휴식', explicit: false })),
    );
    expect((await query('records.nation', { worldId }, users[2]!.cookie)).data).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it.each(['PREOPEN', 'PAUSED', 'ENDED'] as const)(
    '%s는 다음 턴 시각을 만들지 않고 저장 tick만 읽는다',
    async (status) => {
      try {
        await db.world.update({ where: { id: worldId }, data: { status, clockTick: 12345 } });
        expect((await query('home.get', { worldId })).data.nextTurnAt).toBeNull();
        expect((await query('world.summary', { worldId })).data).toMatchObject({
          status,
          startYear: state.startYear,
          nowTick: 12345,
          gameDate: { year: state.startYear, month: 2 },
        });
      } finally {
        await db.world.update({ where: { id: worldId }, data: { status: 'RUNNING', clockTick: 100 } });
      }
    },
  );

  it.each(['records.general', 'records.nation', 'records.world'] as const)(
    '%s는 최신순 30개와 마지막 tick cursor로 중복 없이 끝까지 읽는다',
    async (route) => {
      const first = (await query(route, { worldId })).data;
      expect(first.items.map((row) => row.tick)).toEqual(
        Array.from({ length: 30 }, (_, index) => (35 - index) * 10_000),
      );
      if (route === 'records.general')
        expect(Buffer.from(first.nextCursor!, 'base64url').toString('utf8')).toMatch(/^\[60000,"[1-9]\d*"\]$/);
      else expect(first.nextCursor).toBe('60000');
      const second = (await query(route, { worldId, cursor: first.nextCursor })).data;
      expect(second.items.map((row) => row.tick)).toEqual(
        route === 'records.general' ? [50000, 40000, 30000, 20000, 10000, 0] : [50000, 40000, 30000, 20000, 10000],
      );
      expect(second.nextCursor).toBeNull();
      expect((await query(route, { worldId, cursor: '0' })).data).toEqual({ items: [], nextCursor: null });
      expect(new Set([...first.items, ...second.items].map((row) => row.tick)).size).toBe(
        route === 'records.general' ? 36 : 35,
      );
      const exactPage = (await query(route, { worldId, cursor: '310000' })).data;
      expect(exactPage.items).toHaveLength(30);
      if (route === 'records.general') {
        expect(exactPage.nextCursor).not.toBeNull();
        expect(
          (await query(route, { worldId, cursor: exactPage.nextCursor })).data.items.map((row) => row.tick),
        ).toEqual([0]);
      } else expect(exactPage.nextCursor).toBeNull();
    },
  );

  it('사건이 붙은 월간 요약은 허용 필드만 반환하고 사건 전용 국가는 빈 페이지다', async () => {
    const own = await query('records.nation', { worldId });
    expect(own.status).toBe(200);
    expect(own.data.items[0]).toEqual({
      tick: 350000,
      nationId: 1,
      cities: 1,
      generals: 2,
      gold: 77001,
      rice: 88001,
    });
    const eventWorld = await fixtureWorld('event-only');
    try {
      await db.nationHistory.deleteMany({ where: { worldId: eventWorld, tick: { gte: 10000, lte: 350000 } } });
      for (const cookie of [users[0]!.cookie, users[1]!.cookie, users[2]!.cookie]) {
        expect(await query('records.nation', { worldId: eventWorld }, cookie)).toEqual({
          status: 200,
          error: undefined,
          data: { items: [], nextCursor: null },
        });
      }
    } finally {
      await db.world.delete({ where: { id: eventWorld } });
    }
  });

  it('국가 사건은 같은 국가 문장만 반환하고 빈 행을 건너뛴다', async () => {
    await db.nationHistory.create({ data: { worldId, nationId: 1, tick: 500000, data: { events: [], gold: 999999 } } });
    try {
      const first = await query('records.nationEvents', { worldId });
      await authzCase('records.nationEvents', 'success', async () => {
        expect(first.status).toBe(200);
        expect(first.data.items).toHaveLength(30);
        expect(first.data.items[0]).toMatchObject({ tick: 400039, text: 'primary-nation-1-event-400039' });
      })();
      const second = await query('records.nationEvents', { worldId, cursor: first.data.nextCursor });
      expect(second.data.items[0]?.tick).toBe(400009);
      await authzCase('records.nationEvents', 'otherUser', async () => {
        const other = await query('records.nationEvents', { worldId }, users[1]!.cookie);
        expect(other.data.items[0]?.text).toBe('primary-nation-2-event-400039');
        expect(other.data.items.map(({ text }) => text)).not.toContain('primary-nation-1-event-400039');
      })();
      expect((await query('records.nationEvents', { worldId }, users[2]!.cookie)).data).toEqual({
        items: [],
        nextCursor: null,
      });
    } finally {
      await db.nationHistory.delete({ where: { worldId_tick_nationId: { worldId, tick: 500000, nationId: 1 } } });
    }
  });

  it('로그는 세션 장수·국가·월드 경계를 지키고 공개 연감은 국력·자원·해시를 빼낸다', async () => {
    for (const [index, id] of [
      [0, 1],
      [1, 3],
      [2, 4],
    ] as const) {
      const result = await query('records.general', { worldId }, users[index]!.cookie);
      expect(result.data.items.every((row) => row.text.startsWith(`primary-actor-${id}-`))).toBe(true);
      expect(typeof result.data.items[0]!.id).toBe('string');
    }
    const own = (await query('records.nation', { worldId })).data;
    expect(own.items.every((row) => row.nationId === 1 && row.gold === 77001 && row.rice === 88001)).toBe(true);
    const enemy = (await query('records.nation', { worldId }, users[1]!.cookie)).data;
    expect(enemy.items.every((row) => row.nationId === 2 && row.gold === 77002)).toBe(true);
    const publicRecords = (await query('records.world', { worldId }, users[3]!.cookie)).data;
    expect(publicRecords.items[0]).toEqual({
      tick: 350000,
      year: 193,
      month: 11,
      nations: [
        { nationId: 1, cities: 1, generals: 2 },
        { nationId: 2, cities: 1, generals: 1 },
      ],
      cities: state.cities.map(({ cityKey, nationId }) => ({ cityKey, nationId })),
    });
    expect(JSON.stringify(publicRecords)).not.toMatch(/gold|rice|power|stateHash|private/);
    const home = (await query('home.get', { worldId })).data;
    expect(home.recentLogs).toEqual((await query('records.general', { worldId })).data.items.slice(0, 10));
    const first = home.recentLogs[0]!;
    const stored = await db.generalLog.findUniqueOrThrow({ where: { id: BigInt(first.id) } });
    expect(first.createdAt).toBe(stored.createdAt.toISOString());
  });

  it('전투 기록은 세션 장수의 보고서만 같은 턴에서도 빠짐없이 이어 읽는다', async () => {
    const ownReports = Array.from({ length: 31 }, (_, index) => ({
      worldId,
      tick: 10000,
      attackerId: index + 1,
      generalId: 1,
      text: `내 전투 ${index + 1}`,
      ...(index === 30 ? { phases: [{ kind: 'volley', attackerLoss: 0, defenderLoss: 18 }] } : {}),
    }));
    await db.battleLog.createMany({
      data: [
        ...ownReports,
        { worldId, tick: 10000, attackerId: 1, generalId: 3, text: '다른 장수 보고서' },
        { worldId: otherWorldId, tick: 10000, attackerId: 1, generalId: 1, text: '다른 월드 보고서' },
      ],
    });
    try {
      const first = (await query('records.battles', { worldId })).data;
      expect(first.items[0]?.phases).toEqual([{ kind: 'volley', attackerLoss: 0, defenderLoss: 18 }]);
      expect(first.items.map((row) => row.attackerId)).toEqual(
        ownReports
          .slice(1)
          .reverse()
          .map((row) => row.attackerId),
      );
      expect(first.nextCursor).toBeTruthy();
      const second = (await query('records.battles', { worldId, cursor: first.nextCursor })).data;
      expect(second.items).toMatchObject([{ attackerId: 1, text: '내 전투 1' }]);
      expect(second.nextCursor).toBeNull();
      expect((await query('records.battles', { worldId, generalId: 3 })).status).toBe(400);
      expect((await query('records.battles', { worldId }, users[3]!.cookie)).status).toBe(404);
    } finally {
      await db.battleLog.deleteMany({ where: { worldId: { in: [worldId, otherWorldId] }, tick: 10000 } });
    }
  });

  it('무인증·위조·만료 세션은 모든 조회에서 401이다', async () => {
    const session = newSession(now);
    await db.session.create({ data: { id: session.id, userId: users[0]!.id, expiresAt: new Date(now) } });
    for (const cookie of [null, 'sid=invalid', `sid=${session.token}`])
      for (const route of routes) {
        const result = await query(route, routeInput(route), cookie);
        expect([result.status, result.error, result.data]).toEqual([401, 'UNAUTHORIZED', undefined]);
      }
  });

  it('제재·탈퇴는 기존 세션으로도 모든 조회를 거부한다', async () => {
    try {
      for (const status of ['SANCTIONED', 'WITHDRAWN'] as const) {
        await db.user.update({ where: { id: users[0]!.id }, data: { status } });
        for (const route of routes) {
          const result = await query(route, routeInput(route));
          expect([result.status, result.error, result.data]).toEqual([401, 'UNAUTHORIZED', undefined]);
        }
      }
    } finally {
      await db.user.update({ where: { id: users[0]!.id }, data: { status: 'ACTIVE' } });
    }
  });

  it('타인·국가·사용자 ID를 추가해 권한을 고르거나 잘못된 입력을 넣으면 400이다', async () => {
    for (const route of routes) {
      for (const extra of [{ userId: users[1]!.id }, { generalId: 3 }, { actorId: 3 }, { limit: 100 }]) {
        expect((await query(route, { ...routeInput(route), ...extra })).status).toBe(400);
      }
      for (const input of [
        null,
        [],
        {},
        { ...routeInput(route), worldId: 'not-uuid' },
        { ...routeInput(route), worldId: 12 },
      ]) {
        expect((await query(route, input)).error).toBe('BAD_REQUEST');
      }
      expect((await query(route, routeInput(route), users[0]!.cookie, 'POST')).status).toBe(405);
    }
    for (const cursor of ['', '-1', '01', '1.5', '2147483648', '1e3', 1, null, {}, '9'.repeat(1000)]) {
      for (const route of ['records.general', 'records.nation', 'records.world'] as const)
        expect((await query(route, { worldId, cursor })).status).toBe(400);
    }
    for (const key of [0, -1, 1.5, '1', 2147483648, null]) {
      expect((await query('city.get', { worldId, cityKey: key })).status).toBe(400);
      expect((await query('nation.get', { worldId, nationId: key })).status).toBe(400);
    }
    expect((await query('records.general', { worldId, nationId: 2 })).status).toBe(400);
  });

  it('없는 월드·도시·국가와 미생성 장수는 404다', async () => {
    const missing = randomUUID();
    for (const route of routes) expect((await query(route, routeInput(route, missing))).status).toBe(404);
    expect((await query('city.get', { worldId, cityKey: 2147483647 })).status).toBe(404);
    expect((await query('nation.get', { worldId, nationId: 2147483647 })).status).toBe(404);
    for (const route of ['home.get', 'records.general', 'records.nation'] as const) {
      expect((await query(route, { worldId }, users[3]!.cookie)).status).toBe(404);
    }
  });

  it('커서 앞에 새 로그가 끼어도 다음 페이지와 개인 범위가 바뀌지 않는다', async () => {
    const first = (await query('records.general', { worldId })).data;
    try {
      await db.generalLog.create({
        data: { worldId, generalId: 1, tick: 999999, commandKey: 'rest', kind: 'success', text: 'new-personal-log' },
      });
      expect(
        (await query('records.general', { worldId, cursor: first.nextCursor })).data.items.map((row) => row.tick),
      ).toEqual([50000, 40000, 30000, 20000, 10000, 0]);
      expect((await query('records.general', { worldId, cursor: '0' })).data).toEqual({ items: [], nextCursor: null });
    } finally {
      await db.generalLog.deleteMany({ where: { worldId, generalId: 1, tick: 999999 } });
    }
  });

  it('조회 전후 게임 상태·예턴·기록·InputEvent는 같다', async () => {
    const snapshot = async () =>
      Promise.all([
        db.world.findMany({ orderBy: { id: 'asc' } }),
        db.city.findMany({ orderBy: [{ worldId: 'asc' }, { cityKey: 'asc' }] }),
        db.nation.findMany({ orderBy: [{ worldId: 'asc' }, { id: 'asc' }] }),
        db.general.findMany({ orderBy: [{ worldId: 'asc' }, { id: 'asc' }] }),
        db.generalTurn.findMany({ orderBy: [{ worldId: 'asc' }, { generalId: 'asc' }, { slot: 'asc' }] }),
        db.generalLog.findMany({ orderBy: { id: 'asc' } }),
        db.inputEvent.findMany({ orderBy: { id: 'asc' } }),
        db.nationHistory.findMany({ orderBy: [{ worldId: 'asc' }, { nationId: 'asc' }, { tick: 'asc' }] }),
        db.yearbookSnapshot.findMany({ orderBy: [{ worldId: 'asc' }, { tick: 'asc' }] }),
      ]);
    const before = await snapshot();
    for (const route of routes) expect((await query(route, routeInput(route))).status).toBe(200);
    expect(await snapshot()).toEqual(before);
  });

  it('94도시 지도의 실제 TCP 요청 시간을 환경과 함께 측정한다', async () => {
    for (let index = 0; index < 3; index++) await query('world.map', { worldId });
    const samples: number[] = [];
    for (let index = 0; index < 20; index++) {
      const start = performance.now();
      expect((await query('world.map', { worldId })).data.cities).toHaveLength(94);
      samples.push(performance.now() - start);
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const version = await db.$queryRaw<Array<{ version: string }>>`SELECT version()`;
    console.info(
      'T1-12 map performance',
      JSON.stringify({
        transport: 'loopback TCP fetch + cookie auth + RepeatableRead + PostgreSQL + JSON parse',
        cities: 94,
        warmup: 3,
        samplesMs: samples,
        medianMs: sorted[10],
        p95Ms: sorted[18],
        minMs: sorted[0],
        target: 'one warm request < 50ms; median and individual samples reported',
        node: process.version,
        platform: platform(),
        release: release(),
        arch: arch(),
        cpu: cpus()[0]?.model,
        database: version[0]!.version,
      }),
    );
    expect(samples[0]).toBeLessThan(50);
    expect(sorted[10]).toBeLessThan(50);
  });
});
