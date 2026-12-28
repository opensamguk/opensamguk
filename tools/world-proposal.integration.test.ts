import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { processWorldCreateRequest } from '../apps/engine/src/admin/createRequests';
import { accountHttp, expectStatus, type TestUser } from './fixtures/accountHttp';
import { initializeIntegrationResources } from './integration-resources';

// AC-INT-32-6: 사용자의 월드 신청, 추천, 결정, 실제 월드 생성을 잇는다.
const http = accountHttp();
const { db, query, mutate } = http;
type Option = { id: string; startYear: number; presets: { key: string; turnTermMinutes: number }[] };
let option: Option;
const resetPolicy = () =>
  db.worldProposalPolicy.update({
    where: { id: 'default' },
    data: { enabled: true, lifetimeDays: 7, endorsementThreshold: null, updatedBy: null },
  });

beforeAll(async () => {
  await initializeIntegrationResources(db);
  await http.start();
  const options = await query('worldProposal.options', undefined, await http.user());
  option = (options.data as unknown as Option[])[0]!;
});
afterEach(async () => {
  await db.worldProposal.deleteMany({ where: { status: 'PENDING' } });
  await resetPolicy();
});
afterAll(() => http.stop());

const draft = (name = '새 기수') => ({
  profileId: option.id,
  presetKey: option.presets[0]!.key,
  name,
  turnTermMinutes: option.presets[0]!.turnTermMinutes,
  endYear: option.startYear + 10,
});
async function propose(user: TestUser, name?: string): Promise<string> {
  const reply = await mutate('worldProposal.create', draft(name), user);
  expectStatus(reply, 200, '신청');
  return reply.data!.id as unknown as string;
}
const saved = (id: string) => db.worldProposal.findUniqueOrThrow({ where: { id }, include: { createRequest: true } });
const endorse = (id: string, user: TestUser) => mutate('worldProposal.act', { id, action: 'endorse' }, user);

it('AC-INT-32-6 관리자가 받아들이면 실제 월드가 열리고, 새 월드 알림이 한 번 들어간다', async () => {
  const [owner, admin] = [await http.user(), await http.user('ADMIN')];
  const id = await propose(owner);
  expect(await propose(owner)).toBe(id);
  expectStatus(await mutate('worldProposal.create', draft('다른 이름'), owner), 409, '두 번째 신청');
  const listener = await db.webPushSubscription.create({
    data: {
      userId: owner.id,
      sessionId: (await db.session.findFirstOrThrow({ where: { userId: owner.id } })).id,
      endpoint: `https://push.example/${randomUUID()}`,
      p256dh: 'p',
      auth: 'a',
    },
  });
  await db.webPushPreference.create({ data: { userId: owner.id, events: ['world.opened'] } });

  const accept = { id, action: 'accept', reason: '' };
  expectStatus(await mutate('admin.worldProposal.decide', accept, admin), 200, '승인');
  expectStatus(await mutate('admin.worldProposal.decide', accept, admin), 409, '두 번 승인');
  expect((await saved(id)).createRequest).toMatchObject({ requestedBy: admin.id, status: 'PENDING' });
  const signal = new AbortController().signal;
  while ((await saved(id)).createRequest!.status === 'PENDING')
    expect(await processWorldCreateRequest(db, signal)).toBe(true);
  const { createRequest } = await saved(id);
  expect(createRequest).toMatchObject({ status: 'DONE' });
  http.worldIds.push(createRequest!.worldId!);
  expect(await db.world.findUniqueOrThrow({ where: { id: createRequest!.worldId! } })).toMatchObject({
    name: '새 기수',
  });
  expect(await db.webPushDelivery.findMany({ where: { subscriptionId: listener.id } })).toMatchObject([
    { event: 'world.opened', payload: { worldName: '새 기수' } },
  ]);
  const list = await query('worldProposal.list', { before: null }, await http.user());
  expect(list.data!.results).toContainEqual(
    expect.objectContaining({
      id,
      status: 'RESERVED',
      mine: false,
      creation: { status: 'DONE', worldId: createRequest!.worldId },
    }),
  );
}, 120_000);

it('AC-INT-32-6 정한 수만큼 추천이 모이면 저절로 받아들이고, 제재된 계정의 추천은 세지 않는다', async () => {
  const [owner, admin] = [await http.user(), await http.user('ADMIN')];
  const id = await propose(owner);
  expectStatus(await endorse(id, owner), 400, '내 신청 추천');
  const [a, b, c] = [await http.user(), await http.user(), await http.user()];
  await endorse(id, a);
  await endorse(id, a);
  await endorse(id, b);
  await db.user.update({ where: { id: b.id }, data: { status: 'SANCTIONED' } });
  expect((await saved(id)).status).toBe('PENDING');
  const policy = { enabled: true, lifetimeDays: 7, endorsementThreshold: 2 };
  expectStatus(await mutate('admin.worldProposal.setPolicy', policy, admin), 200, '기준');
  expect((await saved(id)).status).toBe('PENDING');
  await endorse(id, c);
  expect(await saved(id)).toMatchObject({ status: 'RESERVED', decidedBy: admin.id });
}, 60_000);

