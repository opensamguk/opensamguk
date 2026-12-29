import { describe, expect, it } from 'vitest';
import { seasonOutcome, unifiedNation } from './season';
import { nowTick, checkpointClock } from './clock/clock';
import type { WorldState } from './model/world';

const state = (owners: (number | null)[], nations = [1]) =>
  ({
    nations: Object.fromEntries(nations.map((id) => [id, { id }])),
    cities: Object.fromEntries(owners.map((nationId, cityKey) => [cityKey, { cityKey, nationId }])),
  }) as WorldState;

describe('AC-M1-21 순수 기수 종료', () => {
  it('한 국가가 모든 도시를 소유한 경우만 통일이다', () => {
    expect(unifiedNation(state([1, 1]))).toBe(1);
    expect(seasonOutcome(state([1, 1]), { endYear: null })).toEqual({ reason: 'UNIFIED', winnerNationId: 1 });
    for (const candidate of [state([1, null]), state([1, 1], [1, 2]), state([]), state([], [])])
      expect(seasonOutcome(candidate, { endYear: null })).toBeNull();
  });
  it.each([
    ['단계 상태가 있는 지도', 0],
    ['단계 상태가 없는 삼10 지도', undefined],
  ])('D-096 %s: 13주와 남중의 큰 도시만 세고 동이와 이민족 땅은 뺀다', (_name, cityState) => {
    const world = (rows: [nationId: number | null, region: number, level: number, kind?: string][]) =>
      ({
        nations: { 1: { id: 1 }, 2: { id: 2 } },
        cities: Object.fromEntries(
          rows.map(([nationId, region, level, kind = 'CITY'], cityKey) => [
            cityKey,
            { cityKey, nationId, region, level, kind, ...(cityState === undefined ? {} : { state: cityState }) },
          ]),
        ),
      }) as unknown as WorldState;
    const outside: Parameters<typeof world>[0] = [
      [2, 15, 7],
      [null, 15, 5],
      [2, 16, 4],
    ];
    expect(unifiedNation(world([[1, 1, 8], [1, 10, 5], [1, 14, 6], ...outside]))).toBe(1);
    // 작은 거점과 관문은 큰 도시가 아니다.
    expect(unifiedNation(world([[1, 1, 8], [2, 5, 2], [null, 7, 1], [2, 1, 3, 'PASS'], ...outside]))).toBe(1);
    // 남중과 교주의 큰 도시는 주인이 없거나 남의 것이면 막는다.
    expect(unifiedNation(world([[1, 1, 8], [2, 10, 5], ...outside]))).toBeNull();
    expect(unifiedNation(world([[1, 1, 8], [null, 14, 5], ...outside]))).toBeNull();
    // 밖의 땅만 가진 나라는 통일하지 못한다.
    expect(unifiedNation(world(outside))).toBeNull();
  });
  it('종료 연도 12월 정산 뒤만 승자 없이 끝난다', () => {
    const candidate = state([1, 2], [1, 2]);
    for (const settled of [undefined, { year: 299, month: 12 }, { year: 300, month: 11 }])
      expect(seasonOutcome(candidate, { endYear: 300, ...(settled ? { settled } : {}) })).toBeNull();
    expect(seasonOutcome(candidate, { endYear: 300, settled: { year: 300, month: 12 } })).toEqual({
      reason: 'END_YEAR',
      winnerNationId: null,
    });
    expect(seasonOutcome(candidate, { endYear: null, settled: { year: 300, month: 12 } })).toBeNull();
    expect(seasonOutcome(state([1]), { endYear: 300, settled: { year: 300, month: 12 } })?.reason).toBe('UNIFIED');
  });
  it('가속·종료 시계는 벽시계와 최소 tick으로 외삽하지 않는다', () => {
    const clock = {
      status: 'RUNNING' as const,
      clockMode: 'ACCELERATED' as const,
      clockTick: 123,
      clockAnchorAt: 0,
      turnTermMinutes: 1,
    };
    expect(nowTick(clock, 999999)).toBe(123);
    expect(checkpointClock(clock, 999999, 999)).toEqual(clock);
    expect(nowTick({ ...clock, status: 'ENDED', clockMode: 'REALTIME' }, 999999)).toBe(123);
  });
});
