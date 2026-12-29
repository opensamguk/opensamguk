import { describe, expect, it } from 'vitest';
import { apportion, nationBettingPayouts } from './payout';

const sum = (rows: readonly number[]) => rows.reduce((total, value) => total + value, 0);

describe('INT-32 배당', () => {
  it('비율대로 나누고 나머지는 큰 쪽부터 1씩 더해 합이 늘 같다', () => {
    expect(apportion(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(apportion(1000, [10, 30, 60])).toEqual([100, 300, 600]);
    for (let total = 0; total < 300; total += 7) expect(sum(apportion(total, [3, 10, 17, 41]))).toBe(total);
    expect(sum(apportion(2_000_000_000, [1000, 999, 7]))).toBe(2_000_000_000);
    expect(apportion(50, [])).toEqual([]);
    expect(() => apportion(1.5, [1])).toThrow();
  });

  it('한 나라 내기는 보너스까지 합한 총액을 맞힌 사람이 건 비율로 나눈다', () => {
    const rows = nationBettingPayouts({
      selectCount: 1,
      winners: [2],
      total: 2000 + 100 + 300 + 600,
      stakes: [
        { selection: [2], amount: 100 },
        { selection: [2], amount: 300 },
        { selection: [0], amount: 600 },
      ],
    });
    expect(rows).toEqual([
      { matched: 1, payout: 750 },
      { matched: 1, payout: 2250 },
      { matched: 0, payout: 0 },
    ]);
  });

  it('맞힌 사람이 없으면 원작처럼 배당도 환불도 없다', () => {
    const rows = nationBettingPayouts({
      selectCount: 1,
      winners: [2],
      total: 1100,
      stakes: [{ selection: [0], amount: 100 }],
    });
    expect(rows).toEqual([{ matched: 0, payout: 0 }]);
  });

  it('여러 나라 내기는 많이 맞힌 쪽부터 절반씩 떼고 남은 것은 맨 위에 더한다', () => {
    const rows = nationBettingPayouts({
      selectCount: 4,
      winners: [0, 1, 2, 3],
      total: 1600,
      stakes: [
        { selection: [0, 1, 2, 3], amount: 100 },
        { selection: [0, 1, 2, 4], amount: 100 },
        { selection: [0, 1, 4, 5], amount: 100 },
        { selection: [0, 4, 5, 6], amount: 100 },
        { selection: [4, 5, 6, 7], amount: 100 },
      ],
    });
    // 절반 800, 400, 200, 100에 남은 100을 맨 위에 더한다.
    expect(rows.map((row) => row.payout)).toEqual([900, 400, 200, 100, 0]);
    expect(rows.map((row) => row.matched)).toEqual([4, 3, 2, 1, 0]);
  });

  it('맞힌 사람이 없는 단계의 몫은 아래로 내려간다', () => {
    const rows = nationBettingPayouts({
      selectCount: 4,
      winners: [0, 1, 2, 3],
      total: 1600,
      stakes: [
        { selection: [0, 1, 2, 4], amount: 50 },
        { selection: [0, 1, 2, 5], amount: 150 },
        { selection: [0, 4, 5, 6], amount: 100 },
      ],
    });
    // 셋 맞힌 쪽이 800+400과 남은 100을, 하나 맞힌 쪽이 200+100을 받는다.
    expect(rows.map((row) => row.payout)).toEqual([325, 975, 300]);
  });
});
