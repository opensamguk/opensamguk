import { rngFor } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { WorldState } from '../model/world';
import { chooseNationTurn } from '../npc';
import { capitalNote, capitalPlan, chooseCapital, nationCapital } from './capital';
import { applyEffects } from './effects';
import { runGeneralTurn } from './turn';

const actor = { generalId: 1, target: 'nation' as const, tick: 0 };
/** 도시1에서 도시4까지 한 줄로 이어진 자기 국가. */
function world(): WorldState {
  const state = commandWorld();
  for (const city of Object.values(state.cities)) Object.assign(city, { nationId: 1, supplied: true });
  return state;
}
const execute = (state: WorldState, cityKey: number, tick = 0) => {
  const denied = nationCapital.check(state, { ...actor, tick }, { cityKey });
  if (denied) throw new Error(denied.message);
  return applyEffects(state, nationCapital.execute(state, { ...actor, tick }, { cityKey }, rngFor('capital')).effects);
};

describe('AC-INT-32-6 천도의 준비 턴과 거리 비용', () => {
  it('한 칸마다 두 턴을 더 준비하고 국고 조건은 거리마다 두 배가 된다', () => {
    const state = world();
    expect([2, 3, 4].map((key) => capitalPlan(state, 1, key, 0))).toEqual([
      { distance: 1, turns: 3, gold: 200, rice: 2200 },
      { distance: 2, turns: 5, gold: 400, rice: 2400 },
      { distance: 3, turns: 7, gold: 800, rice: 2800 },
    ]);
    // 10년 뒤에는 개발비가 두 배다.
    expect(capitalPlan(state, 1, 2, 120 * TICKS_PER_MONTH)!.gold).toBe(400);
    expect(capitalNote(state, 1, 3, 0)).toBe(
      '5턴이 걸립니다. 국고에 금 400, 쌀 2,400 이상이 있어야 하지만 쓰지는 않습니다.',
    );
  });

  it('준비를 마친 턴에 수도를 옮기고 국고는 쓰지 않으며 걸린 턴만큼 경험과 공헌을 준다', () => {
    let state = world();
    const gold = state.nations[1]!.gold;
    for (let term = 1; term <= 4; term++) {
      state = execute(state, 3);
      expect(state.nations[1]!.capitalCityKey).toBe(1);
      expect(state.preparedTurns!.nations[1]![12]).toMatchObject({ commandKey: 'nation_capital', term });
    }
    state = execute(state, 3);
    expect(state.nations[1]).toMatchObject({ capitalCityKey: 3, gold });
    expect(state.generals[1]).toMatchObject({ experience: 25, dedication: 25 });
    expect(state.preparedTurns!.nations).toEqual({});
  });

  it('길이 없거나 보급이 끊기거나 국고가 모자라면 거절한다', () => {
    const code = (change: (state: WorldState) => void, cityKey = 3) => {
      const state = world();
      change(state);
      return nationCapital.check(state, actor, { cityKey })?.code;
    };
    expect(code(() => {})).toBeUndefined();
    expect(code((state) => (state.cities[2]!.nationId = 2))).toBe('NOT_ADJACENT');
    expect(code((state) => (state.cities[3]!.supplied = false))).toBe('NO_SUPPLY');
    expect(code((state) => (state.cities[1]!.supplied = false))).toBe('NO_SUPPLY');
    expect(code((state) => (state.nations[1]!.gold = 399))).toBe('NO_GOLD');
    expect(code((state) => (state.nations[1]!.rice = 2399))).toBe('NO_RICE');
    expect(code(() => {}, 1)).toBe('BAD_STATE');
    expect(code((state) => (state.cities[3]!.nationId = 2))).toBe('NOT_OWN_CITY');
  });

  it('수뇌도 자기 직책 칸으로 천도를 준비한다', () => {
    const state = world();
    Object.assign(state.generals[3]!, { nationId: 1, cityKey: 1, officerLevel: 9, userId: 'chief' });
    const slots = Array.from({ length: 12 }, () => ({ commandKey: 'nation_capital', args: { cityKey: 2 } }));
    state.officeTurns = { 1: { 9: slots } };
    const turn = runGeneralTurn(
      state,
      { generalId: 3, tick: 0, unitSet: testUnits },
      { commandKey: 'rest', args: {}, explicit: true },
      'capital',
      {},
      undefined,
      { offices: {} },
    );
    expect(turn.nation!.result).not.toHaveProperty('code');
    expect(turn.state.preparedTurns!.nations[1]![9]).toMatchObject({ commandKey: 'nation_capital', term: 1 });
  });

  it('NPC 군주는 붐비는 도시 쪽으로 한 칸씩 옮기고 준비하던 천도를 이어 간다', () => {
    let state = world();
    state.diplomacies = [{ nationA: 1, nationB: 2, state: 'WAR', untilTick: 0 }];
    delete state.nations[2];
    state.diplomacies = [];
    state.cities[4]!.population = 45_000;
    state.cities[4]!.agriculture = 1000;
    state.cities[3]!.population = 40_000;
    expect(chooseCapital(state, 1, 12)).toEqual({ cityKeys: [2], continuing: false });
    const choose = (view: WorldState) => chooseNationTurn(view, view.generals[1]!, rngFor('npc'), { tick: 0 }).chosen;
    expect(choose(state)).toMatchObject({ key: 'nation_capital', args: { cityKey: 2 } });
    state = execute(state, 2);
    expect(chooseCapital(state, 1, 12)).toEqual({ cityKeys: [2], continuing: true });
    expect(choose(state)).toMatchObject({ key: 'nation_capital', args: { cityKey: 2 }, score: 210 });
    // 수도가 이미 손꼽히는 도시면 옮기지 않는다.
    state.preparedTurns!.nations = {};
    state.nations[1]!.capitalCityKey = 3;
    expect(chooseCapital(state, 1, 12)).toBeNull();
  });
});
