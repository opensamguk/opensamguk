import { globSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export const AUTHZ_SHARD_TOTAL = 3;
export const ENGINE_SHARD_TOTAL = 4;

/**
 * CI에서 40초를 넘는 파일의 걸린 시간(초, 2026-12-27 실행 52033131248). 여기 없는 파일은 8초로 본다.
 * 조각을 고르게 나누는 데만 쓴다. 틀려도 시험이 빠지지 않고 한쪽 조각이 길어질 뿐이다.
 */
export const INTEGRATION_SECONDS: Readonly<Record<string, number>> = {
  // 813초에 30분 한도로 끊겨 어림한 값이다.
  'tools/int19-orders.integration.test.ts': 900,
  'tools/scenarios.integration.test.ts': 745,
  'tools/int22-expanded-units.integration.test.ts': 706,
  'apps/engine/src/supervisor.integration.test.ts': 213,
  'tools/integration-scenario.integration.test.ts': 137,
  'tools/int18-city-resources.integration.test.ts': 92,
  'tools/resource-catalog.integration.test.ts': 86,
  'tools/t4-03-cap6-central.integration.test.ts': 69,
  'tools/t1-11.integration.test.ts': 66,
  'tools/preset.integration.test.ts': 66,
  'apps/engine/src/season.integration.test.ts': 49,
  'tools/t4-17-ext-n2.integration.test.ts': 47,
  'tools/t3-05-admin-create.integration.test.ts': 567,
  'tools/t3-05-admin-end.integration.test.ts': 480,
  'tools/t3-05-admin-reset.integration.test.ts': 364,
  'tools/lineage-api.integration.test.ts': 358,
  'tools/governance-api.integration.test.ts': 290,
  'tools/heritage-api.integration.test.ts': 198,
  'apps/engine/src/war.integration.test.ts': 150,
  'tools/stratagem-cards-api.integration.test.ts': 144,
  'apps/engine/src/logisticsState.integration.test.ts': 128,
  'tools/int06-campaign.integration.test.ts': 116,
  'tools/t3-05-admin-worlds.integration.test.ts': 116,
  'tools/t3-05-admin-reset-preparation.integration.test.ts': 101,
  'tools/notifications-delivery.integration.test.ts': 78,
  'tools/t2-03.integration.test.ts': 72,
  'tools/b7-native-authz.integration.test.ts': 71,
  'tools/logistics-api.integration.test.ts': 71,
  'tools/nation-research-api.integration.test.ts': 66,
  'tools/t3-07-monthly-review.integration.test.ts': 66,
  'tools/t2-07-break-trade-authz.integration.test.ts': 62,
  'tools/contest-api.integration.test.ts': 60,
  'tools/notifications-events.integration.test.ts': 57,
  'tools/t2-07-treaty-http.integration.test.ts': 54,
  'tools/t2-13-policy.integration.test.ts': 53,
  'apps/server/src/routers/operation.integration.test.ts': 51,
  'tools/affair-api.integration.test.ts': 47,
  'tools/equipment-api.integration.test.ts': 46,
  'tools/t3-05-admin-read.integration.test.ts': 46,
  'tools/int24-world-settings.integration.test.ts': 45,
  'tools/t3-02-withdrawal.integration.test.ts': 41,
};
export const integrationSeconds = (file: string) => INTEGRATION_SECONDS[file] ?? 8;

/** 긴 파일부터 그때 가장 짧은 조각에 넣는다. 같은 목록이면 어느 조각에서 계산해도 같은 결과다. */
export function balancedShards(files: readonly string[], total: number): string[][] {
  const shards = Array.from({ length: total }, () => ({ seconds: 0, files: [] as string[] }));
  for (const file of [...files].sort((a, b) => integrationSeconds(b) - integrationSeconds(a) || (a < b ? -1 : 1))) {
    const shortest = shards.reduce((least, shard) => (shard.seconds < least.seconds ? shard : least));
    shortest.seconds += integrationSeconds(file);
    shortest.files.push(file);
  }
  return shards.map((shard) => shard.files.sort());
}

/** vitest.integration.config.ts의 include와 같은 파일이다. 권한 합본이 vitest가 센 목록과 다시 견준다. */
export const integrationFiles = () =>
  globSync(['apps/**/*.integration.test.ts', 'tools/*.integration.test.ts'], {
    exclude: ['**/node_modules/**', '**/dist/**'],
  })
    .map((file) => file.replaceAll('\\', '/'))
    .sort();

export function integrationShardArgs(suite: string | undefined, shard: string | undefined, report: string | undefined) {
  if (shard === undefined && report === undefined) return [];
  if (suite !== 'api' && suite !== 'engine') throw new Error('integration shard suite');
  if (!shard || !report || !isAbsolute(report) || !/^[1-9]\d*\/[1-9]\d*$/.test(shard))
    throw new Error('integration shard-spec');
  const [index, total] = shard.split('/').map(Number);
  const expectedTotal = suite === 'api' ? AUTHZ_SHARD_TOTAL : ENGINE_SHARD_TOTAL;
  if (total !== expectedTotal || index! > total) throw new Error('integration shard-spec');
  const engine = new Set<string>(ENGINE_INTEGRATION_FILES);
  const files = suite === 'engine' ? [...engine] : integrationFiles().filter((file) => !engine.has(file));
  return [
    ...balancedShards(files, total)[index! - 1]!,
    '--reporter=default',
    '--reporter=json',
    `--outputFile.json=${report}`,
  ];
}

// CI의 각 묶음은 자기 PostgreSQL 서비스를 쓴다. 로컬 기본 실행은 전체를 직렬 검사한다.
export const ENGINE_INTEGRATION_FILES = [
  'tools/scenarios.integration.test.ts',
  'apps/engine/src/supervisor.integration.test.ts',
  'apps/engine/src/accelerated.integration.test.ts',
  'apps/engine/src/season.integration.test.ts',
  'apps/engine/src/lease.integration.test.ts',
  // INT-01/AC-INT-01: 권한을 기록하지 않는 긴 PG 검사를 옮겨 API의 전역 대조를 한곳에 유지한다.
  'tools/int18-city-resources.integration.test.ts',
  'tools/integration-scenario.integration.test.ts',
  'tools/resource-catalog.integration.test.ts',
  'tools/battle-sim-resources.integration.test.ts',
  'tools/commands.integration.test.ts',
  'tools/world-bootstrap.integration.test.ts',
  'tools/resource-editor-validate.integration.test.ts',
  'tools/resource-validate.integration.test.ts',
  'tools/world-presets.integration.test.ts',
  'tools/load-profile.integration.test.ts',
  'tools/operational-map.integration.test.ts',
  'tools/integration-scenario-build.integration.test.ts',
  'tools/san10-build.integration.test.ts',
  'tools/officer-ledger.integration.test.ts',
  'tools/int19-retinue-orders.integration.test.ts',
  'tools/city-scale-resources.integration.test.ts',
  'tools/create-options-resources.integration.test.ts',
  'tools/campaign-source.integration.test.ts',
  'tools/feature-profile.integration.test.ts',
  'tools/resource-versions.integration.test.ts',
  'tools/portrait-map-convert.integration.test.ts',
  'tools/officer-sex-ledger.integration.test.ts',
  'tools/create-request-resources.integration.test.ts',
  'tools/reset-preparation-resources.integration.test.ts',
  'tools/world-reset-resource.integration.test.ts',
  'tools/t4-17-ext-n2.integration.test.ts',
  'tools/preset.integration.test.ts',
  'tools/t1-11.integration.test.ts',
  'tools/t4-03-cap6-central.integration.test.ts',
  // INT-19/AC-INT-19B: 여러 실제 차례를 진행하는 긴 장수 지시 시나리오. 권한 사례는 API 묶음의 별도 파일에 남긴다.
  'tools/int19-orders.integration.test.ts',
  // AC-P2-30·31·32·33: 정식 명단 확장 결합은 권한 기록 없이 엔진·저장·재생을 검사한다.
  'tools/expanded-native.integration.test.ts',
  'tools/int22-expanded-units.integration.test.ts',
] as const;

export function integrationPartition(value: string | undefined): string[] {
  if (value === undefined || value === 'all') return [];
  if (value === 'engine') return [...ENGINE_INTEGRATION_FILES];
  if (value === 'api') return ENGINE_INTEGRATION_FILES.flatMap((file) => ['--exclude', file]);
  throw new Error('INTEGRATION_SUITE는 all, api, engine 중 하나여야 합니다.');
}
