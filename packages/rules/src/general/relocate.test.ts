import { describe, expect, it } from 'vitest';
import { rngFor } from '@opensamguk/shared';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { emptyCampaignState } from '../campaign/state';
import { followCampaignCommanders } from '../campaign/movement';
import { applyEffects } from '../commands/effects';
import { initialNationLifecycle } from '../nationLifecycle/state';
import { resolverForRuleFeatures } from '../ruleCommands';
import type { WorldState } from '../model/world';
import { relocateGeneral } from './relocate';

function run(world: WorldState, generalId: number, key: string, args: unknown, target?: 'nation') {
  const result = resolverForRuleFeatures(world)!.run(
    world,
    { generalId, tick: 0, unitSet: testUnits, ...(target ? { target } : {}) },
    key,
    args,
    rngFor('relocate', key),
  );
  if ('code' in result) throw new Error(`${key}: ${result.message}`);
  return applyEffects(world, result.effects);
}

describe('AC-INT-31-1 거점을 바로 옮긴 장수', () => {
  it('거점을 바꾸고 옛 행군 경로를 지운다', () => {
    const general = { cityKey: 1, movePath: [2, 3] };
    relocateGeneral(general, 4);
    expect(general).toEqual({ cityKey: 4 });
  });
  it.each([
    ['return', {}, (world: WorldState) => Object.assign(world.generals[1]!, { cityKey: 4 })],
    ['return_border', {}, (world: WorldState) => Object.assign(world.generals[1]!, { cityKey: 2 })],
    [
      'join',
      { nationId: 1 },
      (world: WorldState) => Object.assign(world.generals[1]!, { nationId: null, officerLevel: 0, cityKey: 3 }),
    ],
    [
      'accept_invite',
      {},
      (world: WorldState) => {
        Object.assign(world.generals[1]!, { nationId: null, officerLevel: 0, cityKey: 3 });
        world.commandMeta = { offers: { 1: 1 } } as unknown as NonNullable<WorldState['commandMeta']>;
      },
    ],
  ])('%s 명령 뒤에는 옛 행군 경로가 없다', (key, args, prepare) => {
    const world = commandWorld();
    world.nationLifecycle = initialNationLifecycle();
    prepare(world);
    world.generals[1]!.movePath = [2, 3];
    const next = run(world, 1, key, args);
    expect(next.generals[1]).toMatchObject({ cityKey: 1 });
    expect(next.generals[1]).not.toHaveProperty('movePath');
  });
  it('국가 발령을 받은 장수의 옛 행군 경로를 지운다', () => {
    const world = commandWorld();
    Object.assign(world.generals[3]!, { nationId: 1, cityKey: 1, movePath: [2] });
    const next = run(world, 1, 'nation_assign', { generalId: 3, cityKey: 4 }, 'nation');
    expect(next.generals[3]).toMatchObject({ cityKey: 4 });
    expect(next.generals[3]).not.toHaveProperty('movePath');
  });
  it('주인을 따라 옮긴 부장의 옛 행군 경로를 지운다', () => {
    const before = commandWorld();
    for (const general of Object.values(before.generals)) Object.assign(general, { politics: 60, charm: 55, crew: 0 });
    Object.assign(before.generals[1]!, { userId: 'owner' });
    Object.assign(before.generals[4]!, { nationId: 1, cityKey: 1, officerLevel: 1, movePath: [2] });
    before.campaign = emptyCampaignState(before, 'follow', 'fixture');
    before.campaign.links = [{ masterId: 1, personId: 4, relation: 'LIEUTENANT' }];
    before.campaign.units = [{ id: 1, ownerId: 1, commanderId: 4, troops: 100, crewType: 1100, train: 50, atmos: 50 }];
    before.campaign.nextUnitId = 2;
    const after = structuredClone(before);
    after.generals[1]!.cityKey = 4;
    const next = followCampaignCommanders(before, after);
    expect(next.generals[4]).toMatchObject({ cityKey: 4 });
    expect(next.generals[4]).not.toHaveProperty('movePath');
  });
});
