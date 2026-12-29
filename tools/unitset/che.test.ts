import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { simulateBattle } from '../../packages/rules/src/battle/simulate';
import { campaignAttack } from '../../packages/rules/src/campaign/attack';
import { emptyCampaignState } from '../../packages/rules/src/campaign/state';
import { emptyCityResourcesState } from '../../packages/rules/src/cityResources/state';
import { resolverForRuleFeatures } from '../../packages/rules/src/ruleCommands';
import { commandWorld } from '../../packages/rules/test/commandFixture';
import { rngFor } from '../../packages/shared/src/index';
import { buildInitialWorld } from '../../packages/rules/src/world/bootstrap';
import { crewTypeFailure, type CrewContext } from '../../packages/rules/src/world/crewRequirements';
import { mapSchema, unitSetSchema } from '../../packages/rules/src/world/resources';
import { validateWorldResources } from '../../packages/rules/src/world/validate/world';
import { MINICHE_MAP_IDS, projectCheUnitSet } from './che';
import { readAlternateCheSource, readCheExceptSiegeSource, readCheSource } from './source';

const sql = readFileSync(new URL('../../packages/db/sql/resources-init.sql', import.meta.url), 'utf8').split(
  '$t4_77_content$',
);
function published(kind: string, name: string): unknown {
  const index = sql.findIndex((block) => block.includes(`'${kind}', '${name}', 1, 'PUBLISHED', resource_content`));
  if (index < 1) throw Error(`게시 원본을 확인하세요. ${kind}/${name}/1`);
  return JSON.parse(sql[index - 1]!);
}
const map = mapSchema.parse(published('MAP', 'che'));
const source = await readCheSource();
const { unitSet, specials } = projectCheUnitSet(source, map);
const unit = (id: number) => unitSet.crewTypes.find((row) => row.id === id)!;

