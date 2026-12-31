import { readFileSync } from 'node:fs';
import { createRng } from '../packages/shared/src/index';
import { expect, it } from 'vitest';
import { unitSetSchema } from '../packages/rules/src/world/resources';
import { armMatchups } from '../packages/shared/src/matchup';
import { simulateBattle } from '../packages/rules/src/battle/simulate';

const unitSet = unitSetSchema.parse(
  JSON.parse(readFileSync(new URL('../resources/unitset/expanded.json', import.meta.url), 'utf8')),
);
const idOf = (armType: number) =>
  unitSet.crewTypes.find((unit) => unit.armType === armType && !unit.requirements?.length)?.id ??
  unitSet.crewTypes.find((unit) => unit.armType === armType)!.id;

it('AC-INT-32-6 병과 상성은 공격 계수와 상대의 방어 계수를 곱한 배율이다', () => {
  const infantry = armMatchups(unitSet, idOf(1));
  expect(infantry.map((row) => row.armType)).toEqual([1, 2, 3, 4, 5]);
  const [foot, bow, horse] = infantry;
  expect(foot).toEqual({ armType: 1, dealt: [1, 1], taken: [1, 1] });
  expect(bow!.dealt[0]).toBeCloseTo(1.44);
  expect(bow!.dealt[1]).toBeCloseTo(1.44);
  expect(bow!.taken[0]).toBeCloseTo(0.64);
  expect(horse!.dealt[1]).toBeCloseTo(0.64);
  expect(horse!.taken[0]).toBeCloseTo(1.44);
  expect(armMatchups(unitSet, -1)).toEqual([]);
});

it('AC-INT-32-6 표시한 배율만큼 실제 전투의 피해가 달라진다', () => {
  // 계수만 지운 같은 병종표와 견주면 첫 교전의 피해 비가 상성 배율이다.
  const plain = {
    ...unitSet,
    crewTypes: unitSet.crewTypes.map((unit) => ({ ...unit, attackCoef: {}, defenceCoef: {} })),
  };
  const force = (crewType: number) => ({ crew: 100_000, crewType, train: 100, atmos: 100 });
  const dealt = (set: typeof unitSet, mine: number, foe: number) => {
    const battle = simulateBattle(
      {
        attacker: force(mine),
        defender: force(foe),
        attackerTech: 0,
        defenderTech: 0,
        unitSet: set,
        coefMode: 'multiply',
        recordPhases: true,
      },
      createRng('matchup'),
    );
    return battle.phases!.find((phase) => phase.kind === 'exchange')!;
  };
  for (const [mine, foe] of [
    [idOf(1), idOf(2)],
    [idOf(1), idOf(3)],
    [idOf(3), idOf(1)],
  ] as const) {
    const row = armMatchups(unitSet, mine).find(
      ({ armType }) => armType === unitSet.crewTypes.find((u) => u.id === foe)!.armType,
    )!;
    const real = dealt(unitSet, mine, foe),
      base = dealt(plain as typeof unitSet, mine, foe);
    expect(real.defenderLoss / base.defenderLoss).toBeCloseTo(row.dealt[0], 1);
  }
});
