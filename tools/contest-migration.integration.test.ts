import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { commandInitial } from '../packages/rules/test/commandFixture';
import { ciGreenDatabaseName, testDatabaseUrl } from './test-database';
import { confirmDisconnectedDatabase } from './test-db-close';

type Row = Record<string, unknown>;
type PgClient = {
  connect(): Promise<void>;
  query(sql: string, args?: unknown[]): Promise<{ rows: Row[] }>;
  end(): Promise<void>;
};
const requireDb = createRequire(new URL('../packages/db/package.json', import.meta.url));
const { Client } = createRequire(requireDb.resolve('@prisma/adapter-pg'))('pg') as {
  Client: new (options: { connectionString: string }) => PgClient;
};
const directory = new URL('../packages/db/prisma/migrations/', import.meta.url);
const marker = '20270201000000_contest_v1';
const unique = '20270202000000_unique_auction_v1';

it('AC-INT-32-4 migration은 이미 있는 월드를 바꾸지 않고 새 상태와 기록의 모양을 지킨다', async () => {
  if (!process.env.TEST_DATABASE_URL) throw Error('전용 테스트 DB가 필요합니다.');
  const target = testDatabaseUrl({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL });
  const adminUrl = new URL(target);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname)) throw Error('loopback 전용 DB를 확인하세요.');
  const name = ciGreenDatabaseName(`opensamguk_ci_green_${randomUUID().replaceAll('-', '').slice(0, 20)}_test`);
  target.pathname = `/${name}`;
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.href });
  const client = new Client({ connectionString: target.href });
  await admin.connect();
  let oid: string | undefined;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    oid = (await admin.query('SELECT oid::text AS oid FROM pg_database WHERE datname=$1', [name])).rows[0]!
      .oid as string;
    await client.connect();
    const names = (await readdir(directory)).filter((entry) => /^\d{14}_/.test(entry)).sort();
    expect(names).toContain(marker);
    const apply = async (entry: string) =>
      client.query(await readFile(new URL(`${entry}/migration.sql`, directory), 'utf8'));
    for (const entry of names.filter((entry) => entry < marker)) await apply(entry);
    // 다른 기능의 상태까지 채운 월드는 통합 시험이 만든다. 여기서는 이 시험 DB에서만 그 검사를 풀고 이 표만 본다.
    const others = await client.query(
      `SELECT conname FROM pg_constraint WHERE conrelid = '"World"'::regclass AND conname LIKE 'World\\_%\\_rules\\_check'`,
    );
    for (const row of others.rows) await client.query(`ALTER TABLE "World" DROP CONSTRAINT "${String(row.conname)}"`);
    const initial = commandInitial();
    const insert = (id: string, format: number) =>
      client.query(
        'INSERT INTO "World" (id,name,"scenarioKey","mapKey","unitSetKey",seed,"startYear","turnTermMinutes","initialStateHash","statRules","unitSet","replayFormat") VALUES ($1,$1,$2,$3,$4,$5,$6,60,$7,$8,$9,$10)',
        [
          id,
          initial.scenarioKey,
          initial.mapKey,
          initial.unitSetKey,
          initial.seed,
          initial.startYear,
          'legacy-state-hash',
          initial.statRules,
          initial.unitSet,
          format,
        ],
      );
    await insert('contest-legacy', 1);
    await insert('contest-current', 3);
    const before = (await client.query('SELECT * FROM "World"')).rows;
    await apply(marker);
    const after = (await client.query('SELECT * FROM "World"')).rows;
    expect(after).toEqual(before.map((row) => ({ ...row, contestState: null })));

    const state = JSON.stringify({ version: 1, tournament: {}, nationBetting: {}, auction: {} });
    const save = (id: string, value: string) =>
      client.query('UPDATE "World" SET "contestState"=$1::jsonb WHERE id=$2', [value, id]);
    await expect(save('contest-legacy', state)).rejects.toThrow('World_contestState_check');
    await expect(save('contest-current', '{"version":1,"tournament":{}}')).rejects.toThrow('World_contestState_check');
    await save('contest-current', state);

    const record = (kind: string, number: number) =>
      client.query(
        'INSERT INTO "ContestRecord" ("worldId",kind,number,tick,sequence,data) VALUES ($1,$2,$3,10000,1,$4::jsonb)',
        ['contest-legacy', kind, number, '{}'],
      );
    await record('betting', 1);
    await record('auction', 1);
    await expect(record('betting', 1)).rejects.toThrow('ContestRecord_worldId_kind_number_key');
    await expect(record('lottery', 1)).rejects.toThrow('ContestRecord_kind_check');
    await expect(record('auction', 0)).rejects.toThrow('ContestRecord_number_check');
    // 점수는 0보다 작을 수 있고 경기 수는 승, 무, 패의 합이어야 한다.
    const standing = (id: number, games: number) =>
      client.query(
        'INSERT INTO "TournamentStanding" ("worldId",event,"generalId",games,win,draw,lose,score) VALUES ($1,$2,$3,$4,1,1,1,-2)',
        ['contest-legacy', 'total', id, games],
      );
    await standing(1, 3);
    await expect(standing(2, 2)).rejects.toThrow('TournamentStanding_counts_check');

    const news = (kind: string) =>
      client.query('INSERT INTO "PublicNationEvent" ("worldId",sequence,tick,kind,text) VALUES ($1,1,0,$2,$2)', [
        'contest-legacy',
        kind,
      ]);
    for (const kind of ['found', 'capture', 'disaster', 'boom', 'tournament', 'betting', 'auction']) await news(kind);
    await expect(news('lottery')).rejects.toThrow('PublicNationEvent_kind_check');

    await client.query('INSERT INTO "User" (id,email,"passwordHash") VALUES ($1,$2,$3)', [
      'contest-user',
      'contest-user@example.invalid',
      'not-a-login-hash',
    ]);
    let entries = 0;
    const heritage = (kind: string, delta: number) =>
      client.query(
        'INSERT INTO "HeritageEntry" ("userId",key,kind,"worldId",delta,detail) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
        ['contest-user', `entry:${entries++}`, kind, 'contest-legacy', delta, '{}'],
      );
    // 앞선 종류의 범위는 그대로고 새 종류는 부호만 본다.
    await heritage('SEASON_CREDIT', 5000);
    await expect(heritage('SEASON_CREDIT', 5001)).rejects.toThrow('HeritageEntry_delta_check');
    for (const [kind, delta] of [
      ['BET_STAKE', -1000],
      ['BET_PAYOUT', 3000],
      ['BET_REFUND', 10],
      ['TOURNAMENT', 100],
    ] as const) {
      await heritage(kind, delta);
      await expect(heritage(kind, -delta)).rejects.toThrow('HeritageEntry_delta_check');
    }

    // 유니크 경매를 더해도 앞의 종류와 범위는 그대로다.
    await expect(heritage('AUCTION_BID', -5000)).rejects.toThrow('HeritageEntry_delta_check');
    await expect(record('unique', 1)).rejects.toThrow('ContestRecord_kind_check');
    await apply(unique);
    const stored = await client.query('SELECT id, "contestState" FROM "World" ORDER BY id');
    expect(stored.rows).toEqual([
      {
        id: 'contest-current',
        contestState: { version: 1, tournament: {}, nationBetting: {}, auction: { unique: [] } },
      },
      { id: 'contest-legacy', contestState: null },
    ]);
    await record('unique', 1);
    await expect(record('lottery', 2)).rejects.toThrow('ContestRecord_kind_check');
    for (const [kind, delta] of [
      ['AUCTION_BID', -5000],
      ['AUCTION_REFUND', 5000],
      ['BET_STAKE', -10],
    ] as const) {
      await heritage(kind, delta);
      await expect(heritage(kind, -delta)).rejects.toThrow('HeritageEntry_delta_check');
    }
    await expect(heritage('SEASON_CREDIT', 5001)).rejects.toThrow('HeritageEntry_delta_check');
    await client.query('DELETE FROM "World" WHERE id=$1', ['contest-legacy']);
    expect((await client.query('SELECT id FROM "ContestRecord"')).rows).toEqual([]);
    expect((await client.query('SELECT "generalId" FROM "TournamentStanding"')).rows).toEqual([]);
  } finally {
    await client.end().catch(() => undefined);
    try {
      if (oid) {
        expect((await confirmDisconnectedDatabase(admin, name, oid)).connections).toBe(0);
        await admin.query(`DROP DATABASE "${name}"`);
      }
    } finally {
      await admin.end();
    }
  }
}, 120_000);
