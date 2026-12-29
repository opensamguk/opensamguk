import { rngFor } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { WorldState } from '../model/world';
import { resolverForRuleFeatures } from '../ruleCommands';
import { chooseGeneralTurn, chooseNationTurn, generalTurnCandidates } from './index';
import { npcAssignments } from './assignments';
import { runGeneralTurn } from '../commands/turn';
import { warFront } from './war';

const context = (tick = 100) => ({
  tick,
  unitSet: testUnits,
  resolver: resolverForRuleFeatures(commandWorld()),
  warp: true as const,
});
const month = (value: number) => value * TICKS_PER_MONTH;

// 길은 2-4-1-3이다. 2는 상대 나라, 4는 전선, 1은 후방이며 3도 주민이 많은 우리 후방이다.
function fixture(army: { troops?: number; train?: number; atmos?: number } = {}) {
  const world = commandWorld();
  world.cities[2]!.connections = [4];
  world.cities[4]!.connections = [2, 1];
  world.cities[1]!.connections = [4, 3];
  world.cities[3]!.connections = [1];
  world.cities[3]!.nationId = 1;
  for (const key of [1, 3, 4])
    Object.assign(world.cities[key]!, { supplied: true, population: 60000, populationMax: 400000 });
  Object.assign(world.cities[3]!, { population: 300000 });
  Object.assign(world.generals[1]!, { leadership: 80, politics: 10, charm: 50, crew: 0 });
  for (const key of ['1', '4'])
    Object.assign(world.cityResources!.cities[key]!, { gold: 100000, rice: 100000, garrison: [] });
  world.campaign!.units = [
    { id: 1, ownerId: 1, commanderId: 1, troops: 1500, crewType: 1100, train: 90, atmos: 90, ...army },
  ];
  world.campaign!.nextUnitId = 2;
  return world;
}
const candidates = (world: WorldState, tick?: number) =>
  generalTurnCandidates(world, world.generals[1]!, context(tick));
const warps = (world: WorldState, tick?: number) =>
  candidates(world, tick)
    .filter((row) => row.key === 'move')
    .map((row) => row.args.cityKey);

