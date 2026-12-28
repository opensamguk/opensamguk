import { randomUUID } from 'node:crypto';
import { deflateSync, crc32 } from 'node:zlib';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb } from '../packages/db/src/index';
import { buildServer } from '../apps/server/src/server';
import { newSession } from '../apps/server/src/auth/session';
import { OPERATOR_CONTACT } from '../apps/server/src/legal/documents';
import { verifyPassword } from '../apps/server/src/auth/password';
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
const QUERIES = ['admin.portrait.list', 'account.get', 'account.passwordHelp'];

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
  'admin.user.issuePasswordResetLink',
] as const;
for (const route of ROUTES)
  for (const category of categories)
    it(
      `${route} ${category}`,
      authzCase(route, category, async () => {
        const forAdmin = route.startsWith('admin.');
        const owner = await user(forAdmin ? 'ADMIN' : 'USER');
        const target = forAdmin ? await user() : owner;
        const { id } = await db.accountPortrait.create({ data: { userId: target.id, png: new Uint8Array([1]) } });
        const caller = category === 'unauthenticated' ? undefined : category === 'otherUser' ? await user() : owner;
        if (category === 'sanctioned')
          await db.sanction.create({
            data: { userId: owner.id, worldId: null, createdBy: owner.id, reason: '권한 검증' },
          });
        const payload: Record<(typeof ROUTES)[number], object> = {
          'account.setNickname': { expectedUserId: owner.id, nickname: `별${target.id.slice(0, 6)}` },
          'account.removePortrait': { expectedUserId: owner.id },
          'admin.portrait.list': { before: null, blocked: false, blockedBefore: null },
          'admin.portrait.manage': {
            expectedUserId: owner.id,
            userId: target.id,
            action: 'block',
            reason: '검증',
            portrait: { id, revision: 1 },
            deleteBoardImages: false,
          },
          'admin.user.issuePasswordResetLink': { expectedUserId: owner.id, userId: target.id, reason: '검증' },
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
        expect(await db.accountToken.count({ where: { userId: target.id } })).toBe(0);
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

  // 대소문자만 다른 별명을 여럿이 같은 때에 정해도 한 사람만 갖는다.
  const crowd = await Promise.all(Array.from({ length: 6 }, () => user()));
  const wanted = `cd${first.id.slice(0, 6)}`;
  const replies = await Promise.all(
    crowd.map((person, index) => {
      const spelled = index % 2 ? wanted.toUpperCase() : wanted;
      return rpc('account.setNickname', { expectedUserId: person.id, nickname: spelled }, person);
    }),
  );
  expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409, 409, 409, 409, 409]);
  expect(replies.find((reply) => reply.status === 409)!.error!.message).toBe('이미 쓰는 별명입니다.');
  expect(await db.user.count({ where: { nickname: { equals: wanted, mode: 'insensitive' } } })).toBe(1);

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

  // 관리자가 목록을 읽은 뒤 새로 올린 초상은 보지 않은 그림이라 지우지 않는다.
  const seen = { id: portraitId, revision: 1 };
  expect((await upload(png())).data).toEqual({ portraitId });
  const common = { expectedUserId: admin.id, userId: first.id, reason: '남의 얼굴' };
  const manage = (action: 'block' | 'unblock', portrait: object | null = { id: portraitId, revision: 2 }) =>
    rpc(
      'admin.portrait.manage',
      { ...common, action, ...(action === 'block' ? { portrait, deleteBoardImages: false } : {}) },
      admin,
    );
  expect((await manage('block', seen)).status).toBe(409);
  expect((await manage('block', null)).status).toBe(409);
  expect((await rpc('admin.portrait.manage', { ...common, action: 'reset', portrait: seen }, admin)).status).toBe(409);
  expect((await view(first)).status).toBe(200);
  expect((await manage('block')).data).toEqual({ changed: true });
  expect((await manage('block')).data).toEqual({ changed: false });
  expect((await view(first)).status).toBe(404);
  expect(await upload(png())).toMatchObject({ status: 403, error: { message: expect.stringContaining('남의 얼굴') } });
  expect((await rpc('account.get', undefined, first)).data).toMatchObject({
    nickname,
    portraitId: null,
    portraitBlocked: '남의 얼굴',
  });
  expect(
    (await rpc('admin.portrait.list', { before: null, blocked: true, blockedBefore: null }, admin)).data,
  ).toMatchObject({
    rows: expect.arrayContaining([expect.objectContaining({ userId: first.id, nickname })]),
  });
  expect((await manage('unblock')).data).toEqual({ changed: true });
  expect((await upload(png())).status).toBe(200);
  expect((await rpc('account.removePortrait', { expectedUserId: first.id }, first)).status).toBe(200);
  expect(
    await db.auditLog.count({ where: { targetId: first.id, action: { in: ['portrait.block', 'portrait.unblock'] } } }),
  ).toBe(2);
}, 60_000);

