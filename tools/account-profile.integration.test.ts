import { randomUUID } from 'node:crypto';
import { deflateSync, crc32 } from 'node:zlib';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb } from '../packages/db/src/index';
import { buildServer } from '../apps/server/src/server';
import { newSession } from '../apps/server/src/auth/session';
import { authzCase } from '../apps/server/src/authz/case';
import { categories } from '../apps/server/src/authz/coverage';
import { deleteTestUsers } from '../apps/engine/test/deleteTestUsers';
import { testDatabaseUrl } from './test-database';

// AC-INT-32-6: 계정 별명, 초상 올리기와 지우기, 관리자 차단을 실제 HTTP와 PostgreSQL로 잇는다.
if (!process.env.TEST_DATABASE_URL) throw Error('전용 테스트 DB가 필요합니다.');
const db = createDb(testDatabaseUrl({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL }).href);
const now = Date.now();
const userIds: string[] = [];
const app = await buildServer({ db, now: () => now, logging: false });
let base: string;
type User = { id: string; cookie: string };
const QUERIES = ['admin.portrait.list', 'account.get'];

async function rpc(route: string, input: unknown, user?: User) {
  const mutation = !QUERIES.includes(route);
  const encoded = JSON.stringify(input);
  const query = encoded === undefined ? '' : `?input=${encodeURIComponent(encoded)}`;
  const response = await fetch(`${base}/trpc/${route}${mutation ? '' : query}`, {
    method: mutation ? 'POST' : 'GET',
    headers: {
      origin: 'http://127.0.0.1:5173',
      ...(user ? { cookie: user.cookie } : {}),
      ...(mutation ? { 'content-type': 'application/json' } : {}),
    },
    ...(mutation ? { body: encoded } : {}),
  });
  type Envelope = { result?: { data: Record<string, unknown> }; error?: { message: string } };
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
/** 한 칸짜리 그림이다. */
function png(): string {
  const chunk = (type: string, body: Buffer) => {
    const data = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(data));
    return Buffer.concat([size, data, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(1, 0);
  head.writeUInt32BE(1, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const magic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const pixels = deflateSync(Buffer.from([0, 200, 30, 30]));
  return Buffer.concat([magic, chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]).toString(
    'base64',
  );
}

beforeAll(async () => {
  base = await app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  try {
    await app.close();
    await db.sanction.deleteMany({ where: { userId: { in: userIds } } });
    await deleteTestUsers(db, userIds);
  } finally {
    await db.$disconnect();
  }
});

const ROUTES = [
  'account.setNickname',
  'account.removePortrait',
  'admin.portrait.list',
  'admin.portrait.manage',
] as const;
for (const route of ROUTES)
  for (const category of categories)
    it(
      `${route} ${category}`,
      authzCase(route, category, async () => {
        const forAdmin = route.startsWith('admin.');
        const owner = await user(forAdmin ? 'ADMIN' : 'USER');
        const target = forAdmin ? await user() : owner;
        await db.accountPortrait.create({ data: { userId: target.id, png: new Uint8Array([1]) } });
        const caller = category === 'unauthenticated' ? undefined : category === 'otherUser' ? await user() : owner;
        if (category === 'sanctioned')
          await db.sanction.create({
            data: { userId: owner.id, worldId: null, createdBy: owner.id, reason: '권한 검증' },
          });
        const payload: Record<(typeof ROUTES)[number], object> = {
          'account.setNickname': { expectedUserId: owner.id, nickname: `별${target.id.slice(0, 6)}` },
          'account.removePortrait': { expectedUserId: owner.id },
          'admin.portrait.list': { before: null, blocked: false },
          'admin.portrait.manage': { expectedUserId: owner.id, userId: target.id, action: 'block', reason: '검증' },
        };
        const input = { ...payload[route], ...(category === 'invalidInput' ? { unknown: true } : {}) };
        const result = await rpc(route, input, caller);
        const expected =
          category === 'success'
            ? 200
            : category === 'invalidInput'
              ? 400
              : category === 'otherUser' && forAdmin
                ? 403
                : 401;
        expect(result.status, `${route} ${category}: ${JSON.stringify(result.error)}`).toBe(expected);
        if (route === 'admin.portrait.list' || expected === 200) return;
        expect(await db.accountPortrait.count({ where: { userId: target.id } })).toBe(1);
        expect((await db.user.findUniqueOrThrow({ where: { id: target.id } })).nickname).toBeNull();
        expect(await db.portraitBlock.count({ where: { userId: target.id } })).toBe(0);
      }),
      60_000,
    );

it('AC-INT-32-6 별명은 겹치지 않고, 막힌 계정은 초상을 다시 올리지 못한다', async () => {
  const [first, second, admin] = [await user(), await user(), await user('ADMIN')];
  const nickname = `Ab${first.id.slice(0, 6)}`;
  expect((await rpc('account.setNickname', { expectedUserId: first.id, nickname }, first)).status).toBe(200);
  const same = { expectedUserId: second.id, nickname: nickname.toUpperCase() };
  expect((await rpc('account.setNickname', same, second)).status).toBe(409);
  for (const bad of ['가', '공 백', '운영자님', '<b>별명</b>'])
    expect((await rpc('account.setNickname', { ...same, nickname: bad }, second)).status).toBe(400);

  // 그림이 아닌 파일과 뒤에 다른 자료를 붙인 파일은 받지 않는다.
  const upload = (value: string) => rpc('account.setPortrait', { expectedUserId: first.id, png: value }, first);
  expect((await upload(Buffer.from('<svg onload=alert(1)>'.repeat(4)).toString('base64'))).status).toBe(400);
  const appended = Buffer.concat([Buffer.from(png(), 'base64'), Buffer.from('PK\u0003\u0004')]).toString('base64');
  expect((await upload(appended)).status).toBe(400);
  const { portraitId } = (await upload(png())).data as { portraitId: number };
  const view = (viewer: User) =>
    fetch(`${base}/trpc/player-portrait/${portraitId}`, { headers: { cookie: viewer.cookie } });
  expect((await view(first)).headers.get('content-type')).toBe('image/png');
  expect((await view(second)).status).toBe(404);
  expect((await view(admin)).status).toBe(200);

  const manage = (action: string) =>
    rpc('admin.portrait.manage', { expectedUserId: admin.id, userId: first.id, action, reason: '남의 얼굴' }, admin);
  expect((await manage('block')).data).toEqual({ changed: true });
  expect((await manage('block')).data).toEqual({ changed: false });
  expect((await view(first)).status).toBe(404);
  expect(await upload(png())).toMatchObject({ status: 403, error: { message: expect.stringContaining('남의 얼굴') } });
  expect((await rpc('account.get', undefined, first)).data).toMatchObject({
    nickname,
    portraitId: null,
    portraitBlocked: '남의 얼굴',
  });
  expect((await rpc('admin.portrait.list', { before: null, blocked: true }, admin)).data).toMatchObject({
    rows: expect.arrayContaining([expect.objectContaining({ userId: first.id, nickname })]),
  });
  expect((await manage('unblock')).data).toEqual({ changed: true });
  expect((await upload(png())).status).toBe(200);
  expect((await rpc('account.removePortrait', { expectedUserId: first.id }, first)).status).toBe(200);
  expect(
    await db.auditLog.count({ where: { targetId: first.id, action: { in: ['portrait.block', 'portrait.unblock'] } } }),
  ).toBe(2);
}, 60_000);