it('AC-INT-32-6 거두기, 거절, 기한, 접수 중지를 지킨다', async () => {
  const [owner, admin] = [await http.user(), await http.user('ADMIN')];
  const first = await propose(owner);
  const withdraw = { id: first, action: 'withdraw' };
  expectStatus(await mutate('worldProposal.act', withdraw, admin), 403, '남의 신청 거두기');
  expectStatus(await mutate('worldProposal.act', withdraw, owner), 200, '거두기');
  expectStatus(await endorse(first, admin), 409, '거둔 신청 추천');

  const second = await propose(owner);
  const reject = { id: second, action: 'reject', reason: '' };
  expectStatus(await mutate('admin.worldProposal.decide', reject, admin), 400, '사유 없는 거절');
  expectStatus(await mutate('admin.worldProposal.decide', { ...reject, reason: '겹치는 기수' }, admin), 200, '거절');
  const mine = await query('worldProposal.list', { before: null }, owner);
  expect(mine.data!.results).toContainEqual(expect.objectContaining({ id: second, reason: '겹치는 기수' }));

  const third = await propose(owner);
  await db.worldProposal.update({ where: { id: third }, data: { expiresAt: new Date(Date.now() - 1000) } });
  expectStatus(
    await mutate('admin.worldProposal.decide', { id: third, action: 'accept', reason: '' }, admin),
    409,
    '기한',
  );
  const closed = { enabled: false, lifetimeDays: 7, endorsementThreshold: null };
  expectStatus(await mutate('admin.worldProposal.setPolicy', closed, admin), 200, '접수 중지');
  expectStatus(await mutate('worldProposal.create', draft(), owner), 409, '중지 뒤 신청');
  expectStatus(
    await mutate('worldProposal.create', { ...draft(), mapKey: 'integration' }, owner),
    400,
    '자원을 직접 정하기',
  );
}, 60_000);

it('AC-INT-32-6 받아들인 신청이 많아도 기다리는 신청은 모두 보이고, 결과는 쪽으로 넘긴다', async () => {
  const owner = await http.user();
  const id = await propose(owner);
  const model = await saved(id);
  const at = new Date();
  await db.worldProposal.createMany({
    data: Array.from({ length: 45 }, () => ({
      requestedBy: owner.id,
      profileId: model.profileId,
      scenarioTitle: model.scenarioTitle,
      input: model.input as object,
      status: 'REJECTED' as const,
      expiresAt: at,
      createdAt: new Date(at.getTime() + 60_000),
      decidedAt: at,
    })),
  });
  type Row = { id: string; status: string; mine: boolean };
  type Page = { rows: Row[]; results: Row[]; nextResult: { at: string; id: string } | null };
  const results: Row[] = [];
  let before: Page['nextResult'] = null;
  do {
    const page: Page = (await query('worldProposal.list', { before }, owner)).data as unknown as Page;
    // 신청한 사람은 어느 쪽에서든 자기 신청을 찾아 거둘 수 있다.
    expect(page.rows).toContainEqual(expect.objectContaining({ id, status: 'PENDING', mine: true }));
    expect(page.results.length).toBeLessThanOrEqual(20);
    results.push(...page.results);
    before = page.nextResult;
  } while (before);
  expect(new Set(results.map((row) => row.id)).size).toBe(results.length);
  expect(results.filter((row) => row.status === 'REJECTED' && row.mine)).toHaveLength(45);
}, 60_000);

const ROUTES = [
  'worldProposal.list',
  'worldProposal.options',
  'worldProposal.create',
  'worldProposal.act',
  'admin.worldProposal.decide',
  'admin.worldProposal.setPolicy',
] as const;
for (const route of ROUTES)
  http.authz(route, async (category) => {
    const forAdmin = route.startsWith('admin.');
    const [proposer, owner] = [await http.user(), await http.user(forAdmin ? 'ADMIN' : 'USER')];
    const target = route === 'worldProposal.act' ? owner : proposer;
    const id = route === 'worldProposal.create' ? '' : await propose(target);
    const inputs: Record<(typeof ROUTES)[number], object | undefined> = {
      'worldProposal.list': { before: null },
      'worldProposal.options': undefined,
      'worldProposal.create': draft(),
      'worldProposal.act': { id, action: 'withdraw' },
      'admin.worldProposal.decide': { id, action: 'reject', reason: '검증' },
      'admin.worldProposal.setPolicy': { enabled: false, lifetimeDays: 1, endorsementThreshold: null },
    };
    // 대상이 없는 절차에서 다른 사람 갈래는 남의 계정 번호를 끼워 넣는 요청이다.
    const injects = category === 'otherUser' && !forAdmin && route !== 'worldProposal.act';
    const input = category === 'invalidInput' || injects ? { ...inputs[route], userId: proposer.id } : inputs[route];
    const caller = await http.caller(category, owner);
    const rows = () => db.worldProposal.findMany({ orderBy: { id: 'asc' } });
    const before = await rows();
    const read = route.endsWith('.list') || route.endsWith('.options');
    const reply = await (read ? query : mutate)(route, input, caller);
    const other = injects ? 400 : 403;
    const expected = { success: 200, unauthenticated: 401, sanctioned: 401, otherUser: other, invalidInput: 400 };
    expectStatus(reply, expected[category], `${route} ${category}`);
    if (category === 'success' && route === 'worldProposal.create') {
      const made = (await rows()).filter((row) => !before.some(({ id }) => id === row.id));
      expect(made).toMatchObject([{ id: reply.data!.id, requestedBy: owner.id, status: 'PENDING' }]);
    }
    if (category === 'success') return;
    // 거절된 요청은 신청 줄을 새로 만들지도, 있던 줄을 바꾸지도 않는다.
    expect(await rows()).toEqual(before);
    if (read) return;
    expect((await db.worldProposalPolicy.findUniqueOrThrow({ where: { id: 'default' } })).enabled).toBe(true);
  });