describe('AC-INT-31 원작 NPC 전방과 후방 워프', () => {
  it('병력과 훈련을 갖춘 장수는 전선 도시로 바로 옮긴다', () => {
    const world = fixture();
    expect(candidates(world)[0]).toMatchObject({ key: 'move', args: { cityKey: 4 }, warp: true });
    world.generals[1]!.cityKey = 3;
    const run = context().resolver!.run(
      world,
      { generalId: 1, tick: 100, unitSet: testUnits, warp: true },
      'move',
      { cityKey: 4 },
      rngFor('warp', 1),
    );
    if ('code' in run) throw new Error(run.message);
    const state = (run.effects[0] as { state: WorldState }).state;
    expect(state.generals[1]!.cityKey).toBe(4);
    expect(state.generals[1]!.movePath).toBeUndefined();
  });
  it('훈련이나 사기가 모자라면 옮기기 전에 먼저 가다듬는다', () => {
    expect(warps(fixture({ train: 80 }))).toEqual([]);
    expect(candidates(fixture({ train: 80 }))[0]).toMatchObject({ key: 'train', args: { unitId: 1 } });
  });
  it('보급이 끊긴 전선 도시로는 옮기지 않는다', () => {
    const world = fixture();
    world.cities[4]!.supplied = false;
    expect(warps(world)).toEqual([]);
  });
  it('주민이 모자란 도시에서는 병사를 모으지 않고 주민이 넉넉한 후방으로 옮긴다', () => {
    const world = fixture({ troops: 100 });
    world.cities[1]!.population = 58000;
    expect(candidates(world).map((row) => row.key)).not.toContain('recruit');
    expect(warps(world)).toEqual([3]);
    world.cities[3]!.population = 190000;
    expect(warps(world)).toEqual([]);
  });
  it('곧 배속받을 도시 병사가 있으면 후방으로 떠나지 않는다', () => {
    const world = fixture({ troops: 100 });
    world.cities[1]!.population = 58000;
    world.cityResources!.cities['1']!.garrison = [{ crewType: 1100, troops: 1500, train: 90, atmos: 90 }];
    expect(warps(world)).toEqual([]);
  });
  it('NPC의 차례를 실제로 실행하면 두 칸 떨어진 전선에 한 달 만에 닿는다', () => {
    const world = fixture();
    world.generals[1]!.cityKey = 3;
    const turn = runGeneralTurn(
      world,
      { generalId: 1, tick: 100, unitSet: testUnits },
      { commandKey: 'rest', args: {} },
      'warp',
      {},
      context().resolver,
    );
    expect(turn.commandKey).toBe('move');
    expect(turn.state.generals[1]!.cityKey).toBe(4);
  });
  it('지시와 조언에 쓰는 판단에는 한 번에 옮기는 이동이 없다', () => {
    const world = fixture();
    const { tick, unitSet, resolver } = context();
    const moves = generalTurnCandidates(world, world.generals[1]!, { tick, unitSet, resolver }).filter(
      (row) => row.key === 'move',
    );
    expect(moves).toMatchObject([{ args: { cityKey: 4 } }]);
    expect(moves[0]!.warp).toBeUndefined();
  });
  it('먼 후방의 빈손 통솔장은 전선으로 강행하지 않고 후방에서 병사를 모으며 조언도 같다', () => {
    const world = fixture({ troops: 100 });
    // 길은 2-4-1-3-5다. 5에서 전선 4까지 세 칸이다.
    world.cities[5] = { ...structuredClone(world.cities[3]!), cityKey: 5, name: '도시5', connections: [3] };
    world.cities[3]!.connections.push(5);
    world.cityResources!.cities['5'] = structuredClone(world.cityResources!.cities['1']!);
    world.logistics!.cities['5'] = {
      ...structuredClone(world.logistics!.cities['1']!),
      iron: 100,
      wood: 100,
      horses: 100,
    };
    Object.assign(world.generals[1]!, { cityKey: 5, gold: 100000 });
    const marches = (rows: ReturnType<typeof candidates>) => rows.filter((row) => row.key === 'forced_march');
    expect(marches(candidates(world))).toEqual([]);
    expect(candidates(world)[0]!.key).toBe('recruit');
    const { tick, unitSet, resolver } = context();
    const advice = generalTurnCandidates(world, world.generals[1]!, { tick, unitSet, resolver });
    expect(marches(advice)).toEqual([]);
  });
  it('사람은 한 번에 옮길 수 없고 조언에도 나오지 않는다', () => {
    const world = fixture();
    world.generals[1]!.userId = 'person';
    expect(candidates(world).some((row) => row.warp)).toBe(false);
    expect(
      context().resolver!.precheck(world, { generalId: 1, tick: 100, warp: true }, 'move', { cityKey: 4 }),
    ).toMatchObject({ code: 'BAD_ARGS' });
  });
});

describe('AC-INT-31 원작 전선과 개전 시점', () => {
  const peaceful = (months: number) => {
    const world = fixture();
    world.generals[1]!.cityKey = 4;
    world.presetRules = {
      ...world.presetRules!,
      npc: { ...world.presetRules?.npc, aggression: 1 },
      protection: { ...world.presetRules?.protection, peaceMonths: months },
    } as NonNullable<WorldState['presetRules']>;
    return world;
  };
  it('선전포고가 다섯 달 넘게 남으면 그 상대의 전선에 모이지 않는다', () => {
    const world = fixture();
    world.diplomacies = [{ nationA: 1, nationB: 2, state: 'DECLARED', untilTick: month(9) }];
    expect(warFront(world, 1, 0)).toMatchObject({ preparing: false, cities: new Set() });
    expect(warFront(world, 1, month(1))).toMatchObject({ preparing: true, cities: new Set() });
    expect(warFront(world, 1, month(4))).toMatchObject({ preparing: true, cities: new Set([4]), targets: new Set() });
  });
  it('적과 맞닿은 전선만 위협받는 곳으로 보고, 빈 땅만 맞댄 전선은 넣지 않는다', () => {
    const world = fixture();
    expect(warFront(world, 1, 0).threatened).toEqual(new Set([4]));
    world.diplomacies = [];
    world.cities[2]!.nationId = null;
    expect(warFront(world, 1, 0)).toMatchObject({ cities: new Set([4]), threatened: new Set() });
  });
  it('보호 기간이 끝나기 일곱 달 전까지는 내정만 하고, 그 뒤에는 병력만 준비한다', () => {
    const world = peaceful(36);
    expect(warFront(world, 1, month(29) - 1)).toMatchObject({ preparing: false, cities: new Set() });
    const ready = warFront(world, 1, month(29));
    expect(ready).toMatchObject({ preparing: true, cities: new Set([4]), targets: new Set() });
    expect(warFront(world, 1, month(36)).targets).toEqual(new Set([2]));
  });
  it('보호 기간에는 거절될 출병을 고르지 않아 턴을 버리지 않는다', () => {
    const world = peaceful(36);
    for (const tick of [0, month(12), month(29), month(36) - 1]) {
      const rows = candidates(world, tick);
      expect(rows.map((row) => row.key)).not.toContain('attack');
      const chosen = chooseGeneralTurn(world, world.generals[1]!, rngFor('peace', tick), context(tick)).chosen!;
      expect(
        context(tick).resolver!.precheck(world, { generalId: 1, tick, unitSet: testUnits }, chosen.key, chosen.args),
      ).toBeNull();
    }
    expect(candidates(world, month(36))[0]!.key).toBe('attack');
  });
});

