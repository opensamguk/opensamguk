import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { E2E_MAIN_CONFIG, E2E_SHARD_TOTAL, E2E_SUITES, e2eShard } from './e2e-suites';

const root = new URL('../', import.meta.url);

it('저장소의 모든 Playwright 설정이 CI 조각에 한 번씩 들어 있다', () => {
  const configs = readdirSync(root).filter((name) => /^playwright(\..+)?\.config\.ts$/.test(name));
  const planned = [E2E_MAIN_CONFIG, ...E2E_SUITES.map(({ config }) => config)];
  expect([...planned].sort()).toEqual(configs.sort());
});

it('조각마다 기본 묶음을 먼저 돌고 묶음끼리 결과 폴더를 나눈다', () => {
  const shards = Array.from({ length: E2E_SHARD_TOTAL }, (_, index) => e2eShard(String(index + 1)));
  for (const [index, runs] of shards.entries()) {
    expect(runs[0]).toEqual({
      name: 'main',
      args: [
        '--config',
        'playwright.config.ts',
        '--reporter=line',
        '--output=test-results/main',
        `--shard=${index + 1}/4`,
        '--workers=1',
      ],
    });
    expect(new Set(runs.map(({ name }) => name)).size).toBe(runs.length);
  }
  expect(shards.flat()).toHaveLength(E2E_SHARD_TOTAL + E2E_SUITES.length);
  for (const value of [undefined, '', '0', '5', '1/4']) expect(() => e2eShard(value)).toThrow('화면 시험 조각');
});

it('CI의 네 조각이 같은 표를 쓴다', () => {
  const job = parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8')).jobs['database-e2e'];
  expect(job.strategy).toEqual({ 'fail-fast': false, matrix: { shard: [1, 2, 3, 4] } });
  const runs = job.steps.map((step: { run?: string }) => step.run).filter(Boolean);
  expect(runs).toContain('pnpm e2e:shard ${{ matrix.shard }}');
  expect(runs.indexOf('pnpm build:public')).toBeLessThan(runs.indexOf('pnpm e2e:shard ${{ matrix.shard }}'));
});
