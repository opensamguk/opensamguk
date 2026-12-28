import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createServerDb } from '../apps/server/src/db';
import { newSession } from '../apps/server/src/auth/session';
import { buildServer } from '../apps/server/src/server';
import { commandInitial } from '../packages/rules/test/commandFixture';
import { saveFixtureWorld as saveInitialWorld } from '../e2e/worldFixture';

// 비밀번호 해시는 바쁜 기계에서 한 번에 5초도 걸린다. 여기서는 DB 잠금만 보므로 대조를 건너뛴다.
vi.mock('../apps/server/src/auth/password', async (original) => ({
  ...(await original<typeof import('../apps/server/src/auth/password')>()),
  verifyPassword: vi.fn().mockResolvedValue(true),
}));

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('전용 테스트 DB가 필요합니다.');
// 운영 서버와 같은 트랜잭션 제한을 쓰는 연결이다. 제한이 다르면 이 시험은 뜻이 없다.
const db = createServerDb(url);
const app = await buildServer({ db, logging: false });
const password = randomUUID();
const worlds: string[] = [],
  users: string[] = [];
const slots = Array.from({ length: 30 }, () => null);
type Actor = { id: string; email: string; cookie: string };
type Saved = { ok: boolean; revision: number; reason?: string };
type Notice = { revision: number; body: string };

beforeAll(() => app.ready());
afterEach(async () => {
  await db.world.deleteMany({ where: { id: { in: worlds.splice(0) } } });
  await db.user.deleteMany({ where: { id: { in: users.splice(0) } } });
});
afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