describe('T4-46 AC-P2-24 원작 che 병종 수치와 모집 조건', () => {
  it('축지 판의 병종 33종과 철기병 수치·공성 계수를 원작대로 변환한다', async () => {
    const original = (await readCheExceptSiegeSource()) as { crewTypes: Record<string, unknown>[] };
    const smallMap = JSON.parse(readFileSync(new URL('../../resources/map/miniche.json', import.meta.url), 'utf8'));
    const { unitSet: projected } = projectCheUnitSet(original, smallMap);
    expect(projected.id).toBe('che_except_siege');
    expect(projected.crewTypes).toHaveLength(33);
    expect(projected.crewTypes.find(({ id }) => id === 1501)).toBeUndefined();
    for (const id of [1304, 1500, 1502, 1503]) {
      const row = original.crewTypes.find((candidate) => candidate.id === id)!;
      expect(projected.crewTypes.find((candidate) => candidate.id === id)).toMatchObject({
        defence: row.defence,
        attackCoef: row.attackCoef,
      });
    }
    expect(() => projectCheUnitSet(original, map)).toThrow('che 지도');
  });

  it('충차전과 거울세계의 수치·모집 거점·지도 제약을 원작대로 적용한다', async () => {
    const crMap = mapSchema.parse(
      JSON.parse(readFileSync(new URL('../../resources/map/cr.json', import.meta.url), 'utf8')),
    );
    const siegeSource = await readAlternateCheSource('siegetank');
    const crSource = await readAlternateCheSource('cr');
    const siege = projectCheUnitSet(siegeSource, map).unitSet;
    const mirror = projectCheUnitSet(crSource, crMap).unitSet;
    expect(siege.crewTypes).toHaveLength(10);
    expect(siege.defaultCrewTypeId).toBe(1500);
    expect(siege.crewTypes.find(({ id }) => id === 1501)).toMatchObject({
      attackCoef: { 0: 2.4 },
      requirements: [
        { kind: 'tech', min: 1000 },
        { kind: 'minRelYear', min: 3 },
      ],
    });
    expect(siege.crewTypes.find(({ id }) => id === 1502)?.requirements).toContainEqual({
      kind: 'cities',
      cityKeys: [map.cities.find(({ name }) => name === '업')!.id],
    });
    const neutral = structuredClone(siege);
    neutral.crewTypes.find(({ id }) => id === 1501)!.attackCoef = [];
    function fight(unitSet: typeof siege, crewType: number) {
      return simulateBattle(
        {
          attacker: { crew: 1000, crewType: 1501, train: 100, atmos: 100 },
          defender: { crew: 2000, crewType, train: 100, atmos: 100 },
          attackerTech: 0,
          defenderTech: 0,
          openingSkirmish: true,
          unitSet,
          coefMode: 'multiply',
        },
        rngFor('t4-46-siege-wall', 1),
      );
    }
    expect(fight(siege, 1000).defender.crew).toBeLessThan(fight(neutral, 1000).defender.crew);
    expect(fight(siege, 1100)).toEqual(fight(neutral, 1100));
    expect(mirror.crewTypes).toHaveLength(22);
    expect(mirror.crewTypes.filter(({ effects }) => effects?.includes('firstVolley'))).toHaveLength(6);
    expect(() => projectCheUnitSet(siegeSource, crMap)).toThrow('che 지도');
    expect(() => projectCheUnitSet(crSource, map)).toThrow('cr 지도');
    const scenario = { id: 'test', title: '원작 병종', startYear: 180, nation: [], general: [], diplomacy: [] };
    const statRules = published('STAT_RULES', 'default');
    expect(validateWorldResources({ map: crMap, scenario, statRules, unitSet: mirror }).status).toBe('pass');
    expect(validateWorldResources({ map, scenario, statRules, unitSet: siege }).status).toBe('pass');
    expect(validateWorldResources({ map, scenario, statRules, unitSet: mirror }).unitSet.status).toBe('fail');
    expect(validateWorldResources({ map: crMap, scenario, statRules, unitSet: siege }).unitSet.status).toBe('fail');
  });

  it('라트하우므 병종의 지역 제한은 원작 지역 이름과 거점 소유를 함께 확인한다', async () => {
    const ludoMap = mapSchema.parse(
      JSON.parse(readFileSync(new URL('../../resources/map/ludo_rathowm.json', import.meta.url), 'utf8')),
    );
    const { unitSet: ludo } = projectCheUnitSet(await readAlternateCheSource('ludo_rathowm'), ludoMap);
    const monster = ludo.crewTypes.find(({ id }) => id === 217101)!;
    expect(ludo.crewTypes).toHaveLength(46);
    expect(ludo.defaultCrewTypeId).toBe(217100);
    expect(monster.requirements).toEqual([
      { kind: 'regions', regions: [1, 2], names: ['호넷 마인령', '케이브리스 마인령'] },
    ]);
    const context: CrewContext = {
      nation: { id: 1, tech: 0 },
      ownedCities: [],
      cityNames: {},
      year: 180,
      startYear: 180,
      research: [],
      scorch: 0,
      isChief: false,
    };
    expect(crewTypeFailure(monster, context)?.message).toContain('호넷 마인령, 케이브리스 마인령');
    for (const region of [1, 2, 3]) {
      const city = ludoMap.cities.find((row) => row.region === region)!;
      expect(crewTypeFailure(monster, { ...context, ownedCities: [{ ...city, cityKey: city.id }] }) === null).toBe(
        region !== 3,
      );
    }
    const scenario = { id: 'test', title: '라트하우므 병종', startYear: 180, nation: [], general: [], diplomacy: [] };
    const statRules = published('STAT_RULES', 'default');
    expect(validateWorldResources({ map: ludoMap, scenario, statRules, unitSet: ludo }).status).toBe('pass');
    expect(validateWorldResources({ map, scenario, statRules, unitSet: ludo }).unitSet.status).toBe('fail');
  });

  it('소형 지도 세 판의 모집 거점과 호환 지도를 고정한다', () => {
    const smallUnits = unitSetSchema.parse(
      JSON.parse(readFileSync(new URL('../../resources/unitset/che-miniche.json', import.meta.url), 'utf8')),
    );
    for (const id of MINICHE_MAP_IDS) {
      const smallMap = JSON.parse(readFileSync(new URL(`../../resources/map/${id}.json`, import.meta.url), 'utf8'));
      expect(projectCheUnitSet(source, smallMap).unitSet).toEqual(smallUnits);
      expect(smallUnits.crewTypes.find((row) => row.id === 1103)?.requirements).toContainEqual({
        kind: 'cities',
        cityKeys: [75],
      });
      const input = {
        map: smallMap,
        unitSet: smallUnits,
        scenario: { id: 'test', title: '소형 지도', startYear: 180, nation: [], general: [], diplomacy: [] },
        statRules: published('STAT_RULES', 'default'),
        seed: 't4-46-miniche',
      };
      expect(validateWorldResources(input).status).toBe('pass');
      expect(buildInitialWorld(input).unitSet).toEqual(smallUnits);
      expect(validateWorldResources({ ...input, unitSet }).unitSet.status).toBe('fail');

      const wrongMaps = [
        map,
        { ...smallMap, id: 'other' },
        {
          ...smallMap,
          cities: mapSchema.parse(smallMap).cities.map((city) => (city.id === 75 ? { ...city, region: 1 } : city)),
        },
      ];
      for (const wrongMap of wrongMaps) {
        expect(validateWorldResources({ ...input, map: wrongMap }).unitSet.status).toBe('fail');
        expect(() => buildInitialWorld({ ...input, map: wrongMap })).toThrow('지역 기준');
      }
    }
    expect(unitSetSchema.safeParse({ ...smallUnits, legacyCheCityRegions: undefined }).success).toBe(false);
  });

  it('병종 34종의 원본 수치와 모집 조건 57개를 보존하고 전투 특수 목록을 따로 보관한다', () => {
    const before = JSON.stringify(source);
    expect(projectCheUnitSet(source, map)).toEqual({ unitSet, specials });
    expect(JSON.parse(readFileSync(new URL('../../resources/unitset/che.json', import.meta.url), 'utf8'))).toEqual(
      unitSet,
    );
    expect(JSON.stringify(source)).toBe(before);
    expect(unitSet).toMatchObject({
      id: 'che',
      defaultCrewTypeId: 1100,
      coefMode: 'multiply',
      firstVolleyScope: 'sortie',
    });
    expect(unitSet.crewTypes).toHaveLength(34);
    const canonicalNumbers = unitSetSchema.parse({
      ...(source as { crewTypes: Record<string, unknown>[] }),
      crewTypes: (source as { crewTypes: Record<string, unknown>[] }).crewTypes.map((row) => ({
        ...row,
        requirements: undefined,
        effects: undefined,
      })),
    });
    const projectedNumbers = unitSetSchema.parse({
      ...unitSet,
      crewTypes: unitSet.crewTypes.map((row) => ({ ...row, requirements: undefined, effects: undefined })),
    });
    expect(projectedNumbers.crewTypes).toEqual(canonicalNumbers.crewTypes);
    expect(unitSet.crewTypes.flatMap((row) => row.requirements ?? [])).toHaveLength(57);
    expect(unit(1000).requirements).toEqual([{ kind: 'impossible' }]);
    expect(unit(1101).requirements).toEqual([
      { kind: 'tech', min: 1000 },
      { kind: 'legacyCheRegions', regions: [2] },
    ]);
    expect(unit(1500).requirements).toEqual([{ kind: 'minRelYear', min: 3 }]);
    expect(unitSet.crewTypes.filter((row) => row.effects?.includes('firstVolley')).map(({ id }) => id)).toEqual([
      1000, 1200, 1201, 1202, 1203, 1204, 1500, 1502,
    ]);
    expect(unitSet.crewTypes.filter((row) => row.effects?.includes('guard5')).map(({ id }) => id)).toEqual([
      1100, 1101, 1102, 1103, 1104, 1105, 1106,
    ]);
    expect(unitSet.crewTypes.filter((row) => row.effects?.includes('cavalryClash')).map(({ id }) => id)).toEqual([
      1300, 1301, 1302, 1303, 1304, 1305, 1306, 1307,
    ]);
    expect(unitSet.crewTypes.filter((row) => row.effects?.includes('wallFirst')).map(({ id }) => id)).toEqual([
      1500, 1502,
    ]);
    expect(unitSet.crewTypes.filter((row) => row.effects?.includes('hold')).map(({ id }) => id)).toEqual([1503]);
    expect(specials.find(({ id }) => id === 1500)).toEqual({
      id: 1500,
      initSkillTrigger: ['che_성벽부상무효'],
      phaseSkillTrigger: ['che_선제사격시도', 'che_선제사격발동'],
      iActionList: ['che_성벽선제'],
    });
  });

  it('소유 거점과 원작 지역 이름을 기준으로 같은 지역 제한을 판정한다', () => {
    const context: CrewContext = {
      nation: { id: 1, tech: 3000 },
      ownedCities: [],
      cityNames: Object.fromEntries(map.cities.map(({ id, name }) => [id, name])),
      year: 191,
      startYear: 191,
      research: [],
      scorch: 0,
      isChief: true,
    };
    const regions = [
      [1101, '중원', 2],
      [1102, '오월', 7],
      [1105, '남중', 5],
      [1201, '동이', 8],
      [1202, '서촉', 4],
      [1301, '하북', 1],
      [1302, '서북', 3],
      [1401, '초', 6],
    ] as const;
    for (const [id, label, region] of regions) {
      expect(crewTypeFailure(unit(id), context)?.message).toContain(`${label} 도시`);
      const { id: cityKey, level } = map.cities.find((city) => city.region === region)!;
      expect(crewTypeFailure(unit(id), { ...context, ownedCities: [{ cityKey, region, level }] })).toBeNull();
    }
    expect(crewTypeFailure(unit(1103), context)?.message).toContain('저 거점');
    const ju = map.cities.find(({ name }) => name === '저')!;
    expect(
      crewTypeFailure(unit(1103), {
        ...context,
        ownedCities: [{ cityKey: ju.id, region: ju.region, level: ju.level }],
      }),
    ).toBeNull();
  });

  it('거점이나 지역 대응을 잃은 원본은 변환할 수 없다', () => {
    const noCity = { ...map, cities: map.cities.filter(({ name }) => name !== '저') };
    expect(() => projectCheUnitSet(source, noCity)).toThrow('거점 대응');
    const noRegion = {
      ...map,
      cities: map.cities.map((row) => ({ ...row, region: row.region === 2 ? 16 : row.region })),
    };
    expect(() => projectCheUnitSet(source, noRegion)).toThrow('지역 대응');
    expect(() => projectCheUnitSet(source, { ...map, id: 'other' })).toThrow('che 지도');
  });

  it('공개 che 조합에서 생성되고 다른 지역 기준의 지도와 조합할 수 없다', () => {
    const input = {
      map,
      unitSet,
      scenario: published('SCENARIO', '1030'),
      statRules: published('STAT_RULES', 'default'),
      seed: 't4-46-che-unit-numbers',
    };
    expect(validateWorldResources(input).status).toBe('pass');
    expect(buildInitialWorld(input).unitSet).toEqual(unitSet);
    expect(buildInitialWorld(input)).not.toHaveProperty('commandMeta');
    const legacyScenario = {
      ...(input.scenario as object),
      lastNationRecruitmentLockYear: 195,
      requiredUnitSet: 'che',
    };
    const withLock = buildInitialWorld({ ...input, scenario: legacyScenario });
    expect(withLock.commandMeta).toEqual({
      nextNationId: withLock.nations.length + 1,
      offers: {},
      lastNationRecruitmentLock: { fromYear: 195 },
    });
    const wrongUnitSet = { ...input, scenario: legacyScenario, unitSet: published('UNIT_SET', 'basic') };
    expect(validateWorldResources(wrongUnitSet).unitSet.status).toBe('fail');
    expect(() => buildInitialWorld(wrongUnitSet)).toThrow('che 병종 판');
    const otherMap = { ...input, map: { ...map, id: 'other' } };
    expect(validateWorldResources(otherMap).status).toBe('fail');
    expect(() => buildInitialWorld(otherMap)).toThrow('지역 기준');
    const missingRegion = {
      ...input,
      map: { ...map, cities: map.cities.map((city) => ({ ...city, region: city.region === 2 ? 16 : city.region })) },
    };
    expect(validateWorldResources(missingRegion).status).toBe('fail');
    expect(() => buildInitialWorld(missingRegion)).toThrow('지역 기준');

    const [luoyang, beiping] = ['낙양', '북평'].map((name) => map.cities.find((city) => city.name === name)!);
    const swappedRegions = {
      ...input,
      map: {
        ...map,
        cities: map.cities.map((city) => ({
          ...city,
          region: city.id === luoyang!.id ? beiping!.region : city.id === beiping!.id ? luoyang!.region : city.region,
        })),
      },
    };
    expect(validateWorldResources(swappedRegions).status).toBe('fail');
    expect(() => buildInitialWorld(swappedRegions)).toThrow('지역 기준');

    const reordered = { ...input, map: { ...map, cities: [...map.cities].reverse() } };
    expect(validateWorldResources(reordered).status).toBe('pass');
    expect(buildInitialWorld(reordered).unitSet).toEqual(unitSet);
  });
});

