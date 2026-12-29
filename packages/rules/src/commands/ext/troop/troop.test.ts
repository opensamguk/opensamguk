import { describe, expect, it } from 'vitest';
import { commandWorld } from '../../../../test/commandFixture';
import { resolverForRuleFeatures } from '../../../ruleCommands';
import { runGeneralTurn } from '../../turn';
import { troopExpel } from './expel';
import { troopGather } from './gather';
import { rngFor } from '@opensamguk/shared';
import { applyEffects } from '../../effects';
import type { WorldState } from '../../../model/world';

// 2번과 3번을 1번의 부대원으로 두고 다른 도시에 세운다.
function troopWorld() {
  const world = commandWorld();
  for (const id of [2, 3]) Object.assign(world.generals[id]!, { nationId: 1, cityKey: 3 });
  world.ext!.troop = { troops: { 1: { leaderId: 1, nationId: 1, name: '선봉', members: [2, 3] } } };
  return world;
}
const actor = { generalId: 1, tick: 100 };
const gather = (world: WorldState) => {
  const result = troopGather.execute(world, actor, {}, rngFor('troop'));
  return { result, state: applyEffects(world, result.effects) };
};

describe('AC-INT-32-5 부대 명령 (devsam che_집합, che_부대탈퇴지시)', () => {
  it('집합은 다른 도시의 부대원을 데려오고 경험 70, 공헌 100과 통솔 경험 1을 준다', () => {
    const world = troopWorld();
    world.generals[2]!.movePath = [2, 4];
    const { result, state } = gather(world);
    expect([2, 3].map((id) => state.generals[id]!.cityKey)).toEqual([1, 1]);
    expect(state.generals[2]).not.toHaveProperty('movePath');
    expect(state.generals[1]!.experience - world.generals[1]!.experience).toBe(70);
    expect(state.generals[1]!.dedication - world.generals[1]!.dedication).toBe(100);
    expect(result.reports!.map(({ generalId, text }) => [generalId, text])).toEqual([
      [2, '선봉 부대원 집합: 도시1'],
      [3, '선봉 부대원 집합: 도시1'],
    ]);
    const command = { commandKey: 'troop_gather', args: {} };
    const turn = runGeneralTurn(world, actor, command, 'troop', {}, resolverForRuleFeatures(world));
    expect(turn.state.generals[1]!.statExperience!.leadership).toBe(1);
  });

  it('부대장이 아니거나 부대원이 없거나 보급이 끊긴 도시에서는 집합하지 못한다', () => {
    const world = troopWorld();
    expect(troopGather.check(world, { ...actor, generalId: 4 }, {})).not.toBeNull();
    world.ext!.troop = { troops: { 1: { leaderId: 1, nationId: 1, name: '선봉', members: [] } } };
    expect(troopGather.check(world, actor, {})).toMatchObject({ code: 'BAD_STATE' });
    const cut = troopWorld();
    cut.cities[1]!.supplied = false;
    expect(troopGather.check(cut, actor, {})).toMatchObject({ code: 'NO_SUPPLY' });
  });

  it('탈퇴 지시는 고른 부대원만 빼고 그 장수에게 알린다', () => {
    const world = troopWorld();
    const result = troopExpel.execute(world, actor, { generalId: 2 }, rngFor('troop'));
    const state = applyEffects(world, result.effects);
    expect(state.ext!.troop).toEqual({ troops: { 1: { leaderId: 1, nationId: 1, name: '선봉', members: [3] } } });
    expect(result.reports).toMatchObject([{ generalId: 2 }]);
    expect(result.reports![0]!.text).toContain('부대를 떠나라는 지시를 받았습니다.');
  });

  it('자신, 부대장, 부대가 없는 장수, 다른 국가 장수에게는 탈퇴를 지시하지 못한다', () => {
    const world = troopWorld();
    world.ext!.troop = { troops: { 2: { leaderId: 2, nationId: 1, name: '후위', members: [] } } };
    for (const generalId of [1, 2, 3]) expect(troopExpel.check(world, actor, { generalId })).not.toBeNull();
    world.generals[4]!.nationId = 2;
    expect(troopExpel.check(world, actor, { generalId: 4 })).toMatchObject({ code: 'BAD_TARGET' });
  });
});
