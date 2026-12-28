import { describe, expect, it } from 'vitest';
import { rngFor, type Rng } from '@opensamguk/shared';
import { testUnits } from '../../test/commandFixture';
import { combatSpecialty } from '../general/combatSpecialty';
import { unitSetSchema } from '../world/resources';
import { simulateBattle, type BattleInput } from './simulate';
import { rollBattleTactics } from './tactics';

const stats = { leadership: 80, strength: 100, intel: 100 };

function fixture(): BattleInput {
  const unitSet = unitSetSchema.parse(testUnits);
  for (const row of unitSet.crewTypes)
    Object.assign(row, { attack: 100, defence: 100, attackCoef: [], defenceCoef: [], effects: [], avoid: 0 });
  return {
    attacker: { crew: 10000, crewType: 1100, train: 100, atmos: 100 },
    defender: { crew: 10000, crewType: 1200, train: 100, atmos: 100 },
    attackerTech: 0,
    defenderTech: 0,
    unitSet,
    coefMode: 'multiply',
    recordPhases: true,
  };
}
// 앞 난수는 정한 값으로, 나머지는 0.5로 채운다.
function run(input: BattleInput, values: number[] = []) {
  let calls = 0;
  const source = rngFor('specialty-traits');
  const result = simulateBattle(input, { ...source, next: () => values[calls++] ?? 0.5 });
  return { ...result, calls };
}

