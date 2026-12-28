import { expect, it } from 'vitest';
import { rngFor } from '@opensamguk/shared';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { BALANCE } from '../balance';
import { simulateBattle } from '../battle/simulate';
import { mixDrill, recruitCost } from '../commands/statScores';
import { combatSpecialty, combatSpecialtyNames, commandLeadership, recruitedForce } from './combatSpecialty';

it('discounts only the matching recruitment arm of the owner', () => {
  const world = commandWorld();
  const general = { ...world.generals[1]!, charm: 50, special: 'che_보병' };
  expect(recruitCost(world, { ...general, special: null }, 100, 10, false, 1)).toBe(1000);
  expect(recruitCost(world, general, 100, 10, false, 1)).toBe(900);
  expect(recruitCost(world, general, 100, 10, false, 2)).toBe(1000);
});

it('applies the damage multiplier for the correct battlefield role', () => {
  const force = { crew: 9000, crewType: 1100, train: 100, atmos: 100 };
  const input = {
    attacker: force,
    defender: force,
    attackerTech: 0,
    defenderTech: 0,
    unitSet: testUnits,
    recordPhases: true,
  };
  const specialty = combatSpecialty('che_보병');
  const fight = (modifiers: Partial<typeof input & Parameters<typeof simulateBattle>[0]>) =>
    simulateBattle({ ...input, ...modifiers }, rngFor('combat-specialty')).phases![0]!;
  const normal = fight({});
  expect(fight({ attackerSpecialty: specialty }).attackerLoss).toBeCloseTo(normal.attackerLoss * 0.9, -1);
  expect(fight({ defenderSpecialty: specialty }).defenderLoss).toBeCloseTo(normal.defenderLoss * 0.8, -1);
});

it('AC-INT-32-5 징병은 통솔을 25% 더하고 신병을 훈련된 채로 받으며 인구를 쓰지 않는다', () => {
  const general = { ...commandWorld().generals[1]!, combatSpecial: '징병', leadership: 81 };
  expect(commandLeadership(general)).toBe(101);
  expect(commandLeadership({ ...general, combatSpecial: null, special: null })).toBe(81);
  expect(recruitedForce(general, true)).toEqual({ drill: 70, usesPopulation: false });
  expect(recruitedForce(general, false)).toEqual({ drill: 84, usesPopulation: false });
  expect(recruitedForce({ special: null }, false)).toEqual({ drill: BALANCE.RECRUIT_DRILL, usesPopulation: true });
  expect(mixDrill(100, 50, 100, 70)).toBe(60);
  expect(mixDrill(0, 0, 100, 84)).toBe(84);
});

it('AC-INT-32-5 원작 전투 특기 20종과 더한 6종을 모두 제공한다', () => {
  expect(combatSpecialtyNames).toHaveLength(26);
  for (const name of ['격노', '위압', '의술', '저격', '집중', '징병', '신중'])
    expect(combatSpecialty(`che_${name}`)?.name).toBe(name);
});