it.each([false, true])('목우의 저지는 수비측일 때만 발동한다 (공격측 %s)', (attacking) => {
  const attacker = { crew: 1000, crewType: attacking ? 1503 : 1100, train: 100, atmos: 5 };
  const defender = { crew: 1000, crewType: attacking ? 1100 : 1503, train: 100, atmos: 5 };
  let calls = 0;
  const seed = rngFor('che-1503-hold', 1);
  const result = simulateBattle(
    { attacker, defender, attackerTech: 0, defenderTech: 0, unitSet, coefMode: 'multiply' },
    { ...seed, next: () => (calls++ === 0 ? 0.1 : 0.5) },
  );
  expect(calls).toBe(attacking ? 2 : 3);
  expect(result.attacker.crew).toBeLessThan(attacker.crew);
  expect(result.defender.crew).toBeLessThan(defender.crew);
  expect(result.attacker.atmos).toBe(0);
  expect(result.defender.atmos).toBe(0);
});

it.each(['등록 명령', '부곡', '두 번째 부곡'] as const)('%s 출병에서 정란의 선제사격을 한 번만 적용한다', (kind) => {
  const world = commandWorld();
  // 보급 원장 없는 즉시 교전 경로에서 병종의 선제사격 RNG 소비를 검사한다.
  world.campaign = {
    ...emptyCampaignState(world, 'che-sortie', 'sourced-fixture'),
    units: world.campaign!.units,
    nextUnitId: world.campaign!.nextUnitId,
  };
  Object.assign(world.cities[2]!, { wall: 5000, wallMax: 5000, defence: 1500, defenceMax: 1500 });
  world.campaign!.units[0]!.crewType = 1500;
  world.campaign!.units[1]!.crewType = 1200;
  let calls = 0;
  const seed = rngFor('che-1500-sortie', 1);
  const rng = {
    ...seed,
    next: () => {
      calls++;
      return seed.next();
    },
  };
  const actor = { generalId: 1, tick: 100, unitSet };
  const target = { cityKey: 2 };
  {
    for (const general of Object.values(world.generals)) Object.assign(general, { politics: 60, charm: 55 });
    world.cityResources = emptyCityResourcesState(world);
    const cityResource = world.cityResources.cities['2']!;
    cityResource.rice = 100;
    cityResource.garrison = [{ crewType: 1200, troops: 10, train: 100, atmos: 100 }];
    if (kind === '두 번째 부곡') {
      const first = world.campaign!.units[0]!;
      world.campaign!.units.push({ ...first, id: 4, troops: first.troops - 1 });
      world.campaign!.nextUnitId = 5;
      first.troops = 1;
    }
  }
  expect(Object.values(world.generals).every(({ crew }) => crew === 0)).toBe(true);
  expect(world.campaign!.units.every(({ troops }) => troops > 0)).toBe(true);
  const command = kind === '등록 명령' ? resolverForRuleFeatures(world)!.get('attack')! : campaignAttack;
  const result = command.execute(world, actor, target, rng);
  const rounds = result.logs.map((log) => log.text);
  const openingCount = kind === '두 번째 부곡' ? 2 : 1;
  expect(rounds.filter((text) => text.includes('성벽 선제 교전'))).toHaveLength(openingCount);
  expect(rounds.filter((text) => text.includes('성벽 교전'))).toHaveLength(1);
  expect(result.reports?.map(({ generalId }) => generalId)).toEqual([2, 3]);
  // 양쪽 성벽 선제 2, 궁병 수비 3, 보병 수비 2, 본공성 20, 도시 궁병 수비 3.
  const damageRolls = openingCount * 2 + 3 + 2 + 20 + 3;
  // 필살 판정은 야전 공수 4, 도시 궁병 1, 성벽 10회다. 터진 필살마다 피해 난수가 하나 더 든다.
  const tacticRolls = 4 + 1 + 10 + (kind === '두 번째 부곡' ? 4 : 3);
  // 전투 뒤 부상은 야전 공수 4, 도시 궁병 1, 성벽 1회다. 선제사격만 한 교전은 굴리지 않는다.
  const injuryRolls = 4 + 1 + 1;
  expect(calls).toBe(damageRolls + tacticRolls + injuryRolls);
});
