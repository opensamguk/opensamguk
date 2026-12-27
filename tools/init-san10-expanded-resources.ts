import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  RESOURCE_TRANSACTION,
  createDb,
  readPublishedResources,
  type GameResourceKind,
  type Prisma,
} from '../packages/db/src/index';
import { operationalMapSchema } from '../packages/rules/src/world/map/operational';
import { scenarioSchema } from '../packages/rules/src/world/resources';
import { validateWorldResources } from '../packages/rules/src/world/validate';
import { hashState } from '../packages/shared/src/node/hashState';

const [directory, manifestSha, mode, ...extra] = process.argv.slice(2);
if (
  !directory ||
  !manifestSha ||
  !/^[a-f0-9]{64}$/.test(manifestSha) ||
  extra.length ||
  (mode !== undefined && mode !== '--bootstrap-sql')
)
  throw Error('데이터 저장소의 디렉터리와 고정한 manifest SHA-256을 지정하세요.');
const manifestBytes = await readFile(join(directory, 'manifest.json'));
if (createHash('sha256').update(manifestBytes).digest('hex') !== manifestSha)
  throw Error('manifest SHA-256이 다릅니다.');
const manifest = JSON.parse(manifestBytes.toString('utf8')) as {
  sourceUrl: string;
  sourceHash: string;
  resourceVersion?: number;
  map: { path: string; contentHash: string };
  scenarios: { id: string; path: string; contentHash: string }[];
};
const mapName = 'san10-expanded';
const resourceVersion = manifest.resourceVersion ?? 1;
// 판마다 거점과 길, 공백지에 나오는 사람 수가 정해져 있다. 4판은 후삼국지11의 땅에서 관문과 항구, 길을 새로 뽑고
// 두 번 적힌 사람을 합쳤다(D-124).
const COUNTS: Record<number, { sites: number; routes: number; people: number }> = {
  1: { sites: 322, routes: 467, people: 3011 },
  2: { sites: 323, routes: 585, people: 3111 },
  3: { sites: 323, routes: 585, people: 3111 },
  4: { sites: 387, routes: 520, people: 3047 },
};
const counts = COUNTS[resourceVersion];
if (!counts) throw Error('지원하지 않는 확장판 자원 판입니다.');
const read = async (path: string) => JSON.parse(await readFile(join(directory, path), 'utf8')) as unknown;
if (
  manifest.map.path !== 'map.json' ||
  manifest.scenarios.length !== 91 ||
  new Set(manifest.scenarios.map((row) => row.id)).size !== 91
)
  throw Error('확장판 게시 명세를 확인하세요.');
const map = operationalMapSchema.parse(await read('map.json'));
if (
  map.id !== mapName ||
  map.sites.length !== counts.sites ||
  map.routes.length !== counts.routes ||
  (resourceVersion >= 2 && map.siteClassification !== 'd096') ||
  resourceVersion >= 3 !== (map.capturableFields === true) ||
  resourceVersion >= 4 !== (map.basemap.source === 'hsg11-terrain') ||
  hashState(map) !== manifest.map.contentHash
)
  throw Error('확장판 지도와 게시 명세가 일치하지 않습니다.');
