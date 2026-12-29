import { describe, expect, it } from 'vitest';
import { createRng } from '@opensamguk/shared';
import { commandWorld } from '../../test/commandFixture';
import { TICKS_PER_MONTH } from '../clock/constants';
import { cloneWorld } from '../model/clone';
import { settleHalfYear } from './halfYear';
import { runMonthly } from './index';

const FIELDS = ['agriculture', 'commerce', 'security', 'defence', 'wall'] as const;
const world = (value = 1000) => {
  const state = commandWorld();
  for (const city of Object.values(state.cities))
    for (const field of FIELDS) {
      city[`${field}Max`] = 2000;
      city[field] = value;
    }
  return state;
};
const values = (state: ReturnType<typeof world>, cityKey: number) =>
  FIELDS.map((field) => state.cities[cityKey]![field]);

describe('AC-INT-32-6 반년마다 줄어드는 내정', () => {
  it('1월과 7월에만 1% 줄고 주인 없는 도시는 한 번 더 준다', () => {
    for (const month of [1, 7]) {
      const state = world();
      state.cities[4]!.nationId = null;
      settleHalfYear(state, { year: 190, month });
      expect(values(state, 1)).toEqual([990, 990, 990, 990, 990]);
      expect(values(state, 4)).toEqual([980, 980, 980, 980, 980]);
    }
    const spring = world();
    settleHalfYear(spring, { year: 190, month: 4 });
    expect(values(spring, 1)).toEqual([1000, 1000, 1000, 1000, 1000]);
  });

  it('세율이 20%보다 낮으면 오르고 높으면 더 내리며 최대치를 넘지 않는다', () => {
    const settle = (taxPercent: number, value = 1000, supplied = true) => {
      const state = world(value);
      state.cities[1]!.supplied = supplied;
      state.nations[1]!.financeRates = { taxPercent, salaryPercent: 100 };
      settleHalfYear(state, { year: 190, month: 1 });
      return state.cities[1]!.agriculture;
    };
    expect([5, 10, 20, 30].map((tax) => settle(tax))).toEqual([1064, 1040, 990, 941]);
    expect(settle(10, 2000)).toBe(2000);
    // 보급이 끊긴 도시에는 세율이 닿지 않는다.
    expect(settle(10, 1000, false)).toBe(990);
  });

  it('1월에는 금, 7월에는 쌀이 쌓아 둔 만큼 줄고 1,000 이하는 그대로다', () => {
    const settle = (month: number, amount: number) => {
      const state = world();
      Object.assign(state.generals[1]!, { gold: amount, rice: amount });
      Object.assign(state.nations[1]!, { gold: amount, rice: amount });
      settleHalfYear(state, { year: 190, month });
      const { generals, nations } = state;
      return [generals[1]!.gold, generals[1]!.rice, nations[1]!.gold, nations[1]!.rice];
    };
    expect(settle(1, 1_000)).toEqual([1_000, 1_000, 1_000, 1_000]);
    expect(settle(1, 10_000)).toEqual([9_900, 10_000, 9_900, 10_000]);
    expect(settle(7, 100_000)).toEqual([100_000, 97_000, 100_000, 97_000]);
    expect(settle(7, 200_000)).toEqual([200_000, 194_000, 200_000, 190_000]);
    expect(settle(4, 200_000)).toEqual([200_000, 200_000, 200_000, 200_000]);
  });

  it('월 정산에서 돌고 영지 건물 점수의 합도 도시 수치와 같다', () => {
    const state = world();
    const next = runMonthly(state, TICKS_PER_MONTH, createRng('half-year')).state;
    expect(next.cities[1]!.wall).toBeLessThan(1000);
    const synced = cloneWorld(next);
    for (const field of FIELDS) expect(synced.cities[1]![field]).toBe(next.cities[1]![field]);
  });
});
