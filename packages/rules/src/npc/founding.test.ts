import { rngFor, type Rng } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { TICKS_PER_MONTH } from '../clock/constants';
import { resolverForRuleFeatures } from '../ruleCommands';
import { chooseGeneralTurn } from './index';
import { chooseFoundingTurn, NPC_FOUNDING } from './founding';

const resolver = resolverForRuleFeatures(commandWorld());
const context = (tick = 100) => ({ tick, unitSet: testUnits, resolver });
/** 정해 둔 차례대로 next를 돌려준다. 남으면 0.99다. */
function rolls(...values: number[]): Rng {
  return { next: () => values.shift() ?? 0.99, int: (min) => min, pick: (rows) => rows[0]! };
}
function world() {
  const state = commandWorld();
  state.cities[3]!.level = 5;
  return state;
}
function band() {
  const state = world();
  state.nations[3] = { ...structuredClone(state.nations[1]!), id: 3, name: '장수4', level: 0, capitalCityKey: null };
  state.nationLifecycle!.nations['3'] = { sinceTick: 0, uprising: true };
  state.commandMeta = { nextNationId: 4, offers: {} };
  Object.assign(state.generals[4]!, { nationId: 3, officerLevel: 12 });
  return state;
}
const month = (count: number) => count * TICKS_PER_MONTH;

describe('AC-INT-32-6 NPC 거병과 건국', () => {
  it('시작 뒤 3년 안의 재야는 가까운 빈 소도시가 있을 때 드물게 거병한다', () => {
    const state = world(),
      ronin = state.generals[4]!;
    expect(chooseFoundingTurn(state, ronin, rolls(0.0224, 0.5), context())?.key).toBe('uprising');
    expect(chooseFoundingTurn(state, ronin, rolls(0.0226, 0.5), context())?.key).not.toBe('uprising');
    // 능력 평균보다 큰 수가 나오면 나서지 않는다.
    Object.assign(ronin, { leadership: 40, strength: 40, intel: 40 });
    expect(chooseFoundingTurn(state, ronin, rolls(0, 0.6), context())?.key).not.toBe('uprising');
    Object.assign(ronin, { leadership: 80, strength: 80, intel: 80 });
    expect(chooseFoundingTurn(state, ronin, rolls(0, 0.6), context(month(36)))?.key).not.toBe('uprising');
    // 다른 방랑군이 차지한 도시는 빈 도시로 세지 않는다.
    const taken = band();
    Object.assign(taken.generals[3]!, { nationId: null, officerLevel: 0, cityKey: 3 });
    expect(chooseFoundingTurn(taken, taken.generals[3]!, rolls(0, 0), context())?.key).not.toBe('uprising');
  });
  it('열에 셋은 나라를 찾고 나머지는 떠돌거나 세상을 둘러본다', () => {
    const state = world(),
      ronin = state.generals[4]!;
    expect(chooseFoundingTurn(state, ronin, rolls(0.9, 0.2, 0.9), context())?.key).toBe('join_random');
    expect(chooseFoundingTurn(state, ronin, rolls(0.9, 0.2, 0.1), context())?.key).toBe('travel');
    // 우리 이동은 남의 나라 도시로 들어가지 못한다.
    expect(chooseFoundingTurn(state, ronin, rolls(0.9, 0.5, 0.1), context())?.key).toBe('travel');
    state.cities[4]!.nationId = null;
    expect(chooseFoundingTurn(state, ronin, rolls(0.9, 0.5, 0.1), context())).toMatchObject({
      key: 'move',
      args: { cityKey: 4 },
    });
    ronin.affinity = NPC_FOUNDING.loner;
    expect(chooseFoundingTurn(state, ronin, rolls(0.9, 0.2, 0.9), context())?.key).toBe('travel');
  });
  it('두 명이 모인 방랑군 군주는 셋째 달부터 건국한다', () => {
    const state = band(),
      ruler = state.generals[4]!;
    Object.assign(state.generals[3]!, { nationId: 3, officerLevel: 1, cityKey: 3 });
    const chosen = chooseGeneralTurn(state, ruler, rngFor('band'), context(month(2))).chosen!;
    expect(chosen).toMatchObject({ key: 'found', args: { name: '장수4' } });
    expect(chooseGeneralTurn(state, ruler, rngFor('band'), context(month(1))).chosen!.key).not.toBe('found');
  });
  it('자리가 맞지 않으면 가까운 빈 소도시로 옮기고 사람이 없으면 해산한다', () => {
    const state = band(),
      ruler = state.generals[4]!;
    expect(chooseFoundingTurn(state, ruler, rolls(), context(month(2)))?.key).toBe('disband');
    ruler.cityKey = 4;
    expect(chooseFoundingTurn(state, ruler, rolls(), context(month(2)))).toMatchObject({
      key: 'move',
      args: { cityKey: 3 },
    });
  });
});
