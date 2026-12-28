import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESOURCE_TRANSACTION, createDb, type PrismaClient } from '../packages/db/src/index';
import { errorDiagnostic, hashState } from '../packages/shared/src/node/hashState';
import { ResourceInitializationError, verifyInitializedResources } from './init-resources';
import { RESOURCE_INPUTS } from './resources-sql/convert';
import { LEGACY_MAP_SQL, legacyMapPublications, legacyMapsSql } from './resources-sql/legacy-maps';

export async function initializeLegacyMaps(db: Pick<PrismaClient, '$transaction'>, testSql?: string) {
  const expected = await legacyMapPublications();
  const sql = testSql ?? (await readFile(LEGACY_MAP_SQL, 'utf8'));
  if (testSql === undefined && sql !== legacyMapsSql(expected))
    throw new LegacyMapSetupError('게시 SQL이 원작 자료와 다릅니다.');
  const required = expected.map(({ kind, name, version }) => ({ kind, name, version }));
  const builtins = RESOURCE_INPUTS.map(({ kind, name }) => ({ kind, name, version: 1 }));
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('LOCK TABLE "GameResource" IN SHARE ROW EXCLUSIVE MODE');
    verifyInitializedResources(await tx.gameResource.findMany({ where: { OR: builtins } }));
    const existing = await tx.gameResource.count({ where: { OR: required } });
    await tx.$executeRawUnsafe(sql);
    const saved = await tx.gameResource.findMany({ where: { OR: required } });
    for (const { kind, name, version, source, contentHash } of expected) {
      const row = saved.find((item) => item.kind === kind && item.name === name && item.version === version);
      if (
        !row ||
        row.status !== 'PUBLISHED' ||
        row.source !== source ||
        row.contentHash !== contentHash ||
        hashState(row.content) !== contentHash
      )
        throw new ResourceInitializationError('원작 지도 자원 저장 행 불일치', [`${kind}/${name}/${version}`]);
    }
    return { inserted: expected.length - existing, existing };
  }, RESOURCE_TRANSACTION);
}

class LegacyMapSetupError extends Error {}

/** 원인을 남기되 연결 문자열이나 SQL이 섞일 수 있는 다른 오류의 메시지는 종류와 코드로 바꾼다. */
export function legacyMapFailure(error: unknown): string {
  if (error instanceof ResourceInitializationError)
    return `${error.message}\n먼저 pnpm db:init-resources로 내장 자원을 게시했는지 확인하세요.`;
  if (error instanceof LegacyMapSetupError) return `원작 지도 초기화 실행 실패: ${error.message}`;
  return `원작 지도 초기화 실행 실패. ${JSON.stringify(errorDiagnostic(error))}`;
}

async function main() {
  let db: PrismaClient | undefined;
  try {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString || !['postgres:', 'postgresql:'].includes(new URL(connectionString).protocol))
      throw new LegacyMapSetupError('DATABASE_URL에 PostgreSQL 주소가 없습니다.');
    db = createDb(connectionString);
    const { inserted, existing } = await initializeLegacyMaps(db);
    console.log(`원작 지도 자원 저장: 삽입 ${inserted}, 기존 ${existing}`);
  } catch (error) {
    console.error(legacyMapFailure(error));
    process.exitCode = 1;
  } finally {
    if (db) {
      try {
        await db.$disconnect();
      } catch (error) {
        console.error(`원작 지도 초기화 DB 연결 정리 실패. ${JSON.stringify(errorDiagnostic(error))}`);
        process.exitCode = 1;
      }
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
