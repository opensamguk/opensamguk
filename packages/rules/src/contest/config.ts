// 수치는 core2026 81e101ff(MIT, resources/NOTICE.md)의 토너먼트, 베팅, 경매를 옮겼다. 파일과 줄은 docs/plans/T4-31.md의 대조표에 있다.
import { z } from 'zod';

export const CONTEST_FEATURE = 'contest-v1';
export const CONTEST_MAX = 2_147_483_647;
export const contestId = z.number().int().min(1).max(CONTEST_MAX);
export const contestQuantity = z.number().int().min(0).max(CONTEST_MAX);
const turns = z.number().int().min(1).max(120);
const percent = z.number().int().min(1).max(1000);
const range = (value: z.ZodNumber) =>
  z.strictObject({ min: value, max: value }).refine((row) => row.min <= row.max, '범위의 앞뒤가 바뀌었습니다.');

export const TOURNAMENT_REACHES = ['round16', 'quarterfinal', 'semifinal', 'final', 'champion'] as const;
export type TournamentReachKey = (typeof TOURNAMENT_REACHES)[number];

export const contestConfigSchema = z.strictObject({
  tournament: z.strictObject({
    /** 진행 중인 대회가 없는 달마다 새 대회가 열릴 확률이다. 0이면 관리자만 연다. */
    startPercent: contestQuantity.max(100),
    /** 단계마다 더하는 상이다. 금은 개발비의 배수고 유산 포인트는 더하지 않고 마지막 값으로 바꾼다. */
    rewards: z
      .array(
        z.strictObject({
          reach: z.enum(TOURNAMENT_REACHES),
          feeTimes: contestQuantity.max(1000),
          experience: contestQuantity,
          heritage: contestQuantity,
        }),
      )
      .length(TOURNAMENT_REACHES.length)
      .refine((rows) => rows.every((row, index) => row.reach === TOURNAMENT_REACHES[index])),
    bet: z.strictObject({ min: contestId, max: contestId, keepGold: contestQuantity }),
  }),
  nationBetting: z.strictObject({
    min: contestId,
    max: contestId,
    /** 이만큼씩만 걸 수 있다. */
    step: contestId,
    closeTurns: turns,
    /** afterYears는 시작 연도에서 몇 해 뒤 1월인지다. maxNations가 있으면 그 뒤 나라가 그만큼 줄어든 달에 연다. */
    schedule: z
      .array(
        z.strictObject({
          afterYears: contestQuantity.max(1000),
          maxNations: contestId.nullable(),
          nations: contestId.max(100),
          bonus: contestQuantity,
        }),
      )
      .max(20),
  }),
  auction: z.strictObject({
    /** 시작한 뒤 이만큼 지나야 매물을 올릴 수 있다. */
    openAfterTurns: contestQuantity.max(120),
    amount: range(contestId),
    startBidPercent: range(percent),
    finishBidPercent: range(percent),
    finishOverStartPercent: percent,
    turns: range(turns),
    keep: z.strictObject({ gold: contestQuantity, rice: contestQuantity }),
    bidKeep: contestQuantity,
    neutral: z.strictObject({
      chanceBase: contestId,
      average: range(contestId),
      divisor: contestId,
      multiplier: range(contestId.max(100)),
      turns: range(turns),
    }),
  }),
});
export type ContestConfig = z.infer<typeof contestConfigSchema>;

export const contestFeatureDataSchema = z.strictObject({ version: z.literal(1), config: contestConfigSchema });
export const readContestConfig = (data: unknown): ContestConfig => contestFeatureDataSchema.parse(data).config;

// 새 월드의 기본 수치다. 생성 기록에 복사해 고정하므로 여기 값을 바꿔도 이미 만든 월드는 그대로다.
export const DEFAULT_CONTEST_CONFIG: ContestConfig = {
  tournament: {
    startPercent: 40,
    rewards: [
      { reach: 'round16', feeTimes: 1, experience: 25, heritage: 10 },
      { reach: 'quarterfinal', feeTimes: 2, experience: 50, heritage: 0 },
      { reach: 'semifinal', feeTimes: 3, experience: 50, heritage: 10 },
      { reach: 'final', feeTimes: 6, experience: 100, heritage: 50 },
      { reach: 'champion', feeTimes: 8, experience: 200, heritage: 100 },
    ],
    bet: { min: 10, max: 1000, keepGold: 500 },
  },
  nationBetting: {
    min: 10,
    max: 1000,
    step: 10,
    closeTurns: 24,
    schedule: [
      { afterYears: 1, maxNations: null, nations: 4, bonus: 5000 },
      { afterYears: 1, maxNations: null, nations: 1, bonus: 2000 },
      { afterYears: 3, maxNations: 8, nations: 1, bonus: 1000 },
    ],
  },
  auction: {
    openAfterTurns: 3,
    amount: { min: 100, max: 10_000 },
    startBidPercent: { min: 50, max: 200 },
    finishBidPercent: { min: 110, max: 200 },
    finishOverStartPercent: 110,
    turns: { min: 1, max: 24 },
    keep: { gold: 0, rice: 500 },
    bidKeep: 1000,
    neutral: {
      chanceBase: 5,
      average: { min: 1000, max: 20_000 },
      divisor: 20,
      multiplier: { min: 1, max: 5 },
      turns: { min: 3, max: 12 },
    },
  },
};