describe('AC-INT-32-5 원작 전투 특기', () => {
  it('위압은 첫 단계에만 상대의 공격과 회피를 막고 사기를 5 더 깎는다', () => {
    const plain = run(fixture());
    const result = run({ ...fixture(), attackerSpecialty: combatSpecialty('위압') });
    expect(result.phases![0]).toMatchObject({ attackerLoss: 0, attackerTraits: ['위압'] });
    expect(result.phases![0]!.defenderLoss).toBe(plain.phases![0]!.defenderLoss);
    expect(result.phases![1]!.attackerLoss).toBeGreaterThan(0);
    expect(result.phases![1]).not.toHaveProperty('attackerTraits');
    expect(result.defender.atmos).toBe(plain.defender.atmos - 5);

    const dodging = { ...fixture(), defenderTactics: stats, defenderHeritage: { evasion: 100 } };
    const pressed = run({ ...dodging, attackerSpecialty: combatSpecialty('위압') }, [0, 0, 0, 0]);
    expect(pressed.phases![0]).not.toHaveProperty('defenderCritical');
    expect(pressed.phases![0]).not.toHaveProperty('defenderEvaded');
    expect(pressed.phases![1]!.defenderEvaded).toBe(true);
  });

  it('저격은 절반 확률로 부상과 사기를 바꾸고 저격 장비를 소모하지 않는다', () => {
    const input = { ...fixture(), attackerSpecialty: combatSpecialty('저격'), defenderInjury: 0 };
    input.attacker = { ...input.attacker, atmos: 60 };
    const hit = run(input, [0.49]);
    expect(hit.defenderInjury).toBeGreaterThanOrEqual(20);
    expect(hit.defenderInjury).toBeLessThanOrEqual(40);
    expect(hit.phases![0]!.attackerSniped).toBe(true);
    expect(hit).not.toHaveProperty('attackerSniped');
    expect(run(input, [0.5])).not.toHaveProperty('defenderInjury');
    expect(hit.attacker.atmos - run(input, [0.5]).attacker.atmos).toBe(20);

    const both = { ...input, attackerEquipment: { snipe: { chance: 1, morale: 20, injury: [20, 40] as const } } };
    expect(run(both, [0.9, 0]).attackerSniped).toBe(true);
  });

  it('견고는 저격과 전투 뒤 부상을 모두 막는다', () => {
    const input: BattleInput = {
      ...fixture(),
      attackerEquipment: { snipe: { chance: 1, morale: 20, injury: [20, 40] } },
      defenderEquipment: {},
      defenderInjury: 0,
    };
    expect(run(input, [0]).defenderInjury).toBeGreaterThanOrEqual(20);
    const guarded = { ...input, defenderSpecialty: combatSpecialty('견고') };
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f'])
      expect(simulateBattle(guarded, rngFor('guard', seed))).not.toHaveProperty('defenderInjury');
  });

  it('의술은 40% 확률로 부상을 고치고 받는 피해를 30% 줄인다', () => {
    const input = { ...fixture(), attackerSpecialty: combatSpecialty('의술'), attackerInjury: 30 };
    const healed = run(input, [0.39]);
    const missed = run(input, [0.4]);
    expect(healed.attackerInjury).toBe(0);
    expect(missed).not.toHaveProperty('attackerInjury');
    expect(healed.phases![0]!.attackerTraits).toEqual(['치료']);
    expect(healed.phases![0]!.attackerLoss / missed.phases![0]!.attackerLoss).toBeCloseTo(0.7, 2);
  });

  it('격노는 상대 회피를 무르고 발동한 뒤부터 피해가 20%씩 쌓인다', () => {
    const dodging = { ...fixture(), defenderHeritage: { evasion: 100 } };
    const raging = { ...dodging, attackerSpecialty: combatSpecialty('격노') };
    // 회피, 격노, 진노 실패, 필살 배수 순서로 뽑는다.
    const calm = run(raging, [0, 0.25]);
    const angry = run(raging, [0, 0.24, 0.5, 0]);
    const furious = run(raging, [0, 0.24, 0.49, 0]);
    expect(calm.phases![0]).toMatchObject({ defenderEvaded: true });
    expect(angry.phases![0]).toMatchObject({ attackerTraits: ['격노'] });
    expect(angry.phases![0]).not.toHaveProperty('defenderEvaded');
    expect(furious.phases![0]).toMatchObject({ attackerTraits: ['진노'] });
    expect(furious.phases!.length).toBe(angry.phases!.length + 1);
    expect(angry.phases![1]!.defenderLoss).toBeGreaterThan(calm.phases![1]!.defenderLoss * 1.1);
  });

  it('격노는 수비할 때 단계를 늘리지 않는다', () => {
    const input = { ...fixture(), attackerHeritage: { evasion: 100 }, defenderSpecialty: combatSpecialty('격노') };
    const result = run(input, [0, 0, 0, 0, 0, 0]);
    expect(result.phases![0]).toMatchObject({ defenderTraits: ['격노'] });
    expect(result.phases!.length).toBe(run(fixture()).phases!.length);
  });

  it('돌격은 대등한 병종과 물러날 때까지 싸우고 불리한 병종에는 두 단계만 더 싸운다', () => {
    const plain = run(fixture());
    const charge = run({ ...fixture(), attackerSpecialty: combatSpecialty('돌격') });
    expect(Math.min(charge.attacker.crew, charge.defender.crew, charge.attacker.atmos, charge.defender.atmos)).toBe(0);
    const unfavorable = fixture();
    (unfavorable.unitSet as ReturnType<typeof unitSetSchema.parse>).crewTypes.find(
      (row) => row.id === 1100,
    )!.attackCoef = { '2': 0.8 };
    const short = run({ ...unfavorable, attackerSpecialty: combatSpecialty('돌격') });
    expect(short.phases!.length).toBe(plain.phases!.length + 2);
  });

  it('신중은 전투계략을 반드시 성공시키고 집중은 성공 피해를 절반 더한다', () => {
    const wizard = { armType: 4, magicCoef: 0.1 };
    const foot = { armType: 1, magicCoef: 0 };
    const fight = (key: string | null, success: number) => {
      const values = [0.2, 0, success, 0.99, 0.99];
      const rng = { next: () => values.shift() ?? 0.99 } as Rng;
      const own = combatSpecialty(key);
      return rollBattleTactics(stats, wizard, foot, own, undefined, undefined, undefined, true, rng);
    };
    expect(fight(null, 0.99).tactic!.success).toBe(false);
    expect(fight('신중', 0.99).tactic!.success).toBe(true);
    expect(fight('집중', 0).dealt).toBeCloseTo(fight(null, 0).dealt * 1.5, 10);
  });

  it('무쌍의 필살 가산은 공격할 때만 붙는다', () => {
    const foot = { armType: 1, magicCoef: 0 };
    const roll = (attacking: boolean, value: number) =>
      rollBattleTactics(
        stats,
        foot,
        foot,
        combatSpecialty('무쌍'),
        undefined,
        undefined,
        undefined,
        false,
        { next: () => value } as Rng,
        undefined,
        undefined,
        attacking,
      ).critical;
    const base = Array.from({ length: 100 }, (_, index) => index / 100);
    const hits = (attacking: boolean) => base.filter((value) => roll(attacking, value)).length;
    expect(hits(true) - hits(false)).toBe(10);
  });

  it('반계는 성공한 상대 계략을 40% 확률로 되돌린다', () => {
    const input = fixture();
    (input.unitSet as ReturnType<typeof unitSetSchema.parse>).crewTypes.find((row) => row.id === 1100)!.magicCoef = 0.1;
    const cast = { ...input, attackerTactics: stats, defenderSpecialty: combatSpecialty('반계') };
    expect(run(cast, [0, 0, 0, 0.39]).phases![0]).toMatchObject({
      defenderTactic: { name: '반계(위보)', success: true },
    });
    expect(run(cast, [0, 0, 0, 0.4]).phases![0]).toMatchObject({ attackerTactic: { name: '위보', success: true } });
  });
});
