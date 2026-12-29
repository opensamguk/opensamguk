// core2026 81e101f packages/logic/src/actionModules/traits의 특기 고르기를 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import type { Rng } from '@opensamguk/shared';
import { toGameDate } from '../clock/clock';
import { combatSpecialty, combatSpecialtyKey } from '../general/combatSpecialty';
import { domesticSpecialty } from '../general/domesticSpecialty';
import type { GeneralProficiency } from '../general/proficiency';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import type { InitialGeneral } from '../world/bootstrap';
import { basicGeneral, type TraitSlot } from './state';

export type TraitKind = 'domestic' | 'war';
type Stat = 'leadership' | 'strength' | 'intel';
// 능력 조건 하나. not은 그 능력이 수뇌 기준보다 낮아야 하고, arm은 그 병종의 숙련이 뽑혀야 한다.
interface Need {
  stat: Stat;
  not?: Stat;
  arm?: number;
}
interface TraitDef {
  name: string;
  // 하나라도 맞으면 후보가 된다.
  needs: readonly Need[];
  // 백분율 특기는 다른 특기보다 먼저 이 확률로 뽑는다.
  percent?: number;
  // 새 월드에서만 뽑는다. 옛 월드는 후보 수가 바뀌면 재생이 달라진다.
  added?: true;
}
const by = (...stats: Stat[]): readonly Need[] => stats.map((stat) => ({ stat }));
const anyStat = by('leadership', 'strength', 'intel');
const arms = (arm: number): readonly Need[] => [
  { stat: 'leadership', not: 'intel', arm },
  { stat: 'strength', arm },
];
export const DOMESTIC_TRAITS: readonly TraitDef[] = [
  { name: '경작', needs: by('intel') },
  { name: '상재', needs: by('intel') },
  { name: '발명', needs: by('intel') },
  { name: '축성', needs: by('strength') },
  { name: '수비', needs: by('strength') },
  { name: '통찰', needs: by('strength') },
  { name: '인덕', needs: by('leadership') },
  { name: '귀모', needs: anyStat, percent: 2.5 },
  { name: '둔전', needs: by('intel'), added: true },
  { name: '균수', needs: by('intel'), added: true },
  { name: '교화', needs: by('leadership'), added: true },
  { name: '영조', needs: by('strength'), added: true },
];
export const WAR_TRAITS: readonly TraitDef[] = [
  { name: '귀병', needs: [{ stat: 'intel', not: 'strength', arm: 4 }] },
  { name: '신산', needs: by('intel') },
  { name: '환술', needs: by('intel'), percent: 5 },
  { name: '집중', needs: by('intel') },
  { name: '신중', needs: by('intel') },
  { name: '반계', needs: by('intel') },
  { name: '보병', needs: arms(1) },
  { name: '궁병', needs: arms(2) },
  { name: '기병', needs: arms(3) },
  { name: '공성', needs: [{ stat: 'leadership', arm: 5 }] },
  { name: '돌격', needs: by('strength') },
  { name: '무쌍', needs: by('strength') },
  { name: '견고', needs: by('strength') },
  { name: '위압', needs: by('strength') },
  { name: '저격', needs: anyStat },
  { name: '필살', needs: anyStat },
  { name: '징병', needs: anyStat },
  { name: '의술', needs: anyStat, percent: 2 },
  { name: '격노', needs: by('strength') },
  { name: '척사', needs: anyStat },
  { name: '연격', needs: by('strength'), added: true },
  { name: '수성', needs: by('leadership'), added: true },
  { name: '유격', needs: by('leadership', 'strength'), added: true },
  { name: '명철', needs: by('intel'), added: true },
  { name: '용맹', needs: by('strength'), added: true },
  { name: '호신', needs: anyStat, added: true },
];
const TRAITS = { domestic: DOMESTIC_TRAITS, war: WAR_TRAITS } as const;
/** 생성 기록에 적힌 월드만 더한 특기를 뽑는다. */
export const addedTraits = (view: Pick<WorldView, 'events'>): boolean => view.events?.config.addedTraits === true;
/** 이 월드에서 고를 수 있는 전투 특기 이름이다. 생성 기록에 없는 월드에서는 더한 특기를 뺀다. */
export const openCombatTrait = (added: boolean, name: string): boolean =>
  added || !WAR_TRAITS.some((row) => row.added && row.name === name);
const traitPool = (kind: TraitKind, added: boolean) => TRAITS[kind].filter((row) => added || !row.added);
export const TRAIT_KIND_NAMES = { domestic: '내정', war: '전투' } as const;

