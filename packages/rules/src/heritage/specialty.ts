import { z } from 'zod';
import { koreanParticle, type Rng } from '@opensamguk/shared';
import {
  generalTrait,
  openCombatTrait,
  pickTrait,
  splitCombatTrait,
  TRAIT_KIND_NAMES,
  traitSlot,
  usedTraits,
  addedTraits,
  writeTraitSlot,
  type TraitKind,
} from '../basicCommands/growth';
import { combatSpecialty, combatSpecialtyKey, combatSpecialtyNames } from '../general/combatSpecialty';
import { readNationStrategy, type NationStrategyState } from '../nationStrategy/state';
import type { WorldState, WorldView } from '../model/world';
import type { RecordedInput, ReplayState } from '../replay';
import { battleBusy } from '../tactical/world';

export const HERITAGE_SPECIALTY_FEATURE = 'heritage-specialty-v1';
export const HERITAGE_SPECIALTY_KIND = 'heritage.combatSpecialty';
export const heritageSpecialtyCost = 4_000;
const maxPoints = 2_147_483_647;
const specialty = z.enum(combatSpecialtyNames);
export const heritageSpecialtyInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('reserve'), specialty }),
  z.strictObject({ action: z.literal('reset') }),
]);
export const heritageSpecialtyState = z.strictObject({
  next: specialty.nullable(),
  resets: z.number().int().min(0).max(40),
});
export type HeritageSpecialtyState = z.infer<typeof heritageSpecialtyState>;
export type HeritageSpecialtyInput = z.infer<typeof heritageSpecialtyInput>;

export function storedHeritageSpecialty(value: unknown) {
  if (value == null) return {};
  return { heritageSpecialty: heritageSpecialtyState.parse(value) };
}

export function heritageSpecialtyResetCost(resets: number) {
  const costs = [1_000, 1_000, 2_000, 3_000];
  while (costs.length <= resets) costs.push(costs.at(-1)! + costs.at(-2)!);
  const cost = costs[resets]!;
  return cost <= maxPoints ? cost : null;
}

export function heritageSpecialtyPurchase(
  general: { special: string | null; combatSpecial?: string | null; heritageSpecialty?: HeritageSpecialtyState },
  input: HeritageSpecialtyInput,
  added: boolean,
) {
  const state = general.heritageSpecialty ?? { next: null, resets: 0 };
  const current = combatSpecialty(combatSpecialtyKey(general));
  if (input.action === 'reserve') {
    if (state.next || current?.name === input.specialty || !openCombatTrait(added, input.specialty)) return null;
    return {
      cost: heritageSpecialtyCost,
      combatSpecial: combatSpecialtyKey(general),
      heritageSpecialty: { ...state, next: input.specialty },
    };
  }
  const cost = heritageSpecialtyResetCost(state.resets);
  if (!current || !cost) return null;
  return { cost, combatSpecial: null, heritageSpecialty: { ...state, resets: state.resets + 1 } };
}

/** 전투가 시작된 뒤에는 특기를 초기화하지 못한다. 전투는 시작할 때 본 특기로 끝까지 싸운다. */
export function specialtyResetBusy(
  world: Pick<WorldView, 'campaign'>,
  generalId: number,
  input: HeritageSpecialtyInput,
): boolean {
  return input.action === 'reset' && battleBusy(world as WorldView, { generalIds: [generalId] });
}
export const SPECIALTY_RESET_BUSY = '전투가 끝난 뒤에 특기를 초기화할 수 있습니다.';

/** 유산으로 초기화한 전투 특기도 다음에 뽑지 않도록 원장에 남긴다. 원장이 없으면 null이다. */
export function rememberResetSpecialty(
  value: unknown,
  generalId: number,
  current: string | null | undefined,
): NationStrategyState | null {
  const state = value == null ? undefined : readNationStrategy(value as NationStrategyState);
  const name = combatSpecialty(current)?.name;
  if (!state?.basic || !name) return null;
  const entry = (state.basic.generals[String(generalId)] ??= {});
  const slot = entry.war ?? { used: [], nextAge: null, resetFrom: 0 };
  entry.war = { ...slot, used: usedTraits(slot.used, name, 'war') };
  return state;
}