const local = async (path: string) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8')) as unknown;
const unitSet = await local('../resources/unitset/expanded.json');
const portraitMap = await local('../resources/portraits/san10-expanded-map.json');
const statRules = await local('../resources/scenario/five-stats.json');
const source = `SAN10 확장 확정판 ${manifest.sourceUrl} ${manifest.sourceHash}`;
const rows = [] as {
  kind: GameResourceKind;
  name: string;
  version: number;
  content: Prisma.InputJsonValue;
  contentHash: string;
}[];
function add(kind: GameResourceKind, name: string, content: Prisma.InputJsonValue, version = resourceVersion) {
  rows.push({ kind, name, version, content, contentHash: hashState(content) });
}
add('MAP', mapName, map);
// 1판은 빈 표, 2판은 1,004명이었다. 이미 만든 월드가 보는 판이라 고치지 않고 새 판을 낸다.
add('PORTRAIT_MAP', 'san10-expanded-portraits', portraitMap as Prisma.InputJsonValue, 3);
for (const entry of manifest.scenarios) {
  if (!/^san10-expanded-[a-z0-9]+$/.test(entry.id) || entry.path !== `${entry.id}.json`)
    throw Error('시나리오 경로를 확인하세요.');
  const scenario = scenarioSchema.parse(await read(entry.path));
  if (scenario.id !== entry.id || scenario.requiredMap !== mapName || hashState(scenario) !== entry.contentHash)
    throw Error(`시나리오와 게시 명세가 일치하지 않습니다: ${entry.id}`);
  const report = validateWorldResources({ map, scenario, unitSet, statRules, portraitMap });
  if (report.status !== 'pass') throw Error(`시나리오 자원 검증에 실패했습니다: ${entry.id}`);
  if (
    entry.id === 'san10-expanded-empty' &&
    (scenario.nation.length ||
      scenario.general.length !== counts.people ||
      scenario.general.some((row) => row[3] !== 0 || row[8] !== 0))
  )
    throw Error('공백지의 재야 장수 명단을 확인하세요.');
  add('SCENARIO', entry.id, scenario);
}
if (mode === '--bootstrap-sql') {
  add('UNIT_SET', 'expanded', unitSet as Prisma.InputJsonValue, 1);
  add('STAT_RULES', 'five-stats', statRules as Prisma.InputJsonValue, 1);
  const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  const values = rows.map(
    (row) =>
      `(${literal(row.kind)}, ${literal(row.name)}, ${row.version}, ${literal(JSON.stringify(row.content))}, ${literal(row.contentHash)})`,
  );
  process.stdout.write(`BEGIN;
SET LOCAL standard_conforming_strings = on;
LOCK TABLE public."GameResource" IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE san10_seed (kind public."GameResourceKind", name text, version integer, content jsonb, hash text) ON COMMIT DROP;
INSERT INTO san10_seed VALUES
${values.join(',\n')};
DO $bootstrap$
BEGIN
  IF EXISTS (SELECT 1 FROM san10_seed s JOIN public."GameResource" r ON (r.kind, r.name, r.version) = (s.kind, s.name, s.version)
      WHERE r.status <> 'PUBLISHED' OR r.content <> s.content OR r."contentHash" <> s.hash)
  THEN RAISE EXCEPTION 'Published SAN10 resource differs from bootstrap data'; END IF;
END
$bootstrap$;
INSERT INTO public."GameResource" ("id", "kind", "name", "version", "status", "content", "contentHash", "source", "publishedAt")
SELECT gen_random_uuid()::text, kind, name, version, 'PUBLISHED', content, hash,
  CASE WHEN kind IN ('UNIT_SET', 'STAT_RULES') THEN 'resources/NOTICE.md' ELSE ${literal(source)} END, now()
FROM san10_seed
ON CONFLICT ("kind", "name", "version") DO NOTHING;
COMMIT;
`);
} else {
  if (!process.env.DATABASE_URL) throw Error('DATABASE_URL이 필요합니다.');
  const db = createDb(process.env.DATABASE_URL);
  try {
    const result = await db.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "GameResource" IN SHARE ROW EXCLUSIVE MODE`;
      const [dbUnitSet, dbStatRules] = await readPublishedResources(tx, [
        { kind: 'UNIT_SET', name: 'expanded', version: 1 },
        { kind: 'STAT_RULES', name: 'five-stats', version: 1 },
      ]);
      if (dbUnitSet?.contentHash !== hashState(unitSet) || dbStatRules?.contentHash !== hashState(statRules))
        throw Error('게시된 병종 또는 능력치 자원이 검증한 판과 다릅니다.');
      const inserted = [];
      for (const row of rows) {
        const { kind, name, version } = row;
        const existing = await tx.gameResource.findUnique({ where: { kind_name_version: { kind, name, version } } });
        if (!existing) inserted.push(row);
        else if (
          existing.status !== 'PUBLISHED' ||
          existing.contentHash !== row.contentHash ||
          hashState(existing.content) !== row.contentHash
        )
          throw Error(`이미 등록된 자원의 내용이 다릅니다: ${name}`);
      }
      const result = await tx.gameResource.createMany({
        data: inserted.map((row) => ({ ...row, source, status: 'PUBLISHED', publishedAt: new Date() })),
      });
      return { inserted: result.count, existing: rows.length - result.count };
    }, RESOURCE_TRANSACTION);
    console.log(JSON.stringify(result));
  } finally {
    await db.$disconnect();
  }
}
