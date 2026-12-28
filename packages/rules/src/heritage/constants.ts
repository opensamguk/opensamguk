// 포인트 단위는 devsam core2026과 같다. 획득 기준과 능력치 상한은 D-062, D-063이다.
// perStat와 perGeneral은 능력치 점수이고 나머지 값은 포인트다.
export const HERITAGE_V1 = {
  version: 1,
  perStat: 3,
  perGeneral: 6,
  statCost: 1_000,
  perSeason: 5_000,
  activityMonths: [12, 24, 36],
  activityPoints: 1_000,
  winPoints: 2_000,
} as const;

export const HERITAGE_ERRORS = {
  BAD_HERITAGE: '유산을 나눈 값이 맞지 않습니다.',
  HERITAGE_INSUFFICIENT: '유산 포인트가 부족합니다.',
} as const;
