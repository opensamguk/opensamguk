import { expect, it } from 'vitest';
import { rngFor } from '@opensamguk/shared';
import { contestInitial } from '../../test/contestFixture';
import {
  addedTraits,
  DOMESTIC_TRAITS,
  openCombatTrait,
  pickTrait,
  usedTraits,
  WAR_TRAITS,
} from '../basicCommands/growth';
import { TALENT_SIGNATURES } from '../clash/signature';
import { heritageSpecialtyPurchase } from '../heritage/specialty';
import { providedRuleData } from '../providedRuleData';
import { initialReplayState } from '../replay';
import { storedAddedTraits } from '../worldEvents/state';
import { combatSpecialty } from './combatSpecialty';
import { domesticSpecialty } from './domesticSpecialty';

const war = WAR_TRAITS.filter((row) => row.added).map((row) => row.name);
const domestic = DOMESTIC_TRAITS.filter((row) => row.added).map((row) => row.name);

it('AC-INT-32-9 더한 특기 열 가지에 효과와 전법이 있다', () => {
  expect([...war, ...domestic]).toHaveLength(10);
  for (const name of war) {
    expect(Object.keys(combatSpecialty(name)!).length).toBeGreaterThan(2);
    expect(TALENT_SIGNATURES[name]).toBeDefined();
  }
  for (const name of domestic) {
    const trait = domesticSpecialty(name)!;
    expect(trait.commands).toHaveLength(2);
    // 두 명령에 듣는 대신 한 명령만 듣는 특기보다 약하다.
    expect(trait.score).toBeLessThan(domesticSpecialty('경작')!.score);
    expect(trait.cost).toBeGreaterThan(domesticSpecialty('경작')!.cost);
  }
});

it('AC-INT-32-9 새 월드만 더한 특기를 뽑고 옛 월드는 원작 특기만 뽑는다', () => {
  const initial = contestInitial(3);
  const data = providedRuleData(initial, 60);
  expect(addedTraits(initialReplayState(initial, data).state)).toBe(true);
  const old = { ...(data['world-events-v1'] as { addedTraits?: true }) };
  delete old.addedTraits;
  expect(addedTraits(initialReplayState(initial, { ...data, 'world-events-v1': old as never }).state)).toBe(false);
  const general = { leadership: 90, strength: 90, intel: 90 };
  const names = (added: boolean) =>
    new Set(
      (['war', 'domestic'] as const).flatMap((kind) =>
        Array.from({ length: 600 }, (_, index) => pickTrait(general, kind, [], rngFor('trait', index), added)),
      ),
    );
  const fresh = names(true),
    before = names(false);
  for (const name of [...war, ...domestic]) {
    expect(fresh.has(name)).toBe(true);
    expect(before.has(name)).toBe(false);
  }
});

it('AC-INT-32-9 뽑을 특기를 다 쓴 때도 월드마다 따로 센다', () => {
  const original = WAR_TRAITS.filter((row) => !row.added).map((row) => row.name);
  expect(usedTraits(original, '척사', 'war')).toEqual(['척사']);
  expect(usedTraits(original, '척사', 'war', true)).toEqual(original);
});

it('AC-INT-32-9 유산으로도 옛 월드에서는 더한 전투 특기를 고를 수 없다', () => {
  const buy = (specialty: string, added: boolean) =>
    heritageSpecialtyPurchase({ special: null }, { action: 'reserve', specialty }, added);
  for (const name of war) {
    expect(openCombatTrait(false, name)).toBe(false);
    expect(buy(name, false)).toBeNull();
    expect(buy(name, true)?.heritageSpecialty.next).toBe(name);
  }
  expect(buy('척사', false)?.heritageSpecialty.next).toBe('척사');
  const data = providedRuleData(contestInitial(3), 60);
  const { events } = initialReplayState(contestInitial(3), data).state;
  expect(storedAddedTraits(events)).toBe(true);
  expect(storedAddedTraits(null)).toBe(false);
});
