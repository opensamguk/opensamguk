import { describe, expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { resolverForRuleFeatures } from '../ruleCommands';
import { generalTurnCandidates } from './index';
import { readyToAttack, warFront } from './war';

const context = { tick: 100, unitSet: testUnits, resolver: resolverForRuleFeatures(commandWorld()) };
// 길은 1-2-3-4로 이어지고 1과 4는 우리 도시, 2는 상대 나라, 3은 빈 땅이다.
function fixture(army: { troops?: number; train?: number; atmos?: number } = {}, leadership = 80) {
  const world = commandWorld();
  Object.assign(world.generals[1]!, { leadership, politics: 10, charm: 50, crew: 0 });
  Object.assign(world.cityResources!.cities['1']!, { gold: 100000, rice: 100000 });
  world.campaign!.units = [
    { id: 1, ownerId: 1, commanderId: 1, troops: 1500, crewType: 1100, train: 90, atmos: 90, ...army },
  ];
  world.campaign!.nextUnitId = 2;
  return world;
}
const candidates = (world: ReturnType<typeof fixture>) => generalTurnCandidates(world, world.generals[1]!, context);
const keys = (world: ReturnType<typeof fixture>) => candidates(world).map((row) => row.key);

describe('AC-INT-31-1 NPC 출병 판단', () => {
  it('병력 1500, 훈련 90, 사기 90을 모두 갖춘 뒤에만 출병한다', () => {
    expect(keys(fixture())).toContain('attack');
    expect(keys(fixture({ troops: 44 }))).not.toContain('attack');
    expect(keys(fixture({ troops: 1499 }))).not.toContain('attack');
    expect(keys(fixture({ train: 89 }))).not.toContain('attack');
    expect(keys(fixture({ atmos: 89 }))).not.toContain('attack');
  });
  it('함께 출병할 부곡 가운데 하나라도 준비가 모자라면 그 부곡부터 가다듬는다', () => {
    const world = fixture();
    world.campaign!.units.push({
      id: 2,
      ownerId: 1,
      commanderId: 1,
      troops: 500,
      crewType: 1100,
      train: 90,
      atmos: 40,
    });
    world.campaign!.nextUnitId = 3;
    expect(keys(world)).not.toContain('attack');
    expect(candidates(world)[0]).toMatchObject({ key: 'morale', args: { unitId: 2 } });
  });
  it('통솔 40이 안 되는 장수는 병력이 있어도 나서지 않는다', () => {
    const ready = [{ troops: 3900, train: 100, atmos: 100 }];
    expect(readyToAttack(39, ready)).toBe(false);
    expect(readyToAttack(40, ready)).toBe(true);
  });
  it('공격 성향이 높은 규칙표는 훈련과 사기 하한만 그만큼 낮추고 병력 하한은 그대로 둔다', () => {
    const army = (troops: number, drill: number) => [{ troops, train: drill, atmos: drill }];
    expect(readyToAttack(80, army(1500, 60), 1.5)).toBe(true);
    expect(readyToAttack(80, army(1500, 59), 1.5)).toBe(false);
    expect(readyToAttack(80, army(1499, 100), 1.5)).toBe(false);
    expect(readyToAttack(80, army(1500, 90), 0.5)).toBe(true);
  });
  it('준비를 마치면 다른 준비보다 출병을 먼저 고른다', () => {
    expect(candidates(fixture())[0]).toMatchObject({ key: 'attack', args: { cityKey: 2 } });
  });
  it('교전국과 맞닿았으면 빈 땅을 치지 않고, 전쟁이 없을 때만 빈 땅을 친다', () => {
    const world = fixture();
    world.cities[1]!.connections = [2, 3];
    const targets = () =>
      candidates(world)
        .filter((row) => row.key === 'attack')
        .map((row) => row.args.cityKey);
    expect(targets()).toEqual([2]);
    world.diplomacies = [];
    expect(targets()).toEqual([3]);
  });
  it('선전포고 중에는 맞닿은 도시에 모이기만 하고 치지 않는다', () => {
    const world = fixture();
    world.diplomacies = [{ nationA: 1, nationB: 2, state: 'DECLARED', untilTick: 50000 }];
    const front = warFront(world, 1);
    expect([...front.cities]).toEqual([1]);
    expect(front.targets.size).toBe(0);
    expect(keys(world)).not.toContain('attack');
  });
  it('교전국과 맞닿지 않았으면 길을 내려고 빈 땅을 친다', () => {
    const world = fixture();
    world.cities[1]!.connections = [3];
    world.cities[4]!.connections = [3];
    const front = warFront(world, 1);
    expect([...front.targets]).toEqual([null]);
    expect([...front.cities].sort()).toEqual([1, 4]);
  });
  it('전쟁 중 후방 장수는 후방에서 병력을 갖추고, 갖춘 뒤에는 교전 전선으로 먼저 옮긴다', () => {
    const rear = (army: Parameters<typeof fixture>[0]) => {
      const world = fixture(army);
      world.cities[1]!.connections = [3, 4];
      world.cities[4]!.connections = [1, 2];
      world.cities[2]!.connections = [4];
      world.cities[4]!.supplied = true;
      return world;
    };
    // 1은 빈 땅과 맞닿았지만 교전 전선은 4다.
    expect([...warFront(rear({}), 1).cities]).toEqual([4]);
    expect(candidates(rear({}))[0]).toMatchObject({ key: 'move', args: { cityKey: 4 } });
    expect(keys(rear({}))).not.toContain('attack');
    expect(candidates(rear({ troops: 200, atmos: 30 }))[0]!.key).toBe('morale');
  });
});
