export const E2E_SHARD_TOTAL = 4;

/** 공용 월드를 쓰는 기본 묶음. 네 조각이 파일을 나눠 돌고, 아래 단독 묶음이 그 뒤를 잇는다. */
export const E2E_MAIN_CONFIG = 'playwright.config.ts';

/**
 * 자기 DB나 공개 빌드를 따로 쓰는 묶음과 그것을 맡는 조각. 초는 CI에서 잰 값이며 조각끼리 비슷하게 끝나도록 나눴다.
 * 새 playwright.*.config.ts를 만들고 여기에 넣지 않으면 tools/e2e-suites.test.ts가 떨어진다.
 */
export const E2E_SUITES = [
  { config: 'playwright.notifications.config.ts', shard: 1, seconds: 15 },
  { config: 'playwright.public.config.ts', shard: 1, seconds: 15 },
  { config: 'playwright.account.config.ts', shard: 1, seconds: 72 },
  { config: 'playwright.legal.config.ts', shard: 1, seconds: 32 },
  { config: 'playwright.withdrawal.config.ts', shard: 1, seconds: 56 },
  { config: 'playwright.sanction.config.ts', shard: 1, seconds: 47 },
  { config: 'playwright.investigation.config.ts', shard: 1, seconds: 44 },
  { config: 'playwright.create.config.ts', shard: 1, seconds: 28 },
  { config: 'playwright.create-profile.config.ts', shard: 1, seconds: 32 },
  { config: 'playwright.create-resources.config.ts', shard: 1, seconds: 15 },
  { config: 'playwright.reset.config.ts', shard: 1, seconds: 122 },
  { config: 'playwright.city-resources.config.ts', shard: 2, seconds: 731 },
  { config: 'playwright.clock.config.ts', shard: 3, seconds: 34 },
  { config: 'playwright.campaign-offer.config.ts', shard: 3, seconds: 630 },
  { config: 'playwright.command-cards.config.ts', shard: 4, seconds: 563 },
  { config: 'playwright.end.config.ts', shard: 4, seconds: 149 },
  { config: 'playwright.san10.config.ts', shard: 4, seconds: 166 },
] as const;

export function e2eShard(value: string | undefined) {
  const shard = Number(value);
  if (!/^[1-9]$/.test(value ?? '') || shard > E2E_SHARD_TOTAL)
    throw new Error(`화면 시험 조각은 1부터 ${E2E_SHARD_TOTAL} 가운데 하나여야 합니다.`);
  // Playwright는 시작할 때 결과 폴더를 비운다. 묶음마다 폴더를 나눠 앞 묶음의 실패 기록과 화면을 남긴다.
  const run = (config: string, ...extra: string[]) => {
    const name = config === E2E_MAIN_CONFIG ? 'main' : config.split('.')[1]!;
    return {
      name,
      args: ['--config', config, '--reporter=line', `--output=test-results/${name}`, ...extra],
    };
  };
  return [
    run(E2E_MAIN_CONFIG, `--shard=${shard}/${E2E_SHARD_TOTAL}`, '--workers=1'),
    ...E2E_SUITES.filter((suite) => suite.shard === shard).map(({ config }) => run(config)),
  ];
}
