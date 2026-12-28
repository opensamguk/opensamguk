import { describe, expect, it } from 'vitest';
import { tacticalFixture, testUnits } from '../../test/tacticalFixture';
import { applyCityResourceInput } from '../cityResources/input';
import { closeCouncil, resolveBattleTurn } from './battle';
import { BattleOpenError, openTacticalBattle, settleTacticalBattle } from './world';

function defenseFixture(capital = true) {
  const { world } = tacticalFixture();
  delete world.campaign!.tactical;
  if (!capital) {
    world.cities[3]!.nationId = 2;
    world.nations[2]!.capitalCityKey = 3;
  }
  world.cityResources!.cities['2']!.rice = 10_000;
  world.cityResources!.cities['2']!.garrison = [{ crewType: 1100, troops: 100, train: 100, atmos: 100 }];
  return world;
}

function finishDefense(world: ReturnType<typeof defenseFixture>, moveDefender = false) {
  let battle = openTacticalBattle(
    world,
    101,
    world.campaign!.units.slice(0, 1),
    world.campaign!.units.slice(1),
    2,
    testUnits,
  );
  closeCouncil(battle);
  for (let turn = 0; turn < 30 && battle.phase !== 'ended'; turn++)
    battle = resolveBattleTurn(
      battle,
      battle.units.map((u) => ({
        unitId: u.id,
        action:
          moveDefender && turn === 0 && u.sourceId === 2
            ? { kind: 'move' as const, x: u.x - 1, y: u.y }
            : { kind: 'hold' as const },
      })),
      testUnits,
    );
  expect(battle).toMatchObject({ phase: 'ended', result: 'defend' });
  world.campaign!.tactical!.battles = [battle];
  const riceBeforeSettlement = world.cityResources!.cities['2']!.rice;
  const returnedRice = battle.sides.defend.riceOwners
    .filter((owner) => owner.kind === 'city')
    .reduce((sum, owner) => sum + owner.remaining, 0);
  settleTacticalBattle(world, battle);
  // 수비 SP 적재분은 기존처럼 환급하지 않고, 별도 군량의 잔량만 돌려준다.
  expect(world.cityResources!.cities['2']!.rice).toBe(riceBeforeSettlement + returnedRice);
  return battle;
}

describe('AC-INT-28 / AC-INT-18A 수비 SP와 행군 보급 정산', () => {
  it.each([true, false])('수도 여부 %s: 수비 생존 부곡은 같은 도시에서 다시 배속받는다', (capital) => {
    const world = defenseFixture(capital);
    const battle = finishDefense(world);
    const defender = battle.units.find((u) => u.sourceId === 2)!;
    expect(defender.troops).toBeGreaterThan(0);
    expect(defender.loadedSp).toBe(100);
    const allocated = applyCityResourceInput(world, { cityKey: 2, unitId: 2, crewType: 1100, amount: 10 }, 2, {
      tick: 101,
      userId: 'defender',
      userActive: true,
      armyTypes: [1100],
    });
    expect(allocated).toMatchObject({ ok: true });
    if (!allocated.ok) throw new Error(allocated.message);
    expect(allocated.state.campaign!.units.find((u) => u.id === 2)!.troops).toBe(defender.troops + 10);
    expect(world.campaign!.units.find((u) => u.id === 2)).not.toHaveProperty('supply');
  });

  it('다른 도시에서 수비한 원정 부곡은 기존 행군 보급의 잔량만 갱신한다', () => {
    const world = defenseFixture(false);
    world.cityResources!.cities['2']!.garrison = [];
    const unit = world.campaign!.units[1]!;
    const supply = {
      feature: 'march-supply-v1' as const,
      unit: 'SP' as const,
      loaded: 80,
      remaining: 65,
      originCityKey: 3,
    };
    unit.supply = { ...supply };
    const battle = finishDefense(world, true);
    const defender = battle.units.find((u) => u.sourceId === unit.id)!;
    expect(defender.sp).toBeLessThan(supply.remaining);
    expect(defender.loadedSp).toBe(supply.loaded);
    expect(unit.supply).toEqual({ ...supply, remaining: defender.sp });
  });

  it('같은 초기 상태와 명령은 전투 기록과 정산 상태가 같다', () => {
    const world = defenseFixture();
    const reloaded = structuredClone(world);
    expect(finishDefense(world)).toEqual(finishDefense(reloaded));
    expect(world).toEqual(reloaded);
  });
});

