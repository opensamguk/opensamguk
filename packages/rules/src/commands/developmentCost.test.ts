import { createRng } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { cityUpgradeGold } from '../cityUpgrade/upgrade';
import { TICKS_PER_MONTH } from '../clock/constants';
import { developmentCost, developmentCostText } from './developmentCost';
import { applyEffects } from './effects';
import { commandRegistry } from './registry';
import { spyCost } from './ext/intel/base';
import { stratagemCost } from './ext/stratagem/base';
import { DOMESTIC_SPECS, domesticInvestmentCost } from './domestic/investment';

const YEAR = 12 * TICKS_PER_MONTH;

describe('AC-INT-32-6 해마다 오르는 개발비', () => {
  it('첫해는 20이고 해가 바뀔 때마다 2씩 오른다', () => {
    const state = commandWorld();
    expect([0, YEAR - 1, YEAR, 10 * YEAR].map((tick) => developmentCost(state, tick))).toEqual([20, 20, 22, 40]);
    expect(developmentCostText(5)).toBe('100(첫해 기준, 해마다 10씩 늘어남)');
  });

  it('내정은 실행한 해의 개발비만큼 금을 낸다', () => {
    const state = commandWorld();
    const farm = commandRegistry.get('farm')!;
    for (const [tick, paid] of [
      [0, 20],
      [10 * YEAR, 40],
    ] as const) {
      const actor = { generalId: 1, tick };
      const after = applyEffects(state, farm.execute(state, actor, {}, createRng('develcost')).effects);
      expect(state.generals[1]!.gold - after.generals[1]!.gold).toBe(paid);
      const poor = structuredClone(state);
      poor.generals[1]!.gold = paid - 1;
      expect(farm.check(poor, actor, {})?.code).toBe('NO_GOLD');
    }
    const settle = DOMESTIC_SPECS.find(({ key }) => key === 'settle')!;
    expect(domesticInvestmentCost(state, state.generals[1]!, settle, YEAR)).toBe(44);
  });

  it('첩보, 계략, 숙련전환, 증축도 같은 개발비를 배수로 쓴다', () => {
    const state = commandWorld();
    const actor = { generalId: 1, tick: 5 * YEAR, unitSet: testUnits };
    expect(spyCost(state, actor)).toBe(90);
    expect(stratagemCost(state, actor)).toBe(150);
    expect(cityUpgradeGold(state, 0)).toEqual({ cost: 70_000, refund: 40_000 });
    expect(cityUpgradeGold(state, 5 * YEAR)).toEqual({ cost: 75_000, refund: 45_000 });
    const types = Object.keys(testUnits.armTypes).map(Number);
    state.generals[1]!.proficiency = { [types[0]!]: 10_000 };
    const convert = commandRegistry.get('convert_proficiency');
    if (!convert) return;
    const args = { srcArmType: types[0]!, destArmType: types[1]! };
    const after = applyEffects(state, convert.execute(state, actor, args, createRng('convert')).effects);
    expect(state.generals[1]!.gold - after.generals[1]!.gold).toBe(30);
    expect(state.generals[1]!.rice - after.generals[1]!.rice).toBe(30);
  });
});
