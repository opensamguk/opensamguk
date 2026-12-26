// 능력치와 나이 규칙의 출처: core2026 81e101f app/game-engine/src/turn/monthly{CreateManyNpc,RaiseNpcNation}Action.ts.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import type { Rng } from '@opensamguk/shared';
import { RECRUIT, recruitRoom } from '../basicCommands/recruits';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { generalPersonalityChoices } from '../general/personality';
import type { GeneralProficiency } from '../general/proficiency';
import type { WorldState } from '../model/world';
import type { InitialGeneral } from '../world/bootstrap';

export type NpcStats = Pick<InitialGeneral, 'leadership' | 'strength' | 'intel'>;
/** 우리 능력치의 위 끝이다. 이민족의 능력도 여기서 멈춘다. */
export const STAT_LIMIT = 100;
export interface Newcomer {
  name: string;
  sex?: InitialGeneral['sex'];
  nationId: number | null;
  cityKey: number;
  stats: NpcStats;
  age: number;
  /** 앞으로 몇 해를 사는지다. */
  lifespan: number;
  experience: number;
  dedication: number;
  gold: number;
  rice: number;
  officerLevel?: number;
  personality?: string;
  special?: string;
  combatSpecial?: string;
  proficiency?: readonly number[];
}

/** 주 능력, 낮은 능력, 남은 몫으로 나눈다. both는 지력과 무력이 함께 높은 유형이다. */
export function npcStats(rng: Rng, kinds: readonly ('strength' | 'intel' | 'both')[]): NpcStats {
  const { statTotal, statMin, statMax } = RECRUIT;
  const kind = rng.pick(kinds);
  const main = statMax - rng.int(0, statMin);
  const low = statMin + rng.int(0, Math.trunc(statMin / 2));
  const rest = statTotal - main - low;
  if (kind === 'strength') return { leadership: rest, strength: main, intel: low };
  if (kind === 'intel') return { leadership: rest, strength: low, intel: main };
  return { leadership: low, strength: rest, intel: main };
}

/** 사건이 만든 장수를 월드에 넣는다. 자리가 없으면 null이다. */
export function addNewcomer(state: WorldState, tick: number, person: Newcomer, rng: Rng): InitialGeneral | null {
  if (recruitRoom(state) < 1) return null;
  const { config } = state.events!;
  const { year } = toGameDate(state.startYear, tick);
  const id = Math.max(0, ...Object.keys(state.generals).map(Number)) + 1;
  const politics = 50 + rng.int(-15, 15);
  const general: InitialGeneral = {
    id,
    userId: null,
    affinity: rng.int(1, 150),
    name: person.name,
    sex: person.sex ?? (rng.int(0, 9999) < state.lineage!.config.birth.femaleBp ? 'FEMALE' : 'MALE'),
    portraitId: null,
    nationId: person.nationId,
    cityKey: person.cityKey,
    leadership: Math.min(STAT_LIMIT, person.stats.leadership),
    strength: Math.min(STAT_LIMIT, person.stats.strength),
    intel: Math.min(STAT_LIMIT, person.stats.intel),
    ...(config.fiveStats ? { politics, charm: 100 - politics } : {}),
    officerLevel: person.officerLevel ?? (person.nationId === null ? 0 : 1),
    birthYear: year - person.age,
    deathYear: year + person.lifespan,
    activeFromYear: year,
    personality: person.personality ?? rng.pick(generalPersonalityChoices).name,
    special: person.special ?? null,
    ...(person.combatSpecial === undefined
      ? {}
      : { combatSpecial: person.combatSpecial, heritageSpecialty: { next: null, resets: 0 } }),
    gold: person.gold,
    rice: person.rice,
    crew: 0,
    crewType: config.crewType,
    train: 0,
    atmos: 0,
    experience: person.experience,
    dedication: person.dedication,
    age: person.age,
    injury: 0,
    nextTurnTick: tick + rng.int(0, TICKS_PER_MONTH - 1),
  };
  if (person.proficiency?.some((value) => value > 0))
    general.proficiency = Object.fromEntries(
      person.proficiency.map((value, index) => [String(index + 1), value]),
    ) as GeneralProficiency;
  state.generals[id] = general;
  const campaign = state.campaign;
  if (campaign) {
    if (campaign.revision === 2_147_483_647) throw new Error('부곡 변경 번호 한도에 닿았습니다.');
    campaign.sources[String(id)] = `command:${tick}#general:${id}`;
    campaign.revision++;
  }
  return general;
}
