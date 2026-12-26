import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { saveInitialWorld } from '../../apps/engine/src/world/persistence';
import { deleteTestUsers } from '../../apps/engine/test/deleteTestUsers';
import { newSession } from '../../apps/server/src/auth/session';
import { authzCase } from '../../apps/server/src/authz/case';
import { categories, type Category } from '../../apps/server/src/authz/coverage';
import { buildServer } from '../../apps/server/src/server';
import { createDb } from '../../packages/db/src/index';
import { providedRuleData } from '../../packages/rules/src/index';
import { contestInitial } from '../../packages/rules/test/contestFixture';
import { testDatabaseUrl } from '../test-database';
import { recruitmentFixtureData } from './recruitment';

// 계정 기능(INT-32)의 통합 시험이 함께 쓰는 실제 서버, 계정, 작은 월드다.
export type TestUser = { id: string; cookie: string };
type Data = Record<string, unknown> & { [key: number]: Record<string, unknown> };
type Envelope = { result?: { data: Data }; error?: { message: string; data: { code: string } } };

export function accountHttp() {
  if (!process.env.TEST_DATABASE_URL) throw Error('전용 테스트 DB가 필요합니다.');
  const db = createDb(testDatabaseUrl({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL }).href);
  const now = Date.now();
  const userIds: string[] = [];
  const worldIds: string[] = [];
  let app: Awaited<ReturnType<typeof buildServer>>;
  let base = '';

  async function call(method: 'GET' | 'POST', route: string, input: unknown, user?: TestUser) {
    const body = JSON.stringify(input);
    const query = method === 'GET' && body !== undefined ? `?input=${encodeURIComponent(body)}` : '';
    const response = await fetch(`${base}/trpc/${route}${query}`, {
      method,
      headers: {
        origin: 'http://127.0.0.1:5173',
        ...(user ? { cookie: user.cookie } : {}),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body } : {}),
    });
    const payload = (await response.json()) as Envelope | Envelope[];
    const reply = Array.isArray(payload) ? payload[0]! : payload;
    return { status: response.status, data: reply.result?.data, error: reply.error };
  }
  const http = {
    db,
    now,
    worldIds,
    query: (route: string, input?: unknown, user?: TestUser) => call('GET', route, input, user),
    mutate: (route: string, input: unknown, user?: TestUser) => call('POST', route, input, user),
    file: (path: string, user?: TestUser) => fetch(`${base}${path}`, { headers: user ? { cookie: user.cookie } : {} }),
    async start(options: Partial<Parameters<typeof buildServer>[0]> = {}) {
      app = await buildServer({ db, now: () => now, logging: false, ...options });
      base = await app.listen({ host: '127.0.0.1', port: 0 });
    },
    async stop() {
      try {
        await app?.close();
        await db.sanction.deleteMany({ where: { userId: { in: userIds } } });
        await db.worldProposal.deleteMany({ where: { requestedBy: { in: userIds } } });
        await db.worldCreateRequest.deleteMany({ where: { requestedBy: { in: userIds } } });
        await db.world.deleteMany({ where: { id: { in: worldIds } } });
        await deleteTestUsers(db, userIds);
      } finally {
        await db.$disconnect();
      }
    },
    async user(role: 'USER' | 'ADMIN' = 'USER'): Promise<TestUser> {
      const id = randomUUID();
      userIds.push(id);
      await db.user.create({ data: { id, email: `${id}@example.invalid`, passwordHash: 'not-a-login-hash', role } });
      const session = newSession(now);
      await db.session.create({ data: { id: session.id, userId: id, expiresAt: session.expiresAt } });
      return { id, cookie: `sid=${session.token}` };
    },
    ban: (user: TestUser) =>
      db.sanction.create({ data: { userId: user.id, worldId: null, createdBy: user.id, reason: '권한 검증' } }),
    /** 장수 여섯이 있는 작은 월드다. 장수의 주인은 시험이 정한다. */
    async world(owners: Record<number, TestUser> = {}): Promise<string> {
      const initial = contestInitial(6);
      initial.seed = `account-pg-${randomUUID()}`;
      for (const general of initial.generals) general.nextTurnTick = 1_000_000_000;
      const { worldId } = await saveInitialWorld(db, initial, {
        name: '계정 기능 검증',
        turnTermMinutes: 60,
        endYear: null,
        replayFormat: 3,
        exactFeatureData: true,
        featureData: { ...providedRuleData(initial, 60), ...recruitmentFixtureData(initial) },
      });
      worldIds.push(worldId);
      for (const [id, owner] of Object.entries(owners))
        await db.general.update({ where: { worldId_id: { worldId, id: Number(id) } }, data: { userId: owner.id } });
      return worldId;
    },
    /** 절차마다 권한 시험 다섯을 단다. body는 갈래에 맞는 부르는 사람과 기대 상태를 받는다. */
    authz(route: string, body: (category: Category) => Promise<void>) {
      for (const category of categories)
        it(
          `${route} ${category}`,
          authzCase(route, category, () => body(category)),
          60_000,
        );
    },
    /** 갈래에 맞는 세션을 고른다. 다른 사람 갈래는 새 계정이다. */
    async caller(category: Category, owner: TestUser): Promise<TestUser | undefined> {
      if (category === 'unauthenticated') return undefined;
      if (category === 'sanctioned') await http.ban(owner);
      return category === 'otherUser' ? http.user() : owner;
    },
  };
  return http;
}

export function expectStatus(reply: { status: number; error?: unknown }, status: number, label: string) {
  expect(reply.status, `${label}: ${JSON.stringify(reply.error)}`).toBe(status);
}

/** 한 칸짜리 진짜 PNG를 base64로 만든다. */
export function tinyPng(red = 200): string {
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
  const pixels = deflateSync(Buffer.from([0, red, 30, 30]));
  const parts = [magic, chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))];
  return Buffer.concat(parts).toString('base64');
}
