// core2026 81e101f packages/logic/src/actions/turn/general/che_인재탐색.ts, nation/che_의병모집.ts의
// 발견 확률과 새 장수 능력치 규칙을 옮겼다. MIT (c) 2025 devsam. resources/NOTICE.md.
import type { Rng } from '@opensamguk/shared';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { Actor } from '../commands/types';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import type { InitialGeneral } from '../world/bootstrap';
import { basicGeneral } from './state';

export const RECRUIT = {
  worldGenerals: 500,
  statTotal: 150,
  statMin: 10,
  statMax: 75,
  gold: 1000,
  rice: 1000,
} as const;
export const SURNAMES = [
  ...['강', '고', '공', '곽', '관', '구', '금', '노', '뇌', '누', '당', '도', '동', '두', '등', '마', '맹', '모'],
  ...['문', '미', '반', '방', '배', '백', '범', '변', '부', '사', '서', '석', '설', '성', '소', '손', '송', '순'],
  ...['신', '심', '안', '양', '엄', '여', '염', '오', '왕', '우', '원', '위', '유', '육', '윤', '은', '이', '임'],
  ...['장', '저', '전', '정', '제', '조', '종', '좌', '주', '진', '채', '초', '최', '태', '포', '하', '한', '허'],
  ...['호', '화', '황'],
] as const;

export const presentGenerals = (view: WorldView, tick: number) => {
  const year = toGameDate(view.startYear, tick).year;
  return Object.values(view.generals).filter((row) => row.removedAt === undefined && row.activeFromYear <= year);
};
/** 새 장수를 더 만들 수 있는 자리. 가문 규칙의 장수 상한을 함께 쓴다. */
export function recruitRoom(view: WorldView): number {
  const limit = view.lineage?.config.limits.maxGenerals ?? 0;
  return Math.max(0, limit - Object.keys(view.generals).length);
}
const generated = (view: WorldView, general: DeepReadonly<InitialGeneral>) =>
  general.userId === null && view.nationStrategy?.basic?.generals[String(general.id)]?.origin !== undefined;
export function talentChance(view: WorldView, tick: number): number {
  const present = presentGenerals(view, tick),
    // 턴 명령이 만든 장수는 반만 센다.
    npc = present.filter((row) => generated(view, row)).length,
    current = Math.trunc(present.length - npc + npc / 2);
  const main = Math.pow(Math.max(0, RECRUIT.worldGenerals - current) / RECRUIT.worldGenerals, 6);
  return Math.max(main, npc < 50 ? 1 / (npc / 3 + 1) : 1 / RECRUIT.worldGenerals);
}
/** 의병을 뺀 모든 장수. 인재탐색의 평균 숙련을 셀 때 쓴다. */
export const countedGenerals = (view: WorldView, tick: number) =>
  presentGenerals(view, tick).filter(
    (row) => !generated(view, row) || view.nationStrategy!.basic!.generals[String(row.id)]!.origin !== 'volunteer',
  );
type Proficiency = readonly [number, number, number, number, number];
export function averageProficiency(rows: readonly DeepReadonly<InitialGeneral>[]): Proficiency {
  const average = (arm: number) =>
    rows.reduce((sum, row) => sum + (row.proficiency?.[arm] ?? 0), 0) / Math.max(1, rows.length);
  return [average(1), average(2), average(3), average(4), average(5)];
}

export function recruitName(state: WorldState, rng: Rng, taken: readonly string[] = []): string {
  const birth = state.lineage!.config.birth,
    used = new Set([...Object.values(state.generals).map((row) => row.name), ...taken]);
  for (let attempt = 0; attempt < 100; attempt++) {
    const name = rng.pick(SURNAMES) + rng.pick(birth.givenNames);
    if (!used.has(name)) return name;
  }
  for (let number = 2; ; number++) {
    const name = `${rng.pick(SURNAMES)}${rng.pick(birth.givenNames)}${number}`;
    if (!used.has(name)) return name;
  }
}