async function actor(): Promise<Actor> {
  const email = `${randomUUID()}@example.test`;
  const row = await db.user.create({
    data: { email, passwordHash: 'fixture-only', emailVerifiedAt: new Date() },
  });
  users.push(row.id);
  const session = newSession(Date.now());
  await db.session.create({ data: { id: session.id, userId: row.id, expiresAt: session.expiresAt } });
  return { id: row.id, email, cookie: `sid=${session.token}` };
}
async function call<T = unknown>(path: string, input: unknown, who?: Actor, mutation = true) {
  const encoded = JSON.stringify(input) as string | undefined;
  const response = await app.inject({
    method: mutation ? 'POST' : 'GET',
    url: `/trpc/${path}${mutation || encoded === undefined ? '' : `?input=${encodeURIComponent(encoded)}`}`,
    headers: {
      origin: 'http://127.0.0.1:5173',
      ...(who ? { cookie: who.cookie } : {}),
      ...(mutation ? { 'content-type': 'application/json' } : {}),
    },
    ...(mutation ? { payload: encoded! } : {}),
  });
  const body = response.json() as { result?: { data: T }; error?: { data: { code: string } } };
  return { status: response.statusCode, data: body.result?.data as T, code: body.error?.data.code };
}
async function fixture() {
  const ruler = await actor(),
    officer = await actor();
  const initial = commandInitial();
  initial.generals[0]!.userId = ruler.id;
  initial.generals[1]!.userId = officer.id;
  const { worldId } = await saveInitialWorld(db, initial, {
    name: `INT-31 저장 ${randomUUID().slice(0, 8)}`,
    turnTermMinutes: 60,
    endYear: null,
    replayFormat: 3,
  });
  worlds.push(worldId);
  await db.world.update({
    where: { id: worldId },
    data: { status: 'RUNNING', clockAnchorAt: new Date(), startedAt: new Date() },
  });
  // 장수를 맡는 입력이 이미 예턴 판을 올렸다.
  const { turnRevision: revision } = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId, id: 1 } } });
  return { worldId, ruler, officer, revision };
}
// 엔진의 긴 턴처럼 World 행을 잡는다. 잡은 뒤에 돌아오고, release를 부르거나 25초가 지나면 푼다.
async function holdWorld(worldId: string) {
  let locked!: () => void, release!: () => void;
  const ready = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const done = db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "World" WHERE id = ${worldId} FOR UPDATE`;
      locked();
      await Promise.race([released, delay(25_000, undefined, { ref: false })]);
    },
    { timeout: 30_000 },
  );
  await Promise.race([ready, done]);
  return { done, release };
}

it('AC-INT-31-2 7초 넘는 턴이 월드를 잡고 있어도 예턴, 서신, 방침 저장이 끝나고 로그인은 기다리지 않는다', async () => {
  const f = await fixture();
  const hold = await holdWorld(f.worldId);
  let released = false;
  const done = hold.done.then(() => {
    released = true;
  });
  const saves = Promise.all([
    call<Saved>('turns.set', { worldId: f.worldId, revision: f.revision, slots, requestId: randomUUID() }, f.ruler),
    call('message.send', { worldId: f.worldId, scope: 'NATION', body: '기다린 서신' }, f.ruler),
    call('general.setPolicy', { worldId: f.worldId, policy: 'none' }, f.officer),
  ]);
  // 걸린 시간은 기계마다 다르므로 재지 않고, 로그인이 끝난 뒤에야 월드를 푼다.
  // 로그인이 월드를 기다리면 25초 뒤 저절로 풀린 다음에 끝나므로 released로 드러난다.
  const [login] = await Promise.all([call('auth.login', { email: f.ruler.email, password }), delay(7000)]);
  const waited = released;
  hold.release();
  await done;
  const [turns, message, policy] = await saves;
  expect(login.status).toBe(200);
  expect(waited).toBe(false);
  expect([turns.status, message.status, policy.status]).toEqual([200, 200, 200]);
  expect(turns.data).toMatchObject({ ok: true, revision: f.revision + 1 });
  // 활동 기록은 월드가 풀린 뒤 이어진다.
  await expect
    .poll(() => db.inputEvent.count({ where: { worldId: f.worldId, userId: f.ruler.id, kind: 'general.active' } }), {
      timeout: 5000,
    })
    .toBe(1);
}, 60_000);

it('AC-INT-31-2 같은 예턴 요청을 동시에, 그리고 나중에 다시 보내도 한 번만 적용한다', async () => {
  const f = await fixture();
  const edit = { worldId: f.worldId, revision: f.revision, requestId: randomUUID(), op: { shift: 1 } };
  const both = await Promise.all([call<Saved>('turns.edit', edit, f.ruler), call<Saved>('turns.edit', edit, f.ruler)]);
  expect(both.map((row) => row.data)).toEqual([both[0]!.data, both[0]!.data]);
  expect(both[0]!.data).toMatchObject({ ok: true, revision: f.revision + 1 });
  const next = await call<Saved>('turns.set', { worldId: f.worldId, revision: f.revision + 1, slots }, f.ruler);
  expect(next.data).toMatchObject({ ok: true, revision: f.revision + 2 });
  // 그 뒤에 저장한 값을 옛 요청이 되돌리지 않는다.
  expect((await call<Saved>('turns.edit', edit, f.ruler)).data).toEqual(next.data);
  expect(await db.inputEvent.count({ where: { worldId: f.worldId, kind: 'turns.set' } })).toBe(2);
});

it('AC-INT-31-2 같은 국가 예턴 요청도 한 번만 적용한다', async () => {
  const f = await fixture();
  const general = await db.general.findUniqueOrThrow({ where: { worldId_id: { worldId: f.worldId, id: 1 } } });
  const office = await db.nationOffice.findFirstOrThrow({
    where: { worldId: f.worldId, nationId: general.nationId!, officerLevel: general.officerLevel },
  });
  const edit = {
    worldId: f.worldId,
    office: { nationId: office.nationId, officerLevel: office.officerLevel, tenure: office.tenure },
    revision: office.turnRevision,
    requestId: randomUUID(),
    op: { shift: 1 },
  };
  const both = await Promise.all([
    call<Saved>('nationTurns.edit', edit, f.ruler),
    call<Saved>('nationTurns.edit', edit, f.ruler),
  ]);
  expect(both.map((row) => row.data.ok)).toEqual([true, true]);
  expect(both.map((row) => row.data.revision)).toEqual([office.turnRevision + 1, office.turnRevision + 1]);
});

it('AC-INT-31-2 같은 서신 요청을 동시에 보내도 한 통만 남고 다른 내용에는 그 번호를 쓰지 못한다', async () => {
  const f = await fixture();
  const letter = { worldId: f.worldId, scope: 'PRIVATE', toGeneralId: 2, body: '한 통', requestId: randomUUID() };
  const both = await Promise.all([call('message.send', letter, f.ruler), call('message.send', letter, f.ruler)]);
  expect(both.map((row) => row.status)).toEqual([200, 200]);
  expect(both[1]!.data).toEqual(both[0]!.data);
  expect((await call('message.send', { ...letter, body: '다른 글' }, f.ruler)).code).toBe('CONFLICT');
  expect(await db.message.count({ where: { worldId: f.worldId } })).toBe(1);
  // 다른 사람이 같은 번호를 써도 남의 서신을 받지 않는다.
  const other = await call('message.send', { ...letter, toGeneralId: 1 }, f.officer);
  expect(other.status).toBe(200);
  expect(await db.message.count({ where: { worldId: f.worldId } })).toBe(2);
});

it('AC-INT-31-2 두 사람이 같은 판의 공지를 동시에 고치면 하나만 저장하고 하나는 충돌을 알린다', async () => {
  const f = await fixture();
  const bodies = ['첫 사람의 공지', '둘째 창의 공지'];
  const both = await Promise.all(
    bodies.map((body) => call<Notice>('notice.nation.set', { worldId: f.worldId, revision: 0, body }, f.ruler)),
  );
  expect(both.map((row) => row.status).sort()).toEqual([200, 409]);
  const winner = both.find((row) => row.status === 200)!;
  const now = await call<Notice>('notice.nation.get', { worldId: f.worldId }, f.ruler, false);
  expect(now.data).toMatchObject({ revision: 1, body: winner.data.body });
  const again = await call<Notice>(
    'notice.nation.set',
    { worldId: f.worldId, revision: 1, body: '이어 쓴 공지' },
    f.ruler,
  );
  expect(again.data).toMatchObject({ revision: 2, body: '이어 쓴 공지' });
});

it('AC-INT-31-2 자료가 깨진 월드가 있어도 로비에 나머지 월드가 나온다', async () => {
  const good = await fixture(),
    bad = await fixture();
  await db.world.update({ where: { id: bad.worldId }, data: { preset: { name: '', broken: 'private-marker' } } });
  const listed = await call<{ id: string; status: string }[]>('lobby.worlds', undefined, good.ruler, false);
  expect(listed.status).toBe(200);
  expect(listed.data.find((row) => row.id === good.worldId)!.status).toBe('RUNNING');
  expect(listed.data.find((row) => row.id === bad.worldId)!.status).toBe('UNKNOWN');
  expect(JSON.stringify(listed.data)).not.toContain('private-marker');
});
