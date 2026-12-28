// 후보 수, 유효 기간, 다시 고르기 대기와 숙련 합의 분포는 core2026 81e101ff(MIT, resources/NOTICE.md)의
// app/game-engine/src/turn/selectPoolService.ts와 resources/general-pool/SPoolUnderU30.json에서 셌다.
// 원작 후보의 이름과 아이콘은 쓰지 않고 시드로 새로 만든다.
import { rngFor, type Rng } from '@opensamguk/shared';
import { SURNAMES } from '../basicCommands/recruits';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { WorldState, WorldView } from '../model/world';
import type { InitialGeneral } from '../world/bootstrap';
import type { StatRules } from '../world/resources';
import type { FIVE_STAT_KEYS } from '../general/fiveStats';
import { CANDIDATE_RULES, type CandidateChoice } from './candidateChoice';
import { editEvents } from './effects';

/** 원작 후보 1,844명의 숙련 합 십분위다. */
const PROFICIENCY_DECILES = [179_527, 243_904, 307_605, 377_291, 442_324, 512_956, 597_884, 703_344, 901_460] as const;
/** 원작 후보의 특기와 그 수다. */
const WARRIOR = [
  ...[['저격', 251] as const, ['필살', 156] as const, ['격노', 152] as const, ['무쌍', 100] as const],
  ...[['돌격', 98] as const, ['견고', 91] as const, ['위압', 85] as const, ['궁병', 12] as const],
  ...[['기병', 12] as const, ['보병', 10] as const, ['공성', 8] as const],
];
const STRATEGIST = [
  ...[['징병', 169] as const, ['척사', 166] as const, ['집중', 125] as const, ['신중', 106] as const],
  ...[['신산', 99] as const, ['반계', 81] as const, ['환술', 48] as const, ['귀병', 38] as const],
  ['의술', 37] as const,
];
const total = (rows: readonly (readonly [string, number])[]) => rows.reduce((sum, [, count]) => sum + count, 0);

type StatKey = (typeof FIVE_STAT_KEYS)[number];
export interface Candidate {
  index: number;
  name: string;
  sex: 'MALE' | 'FEMALE';
  stats: { leadership: number; strength: number; intel: number; politics?: number; charm?: number };
  specialty: string;
  /** 병과 1번부터 5번까지의 숙련이다. */
  proficiency: number[];
}
export const candidateWindow = (tick: number): number =>
  Math.floor(tick / (CANDIDATE_RULES.validTurns * TICKS_PER_MONTH));

function weighted<T>(rows: readonly (readonly [T, number])[], rng: Rng): T {
  let roll = rng.next() * rows.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of rows) if ((roll -= weight) < 0) return value;
  return rows[rows.length - 1]![0];
}
/** 무게대로 나누되 월드의 능력치 합계와 범위를 정확히 지킨다. */
function shareStats(rules: StatRules, weights: readonly (readonly [StatKey, number])[]): Candidate['stats'] {
  const room = rules.max - rules.min;
  const spare = rules.total - rules.min * weights.length;
  const sum = weights.reduce((value, [, weight]) => value + weight, 0);
  const shares = weights.map(([, weight]) => Math.min(room, Math.floor((spare * weight) / sum)));
  let left = spare - shares.reduce((value, share) => value + share, 0);
  while (left > 0) {
    const open = shares.findIndex((share) => share < room);
    if (open < 0) throw new Error('능력치 합계를 나눌 수 없습니다.');
    const share = Math.min(left, room - shares[open]!);
    shares[open]! += share;
    left -= share;
  }
  return Object.fromEntries(weights.map(([key], index) => [key, rules.min + shares[index]!])) as Candidate['stats'];
}

/** 한 계정이 이 기간에 보는 후보다. 시드, 계정, 기간만으로 정해져 엔진과 재생이 같은 후보를 다시 만든다. */
export function generalCandidates(world: WorldView, rules: StatRules, userId: string, window: number): Candidate[] {
  const birth = world.lineage!.config.birth;
  const rng = rngFor(world.events!.seed, 'candidates', userId, window);
  const names = new Set<string>();
  return Array.from({ length: CANDIDATE_RULES.count }, (_, index) => {
    const strategist = rng.next() * (total(WARRIOR) + total(STRATEGIST)) < total(STRATEGIST);
    let name = rng.pick(SURNAMES) + rng.pick(birth.givenNames);
    for (let again = 0; names.has(name) && again < 100; again++) name = rng.pick(SURNAMES) + rng.pick(birth.givenNames);
    names.add(name);
    const jitter = () => 0.9 + rng.next() * 0.2;
    const [main, low]: [StatKey, StatKey] = strategist ? ['intel', 'strength'] : ['strength', 'intel'];
    const stats = shareStats(rules, [
      [main, 5 * jitter()],
      ['leadership', 4 * jitter()],
      ...(rules.count === 5
        ? ([['politics', 2.5 * jitter()] as const, ['charm', 2.5 * jitter()] as const] as const)
        : []),
      [low, 0.5 * jitter()],
    ]);
    const sum = weighted(
      PROFICIENCY_DECILES.map((value) => [value, value] as const),
      rng,
    );
    const focus = strategist ? 3 : rng.int(0, 2);
    const parts = Array.from({ length: 5 }, (_, arm) => (arm === focus ? 6 : 1) * jitter());
    const whole = parts.reduce((value, part) => value + part, 0);
    return {
      index,
      name,
      sex: rng.int(0, 9999) < birth.femaleBp ? ('FEMALE' as const) : ('MALE' as const),
      stats,
      specialty: weighted(strategist ? STRATEGIST : WARRIOR, rng),
      proficiency: parts.map((part) => Math.floor((sum * part) / whole)),
    };
  });
}

/** 고른 번호의 후보다. 기간이 지난 후보는 고를 수 없다. */
export function chosenCandidate(
  world: WorldView,
  rules: StatRules,
  userId: string,
  choice: CandidateChoice,
  tick: number,
): Candidate | null {
  // 보낸 뒤 처리까지 기간이 바뀔 수 있어 바로 앞 기간까지 받는다.
  const now = candidateWindow(tick);
  if (!world.events || !world.lineage || (choice.window !== now && choice.window !== now - 1)) return null;
  return generalCandidates(world, rules, userId, choice.window)[choice.index] ?? null;
}
/** 후보의 특기와 숙련을 장수의 저장 모양으로 바꾼다. */
export const candidateTraits = (
  candidate: Candidate,
): Pick<InitialGeneral, 'combatSpecial' | 'heritageSpecialty' | 'proficiency'> => ({
  combatSpecial: candidate.specialty,
  heritageSpecialty: { next: null, resets: 0 },
  proficiency: Object.fromEntries(candidate.proficiency.map((value, index) => [String(index + 1), value])),
});
export const matchesCandidate = (
  value: { name: string; sex?: string | undefined } & Partial<Record<StatKey, number | undefined>>,
  { name, sex, stats }: Candidate,
): boolean =>
  value.name === name &&
  value.sex === sex &&
  (['leadership', 'strength', 'intel', 'politics', 'charm'] as const).every((key) => value[key] === stats[key]);
/** 고른 때부터 다시 고를 수 있는 시각을 적는다. */
export function startRepickWait(state: WorldState, generalId: number, tick: number): void {
  editEvents(state).repicks[generalId] = tick + CANDIDATE_RULES.waitTurns * TICKS_PER_MONTH;
}