export function applyHeritageSpecialtyPurchase(replay: ReplayState, input: RecordedInput): ReplayState {
  const actor = input.generalId === null ? undefined : replay.state.generals[input.generalId];
  if (!actor || actor.userId === null || actor.removedAt !== undefined)
    throw new Error('전투 특기 구매 장수가 없습니다.');
  const action = heritageSpecialtyInput.parse(input.payload);
  if (specialtyResetBusy(replay.state, actor.id, action)) throw new Error(SPECIALTY_RESET_BUSY);
  const purchase = heritageSpecialtyPurchase(actor, action, addedTraits(replay.state));
  const result = z
    .strictObject({
      cost: z.number().int().positive(),
      combatSpecial: z.string().nullable(),
      heritageSpecialty: heritageSpecialtyState,
    })
    .parse(input.result);
  if (
    !purchase ||
    result.cost !== purchase.cost ||
    result.combatSpecial !== purchase.combatSpecial ||
    result.heritageSpecialty.next !== purchase.heritageSpecialty.next ||
    result.heritageSpecialty.resets !== purchase.heritageSpecialty.resets
  )
    throw new Error('전투 특기 구매 결과가 다릅니다.');
  const nationStrategy =
    result.combatSpecial === null && combatSpecialtyKey(actor) != null
      ? rememberResetSpecialty(replay.state.nationStrategy, actor.id, combatSpecialtyKey(actor))
      : null;
  return {
    ...replay,
    state: {
      ...replay.state,
      ...(nationStrategy ? { nationStrategy } : {}),
      generals: {
        ...replay.state.generals,
        [actor.id]: { ...actor, combatSpecial: result.combatSpecial, heritageSpecialty: result.heritageSpecialty },
      },
    },
  };
}

// core2026 c81d304 monthlySpecialityBetrayAction.ts (MIT): maturity ages after the third season year.
const SPECIALTY_AGE = { retirement: 80, domestic: 12, war: 6, minimumGap: 3 } as const;
/** 나이가 이만큼 되면 특기를 얻는다. 시작 뒤에 들어온 장수는 늦은 해의 절반만큼 앞당긴다. */
export function specialtyAge(age: number, kind: TraitKind, yearsIntoSeason = 0) {
  const gap = Math.round((SPECIALTY_AGE.retirement - age) / SPECIALTY_AGE[kind] - yearsIntoSeason / 2);
  return age + Math.max(gap, SPECIALTY_AGE.minimumGap);
}
function nextSpecialtyAge(view: WorldView, general: WorldView['generals'][number], kind: TraitKind) {
  // 특기를 초기화했거나 은퇴했거나 턴 명령이 만든 장수는 원장에 적힌 나이를 쓴다.
  const saved = traitSlot(view, general.id, kind).nextAge;
  if (saved !== null) return saved;
  const enteredYear = Math.max(view.startYear, general.activeFromYear);
  return specialtyAge(Math.max(0, enteredYear - general.birthYear), kind, enteredYear - view.startYear);
}

/** 시작 3년 뒤부터 해마다 1월에 나이가 찬 장수가 빈 특기 칸을 채운다. */
export function settleHeritageSpecialties(
  state: WorldState,
  { year, month }: { year: number; month: number },
  rng: Rng,
) {
  const logs: { generalId: number; text: string }[] = [];
  if (month !== 1 || year < state.startYear + 3) return logs;
  const generals = Object.values(state.generals)
    .filter(({ activeFromYear, removedAt }) => activeFromYear <= year && removedAt === undefined)
    .sort((a, b) => a.id - b.id);
  for (const kind of ['domestic', 'war'] as const)
    for (const general of generals) {
      if (generalTrait(general, kind) !== null) continue;
      if (year - general.birthYear < nextSpecialtyAge(state, general, kind)) continue;
      const slot = traitSlot(state, general.id, kind);
      const reserved = kind === 'war' ? general.heritageSpecialty?.next : null;
      const name = reserved ?? pickTrait(general, kind, slot.used, rng, addedTraits(state));
      splitCombatTrait(general);
      if (kind === 'domestic') general.special = name;
      else {
        general.combatSpecial = name;
        general.heritageSpecialty = { next: null, resets: general.heritageSpecialty?.resets ?? 0 };
      }
      if (slot.nextAge !== null) writeTraitSlot(state, general.id, kind, { ...slot, nextAge: null });
      logs.push({
        generalId: general.id,
        text: `${TRAIT_KIND_NAMES[kind]} 특기 【${name}】${koreanParticle(name, '을/를')} 익혔습니다!`,
      });
    }
  return logs;
}