type RecruitKind = 'strength' | 'intel' | 'both';
export interface RecruitSpec {
  origin: 'scout' | 'volunteer';
  name: string;
  nationId: number | null;
  // 둘 이상이면 하나를 뽑는다.
  cityKeys: readonly number[];
  age: number;
  lifespan: number;
  experience: number;
  dedication: number;
  // 무장, 지장, 무지장의 무게
  kinds: readonly [number, number, number];
  // 이미 있는 장수들의 병과별 평균 숙련
  proficiency: Proficiency;
  // 내정 특기와 전투 특기를 얻는 나이
  traitAges: readonly [number, number];
}
/** 앞 네 병과의 평균을 더해 유형에 맞게 나눈다. */
function shareProficiency(kind: RecruitKind, average: Proficiency, rng: Rng): number[] {
  const total = average[0] + average[1] + average[2] + average[3];
  const focused = (main: number) => [0, 1, 2, 3].map((arm) => (arm === main ? (total * 5) / 8 : total / 8));
  const rows =
    kind === 'strength'
      ? focused(rng.pick([0, 1, 2]))
      : kind === 'intel'
        ? focused(3)
        : [0, 1, 2, 3].map(() => total / 4);
  return [...rows, average[4]].map(Math.trunc);
}
export function addRecruit(state: WorldState, actor: Actor, spec: RecruitSpec, rng: Rng): InitialGeneral {
  if (recruitRoom(state) < 1) throw new Error('새 장수를 만들 자리가 없습니다.');
  const tick = actor.tick ?? 0,
    year = toGameDate(state.startYear, tick).year,
    id = Math.max(0, ...Object.keys(state.generals).map(Number)) + 1;
  const affinity = rng.int(1, 150),
    kind = pickRecruitKind(rng, ...spec.kinds);
  const main = RECRUIT.statMax - rng.int(0, RECRUIT.statMin),
    other = RECRUIT.statMin + rng.int(0, Math.trunc(RECRUIT.statMin / 2)),
    sub = RECRUIT.statTotal - main - other;
  const stats =
    kind === 'strength'
      ? { leadership: sub, strength: main, intel: other }
      : kind === 'intel'
        ? { leadership: sub, strength: other, intel: main }
        : { leadership: other, strength: sub, intel: main };
  const proficiency = shareProficiency(kind, spec.proficiency, rng);
  // 정치, 매력, 성별은 원작에 없다. 정치와 매력의 합을 100으로 두어 우리 NPC 총합 250에 맞춘다.
  const politics = 50 + rng.int(-15, 15),
    sex = rng.int(0, 9999) < state.lineage!.config.birth.femaleBp ? 'FEMALE' : 'MALE';
  const five = Object.values(state.generals).some((row) => Object.hasOwn(row, 'politics'));
  const general: InitialGeneral = {
    id,
    userId: null,
    affinity,
    name: spec.name,
    sex,
    portraitId: null,
    nationId: spec.nationId,
    cityKey: spec.cityKeys.length > 1 ? rng.pick(spec.cityKeys) : spec.cityKeys[0]!,
    ...stats,
    ...(five ? { politics, charm: 100 - politics } : {}),
    officerLevel: spec.nationId === null ? 0 : 1,
    birthYear: year - spec.age,
    deathYear: year + spec.lifespan,
    activeFromYear: year,
    personality: null,
    special: null,
    gold: RECRUIT.gold,
    rice: RECRUIT.rice,
    crew: 0,
    crewType: actor.unitSet?.defaultCrewTypeId ?? state.generals[actor.generalId]!.crewType,
    train: 0,
    atmos: 0,
    experience: spec.experience,
    dedication: spec.dedication,
    age: spec.age,
    injury: 0,
    // 지금 처리하는 턴보다 뒤에 첫 턴이 온다.
    nextTurnTick: tick + rng.int(1, TICKS_PER_MONTH),
  };
  if (proficiency.some((value) => value > 0))
    general.proficiency = Object.fromEntries(proficiency.map((value, index) => [String(index + 1), value]));
  state.generals[id] = general;
  const entry = basicGeneral(state, id);
  entry.origin = spec.origin;
  entry.domestic = { used: [], nextAge: spec.traitAges[0], resetFrom: 0 };
  entry.war = { used: [], nextAge: spec.traitAges[1], resetFrom: 0 };
  const campaign = state.campaign;
  if (campaign) {
    if (campaign.revision === 2_147_483_647) throw new Error('부곡 변경 번호 한도에 닿았습니다.');
    campaign.sources[String(id)] = `command:${tick}#general:${id}`;
    campaign.revision++;
  }
  return general;
}
function pickRecruitKind(rng: Rng, strength: number, intel: number, both: number): RecruitKind {
  const roll = rng.next() * (strength + intel + both);
  return roll < strength ? 'strength' : roll < strength + intel ? 'intel' : 'both';
}
