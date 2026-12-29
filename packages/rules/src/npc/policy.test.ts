import { expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { resolverForRuleFeatures } from '../ruleCommands';
import { generalTurnCandidates, nationTurnCandidates } from './index';
import { NPC_DEFAULT_POLICY, npcNationPolicySchema } from './policy';

// NPC 준비 후보는 도시 수비병과 장수의 부곡을 함께 본다.
function armed(world: ReturnType<typeof commandWorld>, unit: { troops: number; train: number; atmos: number }) {
  const { campaign, cityResources, logistics } = world;
  campaign!.units = [{ id: 1, ownerId: 1, commanderId: 1, crewType: 1100, ...unit }];
  campaign!.nextUnitId = 2;
  Object.assign(cityResources!.cities['1']!, {
    gold: 100_000,
    rice: 100_000,
    garrison: [{ crewType: 1100, troops: 2500, train: unit.train, atmos: 95 }],
  });
  Object.assign(logistics!.cities['1']!, { iron: 1000, wood: 1000, horses: 1000 });
}

it('applies country-specific recruitment, drill, morale and reward targets when generating actual candidates', () => {
  const world = commandWorld();
  const nation = world.nations[1]!;
  const ruler = world.generals[1]!;
  ruler.gold = 9000;
  armed(world, { troops: 2500, train: 65, atmos: 75 });
  const context = { unitSet: testUnits, tick: 100, resolver: resolverForRuleFeatures(world) };
  const keys = () => generalTurnCandidates(world, ruler, context).map(({ key }) => key);
  const reward = () => nationTurnCandidates(world, ruler, context).find(({ key }) => key === 'nation_reward');
  // 기본 기준은 훈련과 사기 90, 병력 1,500이다. 더 낮게 정한 국가는 이만한 부곡으로 준비를 마친다.
  expect(keys()).toContain('morale');
  nation.npcSettings = { ...NPC_DEFAULT_POLICY, trainingTarget: 60, moraleTarget: 70 };
  const before = keys();
  expect(before).not.toContain('recruit');
  expect(before).not.toContain('train');
  expect(before).not.toContain('morale');
  expect(reward()?.args.amount).toBe(1000);
  // 병력을 더 갖추고 출병하도록 정하면 같은 부곡으로도 모자란다.
  nation.npcSettings = {
    ...NPC_DEFAULT_POLICY,
    recruitTarget: 5000,
    minWarCrew: 4000,
    trainingTarget: 90,
    moraleTarget: 70,
    rewardGoldTarget: 0,
  };
  world.cities[1]!.population = 61_000;
  expect(keys()).toEqual(expect.arrayContaining(['recruit', 'train']));
  Object.assign(nation.npcSettings, { trainingTarget: 60, moraleTarget: 90 });
  expect(keys()).toEqual(expect.arrayContaining(['recruit', 'morale']));
  expect(reward()).toBeUndefined();
});

it('honors configured ordering, disabled actions, recruiting population and treasury limits', () => {
  const world = commandWorld();
  const nation = world.nations[1]!;
  const ruler = world.generals[1]!;
  ruler.gold = 9000;
  armed(world, { troops: 2500, train: 65, atmos: 75 });
  const context = { unitSet: testUnits, tick: 100, resolver: resolverForRuleFeatures(world) };
  nation.npcSettings = {
    ...NPC_DEFAULT_POLICY,
    recruitTarget: 5000,
    minWarCrew: 4000,
    trainingTarget: 90,
    moraleTarget: 70,
    minRecruitPopulation: 21000,
    reserveGold: 99750,
    minReward: 250,
    maxReward: 500,
    generalPriority: ['farm', 'train', 'recruit'],
    nationPriority: ['nation_reward'],
  };
  const keys = new Set(generalTurnCandidates(world, ruler, context).map(({ key }) => key));
  expect([...keys]).toEqual(['farm', 'train', 'rest']);
  expect(nationTurnCandidates(world, ruler, context)[0]).toMatchObject({ key: 'nation_reward', args: { amount: 250 } });
  // 통솔 100이 이끄는 1만을 빼고도 21,000이 넘게 남아야 모은다.
  world.cities[1]!.population = 31_001;
  expect(generalTurnCandidates(world, ruler, context).map(({ key }) => key)).toContain('recruit');
  nation.npcSettings.minReward = 251;
  expect(nationTurnCandidates(world, ruler, context).map(({ key }) => key)).toEqual(['nation_rest']);
  nation.npcSettings.generalPriority = [];
  expect(generalTurnCandidates(world, ruler, context).map(({ key }) => key)).toEqual(['rest']);
});

it('applies cure, leadership and troop readiness to NPC decisions', () => {
  const world = commandWorld();
  const nation = world.nations[1]!;
  const general = world.generals[1]!;
  Object.assign(general, { leadership: 60, injury: 8 });
  armed(world, { troops: 2500, train: 90, atmos: 90 });
  Object.assign(world.diplomacies[0]!, { state: 'WAR' });
  const context = { unitSet: testUnits, tick: 100, resolver: resolverForRuleFeatures(world) };
  const keys = () => generalTurnCandidates(world, general, context).map(({ key }) => key);
  const before = keys();
  expect(before).toContain('attack');
  expect(before).not.toContain('heal');
  general.injury = 15;
  nation.npcSettings = {
    ...NPC_DEFAULT_POLICY,
    cureThreshold: 10,
    minNpcWarLeadership: 61,
    minWarCrew: 2501,
  };
  expect(keys()[0]).toBe('heal');
  expect(keys()).not.toContain('attack');
  nation.npcSettings.minNpcWarLeadership = 60;
  expect(keys()).not.toContain('attack');
  nation.npcSettings.minWarCrew = 2500;
  expect(keys()).toContain('attack');
  general.injury = 10;
  expect(keys()).not.toContain('heal');
});

it('awards rice and replenishes low treasury only from surplus held by NPCs', () => {
  const world = commandWorld();
  const nation = world.nations[1]!;
  const ruler = world.generals[1]!;
  const person = world.generals[2]!;
  Object.assign(ruler, { gold: 16000, rice: 1000 });
  Object.assign(person, { nationId: 1, userId: 'owner', gold: 30000 });
  Object.assign(nation, {
    gold: 4000,
    rice: 8000,
    npcSettings: {
      ...NPC_DEFAULT_POLICY,
      reserveGold: 7000,
      reserveRice: 5000,
      rewardRiceTarget: 3000,
      seizeGoldAbove: 14000,
      minReward: 500,
      maxReward: 1500,
    },
  });
  const candidates = () => nationTurnCandidates(world, ruler, { tick: 100 });
  expect(candidates()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: 'nation_reward', args: { generalId: 1, resource: 'rice', amount: 1500 } }),
      expect.objectContaining({ key: 'nation_seize', args: { generalId: 1, resource: 'gold', amount: 1500 } }),
    ]),
  );
  ruler.gold = 14499;
  expect(candidates().some(({ key }) => key === 'nation_seize')).toBe(false);
  expect(npcNationPolicySchema.safeParse({ ...nation.npcSettings, seizeGoldAbove: 9999 }).success).toBe(false);
});