describe('AC-INT-32-5 전장 정산의 숙련, 사상자와 공성 기여', () => {
  function siegeWorld() {
    const world = defenseFixture(false);
    const battle = openTacticalBattle(
      world,
      101,
      world.campaign!.units.slice(0, 1),
      world.campaign!.units.slice(1),
      2,
      testUnits,
    );
    const attacker = battle.units.find((u) => u.side === 'attack')!;
    const defender = battle.units.find((u) => u.sourceId === 2)!;
    attacker.inflicted = 100;
    defender.inflicted = 50;
    attacker.siegeDamage = 1000;
    attacker.troops = attacker.troopsMax - 50;
    defender.troops = defender.troopsMax - 100;
    battle.phase = 'ended';
    battle.result = 'attack';
    return { world, battle, attacker, defender };
  }

  it('준 피해만큼 병종 숙련을 올리고 사상자를 두 도시에 남긴다', () => {
    const { world, battle, attacker, defender } = siegeWorld();
    settleTacticalBattle(world, battle);
    const armType = attacker.combat.traits!.armType;
    expect(world.generals[attacker.commanderId!]!.proficiency).toEqual({ [armType]: 100, 5: 900 });
    expect(world.generals[defender.commanderId!]!.proficiency).toEqual({ [armType]: 40 });
    expect(world.cities[2]!.warCasualties).toBe(90);
    expect(world.cities[attacker.originCityKey]!.warCasualties).toBe(60);
  });

  it('점령한 도시는 공성 기여가 앞선 국가가 받고 기여 기록을 비운다', () => {
    const { world, battle } = siegeWorld();
    world.nations[3] = { ...structuredClone(world.nations[1]!), id: 3, name: '선공국' };
    world.cities[2]!.conflict = { 3: 5000 };
    settleTacticalBattle(world, battle);
    expect(world.cities[2]).toMatchObject({ nationId: 3, conflict: {} });
    const direct = siegeWorld();
    settleTacticalBattle(direct.world, direct.battle);
    expect(direct.world.cities[2]!.nationId).toBe(direct.battle.sides.attack.nationId);
  });

  it('성벽을 무너뜨린 쪽의 공성 기여에는 5%를 더한다', () => {
    const { world, battle } = siegeWorld();
    world.nations[3] = { ...structuredClone(world.nations[1]!), id: 3, name: '선공국' };
    world.cities[2]!.conflict = { 3: 1020 };
    battle.siege!.defense = 0;
    settleTacticalBattle(world, battle);
    expect(world.cities[2]!.nationId).toBe(battle.sides.attack.nationId);
  });

  it('전장을 연 뒤의 장수 변화는 이미 잡은 전투 자질에 섞이지 않는다', () => {
    const world = defenseFixture(false);
    world.generals[1]!.proficiency = { 1: 5000 };
    const battle = openTacticalBattle(
      world,
      101,
      world.campaign!.units.slice(0, 1),
      world.campaign!.units.slice(1),
      2,
      testUnits,
    );
    const traits = battle.units.find((u) => u.sourceId === 1)!.combat.traits!;
    world.generals[1]!.proficiency = { 1: 9000 };
    expect(traits.proficiency).toEqual({ 1: 5000 });
  });
});

describe('AC-INT-31-1 원정 보급과 옛 행군 경로 정산', () => {
  const supply = {
    feature: 'march-supply-v1' as const,
    unit: 'SP' as const,
    loaded: 100,
    remaining: 60,
    originCityKey: 1,
  };
  function ended(result: 'attack' | 'defend', change?: (world: ReturnType<typeof tacticalFixture>['world']) => void) {
    const { world, battle } = tacticalFixture();
    change?.(world);
    world.campaign!.units[0]!.supply = { ...supply };
    battle.units[0]!.sp = 40;
    world.generals[1]!.movePath = [2, 3];
    battle.phase = 'ended';
    battle.result = result;
    if (result === 'attack') battle.units[1]!.troops = 0;
    settleTacticalBattle(world, battle);
    return world;
  }
  it('점령하지 못하고 자기 도시에 남은 부곡은 원정 보급이 풀린다', () => {
    const { world, battle } = tacticalFixture();
    world.campaign!.units[0]!.supply = { ...supply };
    battle.phase = 'ended';
    battle.result = 'defend';
    settleTacticalBattle(world, battle);
    expect(world.campaign!.units[0]).not.toHaveProperty('supply');
  });
  it('점령한 도시가 수도와 이어지면 원정 보급을 풀고 옛 행군 경로도 지운다', () => {
    const world = ended('attack');
    expect(world.generals[1]).toMatchObject({ cityKey: 2 });
    expect(world.cities[2]).toMatchObject({ nationId: 1, supplied: true });
    expect(world.generals[1]).not.toHaveProperty('movePath');
    expect(world.campaign!.units[0]).not.toHaveProperty('supply');
  });
  it('점령한 도시가 수도와 끊겼으면 남은 보급으로 원정을 이어 간다', () => {
    const world = ended('attack', (state) => {
      state.nations[1]!.capitalCityKey = 4;
      state.cities[1]!.nationId = null;
    });
    expect(world.cities[2]).toMatchObject({ nationId: 1, supplied: false });
    expect(world.campaign!.units[0]!.supply).toEqual({ ...supply, remaining: 40 });
  });
  it('성벽을 깎으면 수비도 절반만큼 줄고, 점령한 도시는 바로 성벽을 고쳐 쓴다', () => {
    const { world, battle } = tacticalFixture();
    Object.assign(world.cities[2]!, { defence: 800, wall: 900 });
    battle.phase = 'ended';
    battle.result = 'defend';
    battle.siege = { ...battle.siege!, defenseMax: 900, defense: 500 };
    settleTacticalBattle(world, battle);
    expect(world.cities[2]).toMatchObject({ wall: 500, defence: 600 });
    expect(ended('attack').cities[2]).toMatchObject({ defence: 500, wall: 500 });
    const large = ended('attack', (state) =>
      Object.assign(state.cities[2]!, { level: 7, defenceMax: 4000, wallMax: 900 }),
    );
    expect(large.cities[2]).toMatchObject({ defence: 1000, wall: 900 });
  });
  it('전투를 열지 못한 까닭을 코드로 구별한다', () => {
    const { world } = tacticalFixture();
    const open = (units = world.campaign!.units.slice(0, 1)) => {
      try {
        openTacticalBattle(world, 101, units, [], 2, testUnits);
      } catch (error) {
        return error instanceof BattleOpenError ? error.code : error;
      }
      return null;
    };
    expect(open()).toBe('BATTLE_BUSY');
    delete world.campaign!.tactical;
    expect(open([{ ...world.campaign!.units[0]!, crewType: 9999 }])).toBe('NO_UNIT_SET');
    delete world.campaign!.tactical;
    delete world.campaign!.supplyLedger;
    expect(open()).toBe('NO_ROUTE');
  });
});
