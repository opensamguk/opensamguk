import { resolverForRuleFeatures } from '../ruleCommands';
import { describe, expect, it } from 'vitest';
import { rngFor } from '@opensamguk/shared';
import { commandWorld as baseWorld, testUnits } from '../../test/commandFixture';
import { commandRegistry } from '../commands/registry';
import { runGeneralTurn } from '../commands/turn';
import { BALANCE } from '../balance';
import { chooseGeneralTurn, chooseNationTurn, generalTurnCandidates } from './index';

function commandWorld() {
  const world = baseWorld();
  Object.assign(world.logistics!.cities['1']!, { iron: 1000, wood: 1000, horses: 1000 });
  Object.assign(world.cityResources!.cities['1']!, { gold: 100000, rice: 100000 });
  world.cities[1]!.defence = world.cities[1]!.defenceMax;
  // 원작 NPC는 주민이 5만 넘게 남는 도시에서만 병사를 모은다.
  Object.assign(world.cities[1]!, { population: 200000, populationMax: 400000 });
  return world;
}

const context = { tick: 100, unitSet: testUnits, resolver: resolverForRuleFeatures(commandWorld()) };
function rearWorld() {
  const world = commandWorld();
  world.diplomacies = [];
  world.campaign!.units = [];
  world.cities[1]!.connections = [4];
  // 전쟁이 없으면 빈 땅 3과 맞닿은 4가 전선이다.
  world.cities[4]!.connections = [1, 3];
  world.cities[4]!.supplied = true;
  return world;
}
describe('AC-M1-17 NPC 판단', () => {
  it('AC-M3-13 사람 후보도 실제 소유권으로 검사하고 NPC 자동 선택은 계속 막는다', () => {
    const world = commandWorld();
    world.generals[1]!.userId = 'human';
    const before = structuredClone(world),
      general = world.generals[1]!;
    const candidates = generalTurnCandidates(world, general, context);
    expect(candidates.length).toBeGreaterThan(0);
    for (const candidate of candidates)
      expect(
        context.resolver!.get(candidate.key)!.check(world, { ...context, generalId: general.id }, candidate.args),
      ).toBeNull();
    expect(chooseGeneralTurn(world, general, rngFor('human-advice'), context)).toEqual({
      chosen: null,
      candidates: [],
    });
    expect(world).toEqual(before);
  });

  it('AC-M3-13 후보 분리 뒤에도 NPC는 기존 동률 후보에서 RNG를 한 번만 소비한다', () => {
    const world = commandWorld(),
      general = world.generals[1]!;
    const candidates = generalTurnCandidates(world, general, context);
    const actual = rngFor('npc-candidate-reuse'),
      expected = rngFor('npc-candidate-reuse');
    expect(chooseGeneralTurn(world, general, actual, context)).toEqual({
      candidates,
      chosen: expected.pick(candidates.filter((candidate) => candidate.score === candidates[0]!.score)),
    });
    expect(actual.next()).toBe(expected.next());
  });

  it('잘못된 휴식 인자는 빈 슬롯으로 바꾸지 않고 실패시킨다', () => {
    const world = commandWorld();
    world.nationTurns = { 1: [{ commandKey: 'nation_rest', args: { invalid: true } }] };
    const turn = runGeneralTurn(
      world,
      { ...context, generalId: 1 },
      { commandKey: 'rest', args: { invalid: true } },
      'npc',
    );
    expect(turn.result).toMatchObject({ code: 'BAD_ARGS' });
    expect(turn.nation?.result).toMatchObject({ code: 'BAD_ARGS' });
    expect(turn.commandKey).toBe('rest');
  });
  it('재야 장수는 임관 후보와 점수, 이유를 돌려주고 자기 차례에는 원작의 비율로 고른다', () => {
    const world = commandWorld();
    const decision = chooseGeneralTurn(world, world.generals[4]!, rngFor('npc'), context);
    expect(decision.candidates[0]?.key).toBe('join');
    expect(['join_random', 'move', 'scout_talent', 'travel', 'uprising']).toContain(decision.chosen?.key);
    expect(decision.candidates.every((c) => Number.isFinite(c.score) && c.reason.length > 0)).toBe(true);
  });
  it('적 접경에서 병력이 없으면 모병하고 준비가 끝나면 출병한다', () => {
    const world = commandWorld();
    world.campaign!.units = world.campaign!.units.filter((unit) => unit.ownerId !== 1);
    expect(chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), context).chosen?.key).toBe('recruit');
    world.campaign!.units.push({
      id: 4,
      ownerId: 1,
      commanderId: 1,
      troops: 10000,
      crewType: 1100,
      train: 100,
      atmos: 100,
    });
    world.campaign!.nextUnitId = 5;
    expect(chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), context).chosen).toMatchObject({
      key: 'attack',
      args: { cityKey: 2 },
    });
  });
  it('준비를 마쳤지만 출병 대상이 없는 전선 장수는 이웃 전선으로 이동하지 않는다', () => {
    const world = commandWorld();
    world.diplomacies = [];
    world.cities[1]!.connections.push(4);
    world.cities[4]!.connections = [1, 2];
    world.cities[4]!.supplied = true;
    expect(commandRegistry.get('move')!.check(world, { ...context, generalId: 1 }, { cityKey: 4 })).toBeNull();
    const decision = chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), context);
    expect(decision.candidates.some((c) => c.key === 'attack' || c.key === 'move')).toBe(false);
    expect(decision.chosen?.key).not.toBe('move');
  });
  it('병사를 모으지 않는 후방 장수는 전선으로 이동할 수 있어도 부족한 내정을 먼저 채운다', () => {
    const world = rearWorld();
    world.generals[1]!.leadership = 39;
    const decision = chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), context);
    const move = decision.candidates.find((c) => c.key === 'move');
    expect(move).toMatchObject({ args: { cityKey: 4 }, score: 140 });
    expect(commandRegistry.get(decision.chosen!.key)!.category).toBe('domestic');
    expect(decision.chosen!.score).toBeGreaterThan(move!.score);
    expect(decision.chosen!.reason).toBe('후방에서는 전선 이동보다 부족한 내정을 먼저 채운다.');
  });
  it('후방의 빈손 통솔장은 걸어서 전선에 가지 않고 그 도시에서 병사를 모은다', () => {
    const world = rearWorld();
    const decision = chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), { ...context, warp: true });
    expect(decision.candidates.some((c) => c.key === 'move')).toBe(false);
    expect(decision.chosen?.key).toBe('recruit');
  });
  it('내정을 모두 채운 후방 장수는 자기 영토를 따라 전선으로 이동한다', () => {
    const world = rearWorld();
    world.generals[1]!.leadership = 39;
    const city = world.cities[1]!;
    city.agriculture = city.agricultureMax;
    city.commerce = city.commerceMax;
    city.security = city.securityMax;
    city.population = city.populationMax;
    city.defence = city.defenceMax;
    city.wall = city.wallMax;
    city.trust = BALANCE.MAX_TRUST;
    world.nations[1]!.tech = BALANCE.MAX_TECH;
    expect(chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), context).chosen).toMatchObject({
      key: 'move',
      args: { cityKey: 4 },
      reason: '후방에서 자기 영토를 따라 가까운 전선으로 한 칸 이동한다.',
    });
  });
  it('후보는 모두 같은 Actor로 check를 통과하고 판단은 입력을 바꾸지 않는다', () => {
    const world = commandWorld();
    const before = structuredClone(world);
    const general = world.generals[1]!;
    const decision = chooseGeneralTurn(world, general, rngFor('npc'), context);
    for (const c of decision.candidates)
      expect(context.resolver!.get(c.key)!.check(world, { ...context, generalId: general.id }, c.args)).toBeNull();
    expect(world).toEqual(before);
    expect(chooseGeneralTurn(world, general, rngFor('npc'), context)).toEqual(decision);
  });
  it('사람 장수는 판단하거나 대신 실행하지 않고 NPC의 지정 명령도 보존한다', () => {
    const world = commandWorld();
    world.generals[1]!.userId = 'human';
    expect(chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), context)).toEqual({
      chosen: null,
      candidates: [],
    });
    expect(chooseNationTurn(world, world.generals[1]!, rngFor('npc'), context).chosen).toBeNull();
    expect(
      runGeneralTurn(world, { ...context, generalId: 1 }, { commandKey: 'rest', args: {} }, 'npc').commandKey,
    ).toBe('rest');
    world.generals[1]!.userId = null;
    expect(
      runGeneralTurn(world, { ...context, generalId: 1 }, { commandKey: 'heal', args: {} }, 'npc').commandKey,
    ).toBe('heal');
  });
  it('군주는 접경국에 선포하고 포상하며 사람 국가는 대행하지 않는다', () => {
    const world = commandWorld();
    world.diplomacies = [];
    expect(chooseNationTurn(world, world.generals[1]!, rngFor('npc'), context).chosen?.key).toBe('nation_declare');
    world.diplomacies = [{ nationA: 1, nationB: 2, state: 'WAR', untilTick: 0 }];
    world.generals[1]!.gold = 0;
    expect(chooseNationTurn(world, world.generals[1]!, rngFor('npc'), context).chosen?.key).toBe('nation_reward');
    world.nations[1]!.isNpc = false;
    expect(chooseNationTurn(world, world.generals[1]!, rngFor('npc'), context).chosen).toBeNull();
  });
  it('국가 포상 뒤 장수 명령을 다시 판단하고 수렴 보조는 출병 점수만 바꾼다', () => {
    const world = commandWorld();
    world.generals[1]!.gold = 0;
    world.campaign!.units = world.campaign!.units.filter((unit) => unit.ownerId !== 1);
    const turn = runGeneralTurn(
      world,
      { ...context, generalId: 1 },
      { commandKey: 'rest', args: {} },
      'npc',
      {},
      context.resolver,
    );
    expect(turn.nation?.commandKey).toBe('nation_reward');
    expect(turn.commandKey).toBe('recruit');
    world.campaign!.units.push({
      id: 4,
      ownerId: 1,
      commanderId: 1,
      troops: 10000,
      crewType: 1100,
      train: 100,
      atmos: 100,
    });
    world.campaign!.nextUnitId = 5;
    const late = { ...context, tick: 50 * 12 * 10000 };
    const off = chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), { ...late, convergence: false });
    const on = chooseGeneralTurn(world, world.generals[1]!, rngFor('npc'), late);
    expect(on.candidates.find((c) => c.key === 'attack')?.score).toBe(
      (off.candidates.find((c) => c.key === 'attack')?.score ?? 0) + 2,
    );
  });
});