describe('AC-INT-31 원작 군량 부족', () => {
  it('나라 도시들의 군량을 더해 2,000보다 적으면 열에 일곱은 출병을 쉬고, 넉넉하면 난수를 더 쓰지 않는다', () => {
    const world = fixture();
    world.generals[1]!.cityKey = 4;
    const attacks = (rice: number, tries: number) => {
      for (const key of ['1', '3', '4']) world.cityResources!.cities[key]!.rice = key === '4' ? rice : 0;
      return Array.from(
        { length: tries },
        (_, i) => chooseGeneralTurn(world, world.generals[1]!, rngFor('rice', i), context()).chosen!.key,
      ).filter((key) => key === 'attack').length;
    };
    expect(attacks(2000, 10)).toBe(10);
    const low = attacks(1999, 100);
    expect(low).toBeGreaterThan(18);
    expect(low).toBeLessThan(42);
  });
});

describe('AC-INT-31 원작 NPC 구출, 후방, 전방 발령', () => {
  // 1은 군주, 4는 옮길 장수다.
  const court = (cityKey: number, troops = 0, drill = 90) => {
    const world = fixture();
    Object.assign(world.generals[1]!, { officerLevel: 12, userId: null });
    Object.assign(world.generals[4]!, { nationId: 1, cityKey, leadership: 80, officerLevel: 1 });
    world.campaign!.units = troops
      ? [{ id: 1, ownerId: 4, commanderId: 4, troops, crewType: 1100, train: drill, atmos: 40 }]
      : [];
    world.nations[1]!.gold = 0;
    return world;
  };
  const assigned = (world: WorldState, tick = 100) =>
    npcAssignments(world, world.generals[1]!, tick).map((row) => [row.generalId, row.cityKey, row.score]);
  it('남의 땅에 있는 장수를 보급되는 자기 도시로 부른다', () => {
    expect(assigned(court(2))).toEqual([
      [4, 1, 95],
      [4, 3, 95],
      [4, 4, 95],
    ]);
  });
  it('주민이 모자란 도시의 빈손 장수를 후방으로 보내고 선전포고 기간에는 보내지 않는다', () => {
    const world = court(4);
    expect(assigned(world)).toEqual([[4, 3, 90]]);
    world.diplomacies = [{ nationA: 1, nationB: 2, state: 'DECLARED', untilTick: month(2) }];
    expect(assigned(world)).toEqual([]);
  });
  it('병력과 훈련을 갖춘 후방 장수를 전선으로 보낸다', () => {
    expect(assigned(court(1, 1500))).toEqual([[4, 4, 45]]);
    expect(assigned(court(1, 1500, 89))).toEqual([]);
    expect(assigned(court(4, 1500))).toEqual([]);
  });
  it('휘하로 묶인 장수와 군주 자신은 옮기지 않는다', () => {
    const world = court(2);
    world.campaign!.links = [{ personId: 4, masterId: 1 }] as NonNullable<WorldState['campaign']>['links'];
    world.generals[1]!.cityKey = 2;
    expect(assigned(world)).toEqual([]);
  });
  it('군주가 고른 발령이 실제로 장수를 옮긴다', () => {
    const world = court(4);
    const chosen = chooseNationTurn(world, world.generals[1]!, rngFor('assign', 1), context()).chosen!;
    expect(chosen).toMatchObject({ key: 'nation_assign', args: { generalId: 4, cityKey: 3 } });
  });
});