it('AC-INT-32-6 막은 계정이 한 쪽을 넘어도 모두 찾아 풀 수 있다', async () => {
  const admin = await user('ADMIN');
  const targets = await Promise.all(Array.from({ length: 30 }, () => user()));
  const block = { expectedUserId: admin.id, reason: '검증', action: 'block', portrait: null, deleteBoardImages: false };
  for (const { id: userId } of targets)
    expect((await rpc('admin.portrait.manage', { ...block, userId }, admin)).data).toEqual({ changed: true });
  // 같은 때에 막은 계정도 빠지거나 겹치지 않는다.
  await db.portraitBlock.updateMany({
    where: { userId: { in: targets.map((row) => row.id) } },
    data: { createdAt: new Date('2030-01-01T00:00:00.000Z') },
  });
  type Page = {
    rows: { userId: string }[];
    nextBlocked: { at: string; userId: string } | null;
  };
  const seen: Page['rows'] = [];
  let blockedBefore: Page['nextBlocked'] = null;
  do {
    const page = (await rpc('admin.portrait.list', { before: null, blocked: true, blockedBefore }, admin)).data as Page;
    expect(page.rows.length).toBeLessThanOrEqual(24);
    seen.push(...page.rows);
    blockedBefore = page.nextBlocked;
  } while (blockedBefore);
  expect(new Set(seen.map((row) => row.userId)).size).toBe(seen.length);
  expect(seen.map((row) => row.userId)).toEqual(expect.arrayContaining(targets.map((row) => row.id)));
}, 60_000);

for (const category of ['success', 'unauthenticated', 'sanctioned', 'invalidInput'] as const)
  it(
    `account.passwordHelp ${category}`,
    authzCase('account.passwordHelp', category, async () => {
      const caller = await user();
      if (category === 'sanctioned') await db.user.update({ where: { id: caller.id }, data: { status: 'SANCTIONED' } });
      const result = await rpc(
        'account.passwordHelp',
        category === 'invalidInput' ? { userId: caller.id } : undefined,
        category === 'unauthenticated' ? undefined : caller,
      );
      expect(result.status).toBe(category === 'invalidInput' ? 400 : 200);
      if (category !== 'invalidInput') expect(result.data).toEqual({ byMail: false, contact: OPERATOR_CONTACT });
    }),
  );

it('D-130 운영자가 만든 링크로 비밀번호를 한 번만 새로 정하고 링크는 기록에 남지 않는다', async () => {
  const admin = await user('ADMIN');
  const owner = await user();
  const other = await user();
  const make = (userId: string, expectedUserId = admin.id) =>
    rpc('admin.user.issuePasswordResetLink', { expectedUserId, userId, reason: '가입한 주소에서 온 요청' }, admin);
  expect((await make(owner.id, other.id)).status).toBe(401);
  expect((await make(randomUUID())).status).toBe(404);
  await db.user.update({ where: { id: other.id }, data: { status: 'WITHDRAWN' } });
  expect((await make(other.id)).status).toBe(409);

  const links = [(await make(owner.id)).data!, (await make(owner.id)).data!].map(({ link, expiresAt }) => {
    const url = new URL(String(link));
    expect(url.origin + url.pathname).toBe('http://127.0.0.1:5173/reset-password');
    expect(Date.parse(String(expiresAt)) - now).toBe(30 * 60_000);
    return url.hash.slice('#token='.length);
  });
  const reset = (token: string) => rpc('account.resetPassword', { token, password: 'new-password-by-link' });
  // 새 링크를 만들면 앞 링크는 못 쓴다.
  expect((await reset(links[0]!)).status).toBe(400);
  expect((await reset(links[1]!)).status).toBe(200);
  expect((await reset(links[1]!)).status).toBe(400);
  const { passwordHash } = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
  expect(await verifyPassword(passwordHash, 'new-password-by-link')).toBe(true);
  expect(await db.session.count({ where: { userId: owner.id } })).toBe(0);

  const audits = await db.auditLog.findMany({ where: { targetId: { in: [owner.id, other.id] } } });
  expect(audits.map(({ action, actorUserId, reason }) => ({ action, actorUserId, reason }))).toEqual(
    Array(2).fill({ action: 'user.passwordResetLink', actorUserId: admin.id, reason: '가입한 주소에서 온 요청' }),
  );
  for (const token of links)
    expect(JSON.stringify(audits, (_, v) => (typeof v === 'bigint' ? `${v}` : v))).not.toContain(token);
});