type TraitOwner = { special: string | null; combatSpecial?: string | null };
/** 지금 가진 특기. 이름은 장수 행 한 곳에만 있고 원장에는 전에 쓴 특기와 때만 둔다. */
export function generalTrait(general: TraitOwner, kind: TraitKind): string | null {
  const trait = kind === 'domestic' ? domesticSpecialty(general.special) : combatSpecialty(combatSpecialtyKey(general));
  return trait?.name ?? null;
}
export function traitSlot(view: WorldView, id: number, kind: TraitKind): TraitSlot {
  const slot = view.nationStrategy?.basic?.generals[String(id)]?.[kind];
  return slot ? { ...slot, used: [...slot.used] } : { used: [], nextAge: null, resetFrom: 0 };
}
export function writeTraitSlot(state: WorldState, id: number, kind: TraitKind, slot: TraitSlot): void {
  basicGeneral(state, id)[kind] = slot;
}
/** 전투 특기를 내정 특기와 다른 칸으로 옮긴다. 옛 자료는 한 칸에 전투 특기를 적기도 한다. */
export function splitCombatTrait(general: InitialGeneral): void {
  if (general.combatSpecial !== undefined) return;
  general.combatSpecial = generalTrait(general, 'war');
  general.heritageSpecialty ??= { next: null, resets: 0 };
  if (general.combatSpecial !== null) general.special = null;
}
export function clearTrait(general: InitialGeneral, kind: TraitKind): void {
  splitCombatTrait(general);
  if (kind === 'war') general.combatSpecial = null;
  else general.special = null;
}
export const usedTraits = (
  used: readonly string[],
  current: string | null,
  kind: TraitKind,
  added = false,
): string[] => {
  const now = current === null ? [] : [current];
  const all = [...new Set([...used, ...now])];
  return traitPool(kind, added).every((row) => all.includes(row.name)) ? now : all;
};

// 원작의 수뇌 최소 능력치 65를 기준으로 삼는다.
const CHIEF_STAT = 65;
type Stats = Readonly<Record<Stat, number>>;
function statNeeds({ leadership, strength, intel }: Stats): Set<Stat> {
  const result = new Set<Stat>();
  if (leadership > CHIEF_STAT) result.add('leadership');
  if (strength >= intel * 0.95 && strength > CHIEF_STAT) result.add('strength');
  if (intel >= strength * 0.95 && intel > CHIEF_STAT) result.add('intel');
  return result;
}
function weakStat({ leadership, strength, intel }: Stats): Stat {
  if (leadership * 0.9 > strength && leadership * 0.9 > intel) return 'leadership';
  return strength >= intel ? 'strength' : 'intel';
}
/** 숙련으로 얻는 병종 특기의 병종. 다섯에 하나꼴로만 뽑히고 숙련이 없으면 뽑히지 않는다. */
function dexterityArm(proficiency: DeepReadonly<GeneralProficiency> | undefined, rng: Rng): number | null {
  const rows = [1, 2, 3, 4, 5].map((arm) => ({ arm, value: proficiency?.[arm] ?? 0 }));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  if (rng.next() < 0.8) return null;
  if (rng.int(0, 99) < Math.round(Math.sqrt(total) / 4) || total === 0) return null;
  const best = Math.max(...rows.map((row) => row.value));
  return rng.pick(rows.filter((row) => row.value === best)).arm;
}
export function pickTrait(
  general: Stats & { proficiency?: DeepReadonly<GeneralProficiency> },
  kind: TraitKind,
  used: readonly string[],
  rng: Rng,
  added = false,
): string {
  const strong = statNeeds(general),
    needs = strong.size ? strong : new Set([weakStat(general)]);
  const pick = (skipped: readonly string[]): string | null => {
    const arm = kind === 'war' ? dexterityArm(general.proficiency, rng) : null;
    const meets = (need: Need) =>
      needs.has(need.stat) &&
      (need.not === undefined || (strong.size > 0 && general[need.not] < CHIEF_STAT)) &&
      (need.arm === undefined || need.arm === arm);
    const pool = traitPool(kind, added).flatMap((row) => {
      const need = skipped.includes(row.name) ? undefined : row.needs.find(meets);
      return need ? [{ ...row, need }] : [];
    });
    const trained = pool.filter((row) => row.need.arm !== undefined);
    if (trained.length) return rng.pick(trained).name;
    const normal = pool.filter((row) => row.percent === undefined),
      rare = pool.filter((row) => row.percent !== undefined);
    if (rare.length) {
      let roll = rng.next() * (normal.length ? 100 : rare.reduce((sum, row) => sum + row.percent!, 0));
      for (const row of rare) if ((roll -= row.percent!) < 0) return row.name;
    }
    return normal.length ? rng.pick(normal).name : null;
  };
  const name = pick(used) ?? pick([]);
  if (name === null) throw new Error('얻을 수 있는 특기가 없습니다.');
  return name;
}

export const ageOf = (view: WorldView, id: number, tick: number) =>
  Math.max(0, toGameDate(view.startYear, tick).year - view.generals[id]!.birthYear);
