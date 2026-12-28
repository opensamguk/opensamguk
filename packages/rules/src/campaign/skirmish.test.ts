import { describe, expect, it } from 'vitest';
import { rngFor } from '@opensamguk/shared';
import { battleTacticsStats } from '../battle/tactics';
import { equipmentBattleEffects } from '../equipment/battle';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { deepFreeze } from '../personnel/testFixture';
import { simulateBattle } from '../battle/simulate';
import { commanderBattleModifiers } from '../general/fiveStatsBattle';
import { STANDARD_EQUIPMENT_CONFIG } from '../equipment/catalog';
import { initialEquipment } from '../equipment/state';
import { TEST_EQUIPMENT_CONFIG } from '../equipment/testFixture';
import { emptyCampaignState } from './state';
import { emptyCityResourcesState } from '../cityResources/state';
import { fightCampaignCityGarrison, fightCampaignUnits, fightCampaignWall } from './skirmish';

function fixture() {
  const world = commandWorld();
  for (const general of Object.values(world.generals))
    Object.assign(general, { politics: 60, charm: 55, crew: 0, rice: 5000 });
  Object.assign(world.generals[1]!, { nationId: 1, cityKey: 1, userId: 'owner', leadership: 0, strength: 0 });
  Object.assign(world.generals[2]!, {
    nationId: 1,
    cityKey: 1,
    userId: null,
    officerLevel: 1,
    leadership: 80,
    strength: 90,
  });
  Object.assign(world.generals[3]!, { nationId: 2, cityKey: 2, leadership: 70, strength: 60 });
  world.campaign = emptyCampaignState(world, 'battle-seed', 'sourced-fixture');
  world.campaign.links = [{ masterId: 1, personId: 2, relation: 'LIEUTENANT' }];
  world.campaign.units = [
    { id: 1, ownerId: 1, commanderId: 2, troops: 1000, crewType: 1100, train: 80, atmos: 80 },
    { id: 2, ownerId: 3, commanderId: 3, troops: 1000, crewType: 1100, train: 80, atmos: 80 },
  ];
  world.campaign.nextUnitId = 3;
  return world;
}
const rng = () => rngFor('battle-test', 'skirmish', 1);
describe('AC-INT-09 부곡별 실제 교전·군량', () => {
  it('AC-P2-12 장비는 소유자가 아닌 실제 지휘관에게 적용하고 기본 능력치를 보존한다', () => {
    const world = fixture();
    world.equipment = initialEquipment(STANDARD_EQUIPMENT_CONFIG);
    Object.assign(world.generals[2]!, { leadership: 100, strength: 100 });
    const plain = fightCampaignUnits(world, 1, 2, testUnits, rng());
    world.equipment.generals['1'] = { horse: 'horse_06', weapon: 'weapon_06' };
    const ownerOnly = fightCampaignUnits(world, 1, 2, testUnits, rng());
    expect(ownerOnly.attacker).toEqual(plain.attacker);
    expect(ownerOnly.defender).toEqual(plain.defender);
    world.equipment.generals['2'] = { horse: 'horse_06', weapon: 'weapon_06' };
    const before = structuredClone(world);
    const equipped = fightCampaignUnits(deepFreeze(world), 1, 2, testUnits, rng());
    expect([equipped.attacker, equipped.defender]).not.toEqual([plain.attacker, plain.defender]);
    expect(equipped.state.generals[2]).toMatchObject({ leadership: 100, strength: 100 });
    expect(world).toEqual(before);
  });
  it('INT-26 탁주는 교전 지휘관과 수비 장수에게 한 번씩 적용되고 소유자 장비는 보존된다', () => {
    const world = fixture();
    world.equipment = initialEquipment({ ...STANDARD_EQUIPMENT_CONFIG, treatmentTool: true, moraleTool: true });
    const held = { tool: { key: 'tool_02', charges: 1 } } as const;
    world.equipment.generals = { '1': held, '2': { ...held, horse: 'horse_01' }, '3': held };
    const manuallyRaised = structuredClone(world);
    manuallyRaised.campaign!.units[0]!.atmos = 100;
    manuallyRaised.campaign!.units[1]!.atmos = 100;
    delete manuallyRaised.equipment!.generals['2']!.tool;
    delete manuallyRaised.equipment!.generals['3'];
    const result = fightCampaignUnits(deepFreeze(world), 1, 2, testUnits, rng());
    expect(result).toEqual(fightCampaignUnits(manuallyRaised, 1, 2, testUnits, rng()));
    expect(result.state.equipment!.generals).toEqual({ '1': held, '2': { horse: 'horse_01' } });
  });

  it('AC-P2-12 미장착 부곡은 확장 전과 같은 전투 결과와 난수 위치를 유지한다', () => {
    const plain = fixture(),
      equipped = structuredClone(plain),
      firstRng = rng(),
      secondRng = rng();
    plain.equipment = initialEquipment(TEST_EQUIPMENT_CONFIG);
    equipped.equipment = initialEquipment(STANDARD_EQUIPMENT_CONFIG);
    const baseline = fightCampaignUnits(plain, 1, 2, testUnits, firstRng);
    const result = fightCampaignUnits(equipped, 1, 2, testUnits, secondRng);
    expect(result.attacker).toEqual(baseline.attacker);
    expect(result.defender).toEqual(baseline.defender);
    expect(secondRng.next()).toBe(firstRng.next());
    delete result.state.equipment;
    delete baseline.state.equipment;
    expect(result.state).toEqual(baseline.state);
  });
  it('동일 시드로 같은 피해를 재현하며 소유자 쌀만 한 번 차감하고 장수 병력을 만들지 않는다', () => {
    const world = fixture(),
      before = structuredClone(world);
    const first = fightCampaignUnits(deepFreeze(world), 1, 2, testUnits, rng());
    expect(fightCampaignUnits(world, 1, 2, testUnits, rng())).toEqual(first);
    expect(first.state.generals[1]!.rice).toBe(4990);
    expect(first.state.generals[2]!.rice).toBe(5000);
    expect(first.state.generals[3]!.rice).toBe(4990);
    expect(first.state.campaign!.units[0]!.troops).toBe(first.attacker.crew);
    expect(first.state.campaign!.units[1]!.troops).toBe(first.defender.crew);
    expect(Object.values(first.state.generals).every((general) => general.crew === 0)).toBe(true);
    expect(world).toEqual(before);
  });
  it('소유자 능력치를 중첩하지 않고 실제 부장의 능력치 변경만 전투에 반영한다', () => {
    const world = fixture(),
      strongerOwner = structuredClone(world),
      weakerCommander = structuredClone(world);
    Object.assign(strongerOwner.generals[1]!, { leadership: 100, strength: 100 });
    weakerCommander.generals[2]!.strength = 0;
    const base = fightCampaignUnits(deepFreeze(world), 1, 2, testUnits, rng());
    const other = fightCampaignUnits(deepFreeze(strongerOwner), 1, 2, testUnits, rng());
    expect([other.attacker, other.defender]).toEqual([base.attacker, base.defender]);
    const weak = fightCampaignUnits(deepFreeze(weakerCommander), 1, 2, testUnits, rng());
    expect([weak.attacker, weak.defender]).not.toEqual([base.attacker, base.defender]);
  });
  it('여러 부곡이 같은 소유자 군량을 복사해 쓰지 않으며 두 번째 부족분은 실제 부곡 사기에 적용한다', () => {
    const world = fixture();
    world.generals[1]!.rice = 15;
    world.campaign!.units.push({ ...world.campaign!.units[0]!, id: 3 }, { ...world.campaign!.units[1]!, id: 4 });
    world.campaign!.nextUnitId = 5;
    const first = fightCampaignUnits(deepFreeze(world), 1, 2, testUnits, rng());
    expect(first.state.generals[1]!.rice).toBe(5);
    const next = fightCampaignUnits(deepFreeze(first.state), 3, 4, testUnits, rng());
    expect(next.state.generals[1]!.rice).toBe(0);
    expect(next.state.campaign!.units.find((unit) => unit.id === 3)!.atmos).toBeLessThanOrEqual(50);
    expect(next.state.campaign!.units.find((unit) => unit.id === 1)).toEqual(
      first.state.campaign!.units.find((unit) => unit.id === 1),
    );
    expect(next.state.generals[1]!.atmos).toBe(world.generals[1]!.atmos);
  });
  it('성벽은 실제 도시 값과 기존 병종을 쓰며 가짜 장수 보정이나 군량을 받지 않는다', () => {
    const world = fixture(),
      city = world.cities[2]!;
    city.nationId = null;
    city.wall = 1000;
    const expected = simulateBattle(
      {
        attacker: { crew: 1000, crewType: 1100, train: 80, atmos: 80 },
        attackerTactics: battleTacticsStats(world.generals[2]!),
        attackerInjury: world.generals[2]!.injury,
        attackerEquipment: equipmentBattleEffects(world, 2),
        siege: true,
        coefMode: 'multiply',
        defender: { crew: 1000, crewType: 1000, train: 100, atmos: 100 },
        attackerTech: world.nations[1]!.tech,
        defenderTech: 0,
        defence: city.defence,
        unitSet: testUnits,
        attackerModifiers: commanderBattleModifiers({
          leadership: 80,
          strength: 90,
        }),
      },
      rng(),
    );
    const result = fightCampaignWall(deepFreeze(world), 1, 2, testUnits, rng());
    expect([result.attacker, result.defender]).toEqual([expected.attacker, expected.defender]);
    expect(result.state.cities[2]!.wall).toBe(expected.defender.crew);
    expect(result.state.generals[1]!.rice).toBe(4990);
    expect(result.state.generals[3]).toEqual(world.generals[3]);
  });
  it('사기가 다해 백성으로 돌아간 수비병은 교전 피해로 세지 않는다', () => {
    const world = fixture();
    world.cityResources = emptyCityResourcesState(world);
    const garrison = (atmos: number) => [{ crewType: 1100, troops: 500, train: 80, atmos }];
    world.cityResources.cities['2']!.rice = 10_000;
    world.cityResources.cities['2']!.garrison = garrison(0);
    const fled = fightCampaignCityGarrison(world, 1, 2, 1100, testUnits, rng());
    expect(fled.defenderLoss).toBe(0);
    expect(fled.state.cities[2]!.population).toBe(world.cities[2]!.population + 500);
    world.cityResources.cities['2']!.garrison = garrison(1);
    const broken = fightCampaignCityGarrison(world, 1, 2, 1100, testUnits, rng());
    const back = broken.state.cities[2]!.population - world.cities[2]!.population;
    expect(back).toBeGreaterThan(0);
    expect(broken.state.cityResources!.cities['2']!.garrison).toEqual([]);
    expect(broken.defenderLoss).toBe(500 - back);
  });
  it('이중 배치·빈 부대·General 중복 병력·같은 국가 교전은 거부한다', () => {
    const world = fixture();
    expect(() => fightCampaignUnits(world, 1, 1, testUnits, rng())).toThrow('같은 부곡');
    expect(() => fightCampaignUnits(world, 999, 2, testUnits, rng())).toThrow('부곡 병력');
    const friendly = structuredClone(world);
    friendly.generals[3]!.nationId = 1;
    expect(() => fightCampaignUnits(friendly, 1, 2, testUnits, rng())).toThrow('다른 국가');
    world.generals[1]!.crew = 100;
    expect(() => fightCampaignUnits(world, 1, 2, testUnits, rng())).toThrow('중복');
  });
});
