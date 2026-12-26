// core2026 81e101f app/game-engine/src/turn의 ai/generalAi/core.ts(chooseNpcPromotion)와 npcTaxHandler.ts를 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { rngFor } from '@opensamguk/shared';
import { BALANCE } from '../balance';
import { TICKS_PER_MONTH } from '../clock/constants';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { estimateTaxIncome } from '../monthly/index';
import { appointOfficer, dismissOfficer } from '../personnel/appointments';
import { financeRates, salaryByDedication, type FinanceRates } from '../personnel/financeRates';
import { nationPhilosophy } from '../personnel/nationPhilosophy';
import { courtAbilityRequirement } from '../personnel/nationRank';
import { courtOfficeTitle } from '../personnel/officeNames';
import { residentOfficeBonuses } from '../personnel/residentOffice';
import type { PersonnelLog } from '../personnel/types';
import { npcNationPolicy } from './policy';

export const RULER_AFFAIRS = {
  /** 이 달의 군주 차례에 수뇌를 채우고 세율과 지급률을 정한다. */
  months: [3, 6, 9, 12],
  /** 자리에 있는 NPC 수뇌를 더 나은 사람으로 바꿀 확률. */
  replaceChance: 0.1,
  maxHumanChiefs: 3,
  /** 사람 장수는 이 시간 안에 활동했어야 수뇌로 뽑는다. */
  activeMinutes: 240,
  defaultTax: 15,
  reserveGold: 10_000,
  reserveRice: 12_000,
} as const;

export interface RulerActivity {
  lastActiveTicks: Readonly<Record<number, number>>;
  turnTermMinutes: number;
}

function monthOf(view: WorldView, tick: number) {
  const index = Math.floor(tick / TICKS_PER_MONTH);
  return { year: view.startYear + Math.floor(index / 12), month: (index % 12) + 1 };
}
export const isAffairsMonth = (tick: number) =>
  RULER_AFFAIRS.months.some((month) => month === (Math.floor(tick / TICKS_PER_MONTH) % 12) + 1);

const lowestChief = (level: number) => (level >= 6 ? 5 : level >= 4 ? 7 : level >= 2 ? 9 : 11);

/** 빈 수뇌 자리를 채우고, 가끔 NPC 수뇌를 바꾼다. 사람 수뇌는 해임하지 않는다. */
export function appointCourt(
  view: WorldState,
  rulerId: number,
  tick: number,
  seed: string,
  activity?: RulerActivity,
): { state: WorldState; logs: PersonnelLog[] } {
  let state = view;
  const logs: PersonnelLog[] = [];
  const nationId = state.generals[rulerId]!.nationId!;
  const { level } = state.nations[nationId]!;
  const { year } = monthOf(view, tick);
  const rng = rngFor(seed, 'ruler-appoint', tick, nationId);
  const activeFrom = activity
    ? tick - (Math.floor(RULER_AFFAIRS.activeMinutes / activity.turnTermMinutes) + 1) * TICKS_PER_MONTH
    : 0;
  const present = (userId: string | null, id: number) =>
    userId === null || (activity?.lastActiveTicks[id] ?? Number.NEGATIVE_INFINITY) >= activeFrom;
  const members = () =>
    Object.values(state.generals)
      .filter(
        (general) =>
          general.nationId === nationId &&
          general.id !== rulerId &&
          general.removedAt === undefined &&
          general.activeFromYear <= year,
      )
      .sort(
        (a, b) => b.leadership * 2 + b.strength + b.intel - (a.leadership * 2 + a.strength + a.intel) || a.id - b.id,
      );
  const holder = (officerLevel: number) => members().find((general) => general.officerLevel === officerLevel);
  const humanChiefs = () => members().filter((general) => general.userId !== null && general.officerLevel >= 5).length;
  const seat = (generalId: number, officerLevel: number) => {
    const old = holder(officerLevel);
    for (const step of [
      ...(old ? [(now: WorldState) => dismissOfficer(now, rulerId, old.id)] : []),
      (now: WorldState) => appointOfficer(now, rulerId, generalId, officerLevel),
    ]) {
      const done = step(state);
      if (!done.ok) throw new Error(`군주의 수뇌 임명을 저장할 수 없습니다: ${done.message}`);
      state = done.state;
      logs.push(...done.logs);
    }
  };

  // 사람 수뇌가 없으면 통솔이 가장 높은 사람을 참모로 앉힌다.
  if (humanChiefs() === 0) {
    const adviser = members()
      .filter((general) => general.userId !== null && general.officerLevel <= 4 && present(general.userId, general.id))
      .sort((a, b) => b.leadership - a.leadership || a.id - b.id)[0];
    if (adviser) seat(adviser.id, 11);
  }
  for (let officerLevel = 11; officerLevel >= lowestChief(level); officerLevel--) {
    if (courtOfficeTitle(level, officerLevel) === null) continue;
    const old = holder(officerLevel);
    if (old && (old.userId !== null || rng.next() >= RULER_AFFAIRS.replaceChance)) continue;
    const need = courtAbilityRequirement(officerLevel);
    const next = members().find(
      (general) =>
        general.officerLevel <= 4 &&
        (!need || general[need.stat] >= need.minimum) &&
        present(general.userId, general.id) &&
        (general.userId === null || humanChiefs() < RULER_AFFAIRS.maxHumanChiefs),
    );
    if (next) seat(next.id, officerLevel);
  }
  return { state, logs };
}

/** 도시가 찬 만큼 세율을 올리고, 다가오는 정산의 세입과 봉록을 견주어 지급률을 정한다. */
export function chooseFinanceRates(view: WorldView, rulerId: number, tick: number): FinanceRates {
  const nation = view.nations[view.generals[rulerId]!.nationId!]!;
  const { year, month } = monthOf(view, tick);
  const cities = Object.values(view.cities)
    .filter((city) => city.nationId === nation.id && city.supplied && city.kind !== 'PASS' && city.kind !== 'FIELD')
    .sort((a, b) => a.cityKey - b.cityKey);
  const salaryPercent = nation.financeRates?.salaryPercent ?? Math.round(financeRates().salaryRate * 100);
  if (!cities.length) return { taxPercent: RULER_AFFAIRS.defaultTax, salaryPercent };
  const full = (value: number, max: number) => (max > 0 ? value / max : 0);
  let population = 0,
    all = 0;
  for (const city of cities) {
    const people = full(city.population, city.populationMax);
    population += people;
    all +=
      (people +
        full(city.agriculture, city.agricultureMax) +
        full(city.commerce, city.commerceMax) +
        full(city.security, city.securityMax) +
        full(city.defence, city.defenceMax) +
        full(city.wall, city.wallMax)) /
      6;
  }
  const developed = (population + all) / cities.length / 2;
  const taxPercent = developed > 0.95 ? 25 : developed > 0.7 ? 20 : developed > 0.5 ? 15 : 10;
  // 금은 1월과 7월, 쌀은 4월과 10월에 들어온다.
  const resource = month === 12 || month === 6 ? 'gold' : 'rice';
  const { gross } = estimateTaxIncome(
    cities,
    0,
    resource,
    residentOfficeBonuses(view, year),
    nationPhilosophy(nation.philosophy)?.[resource],
    financeRates({ taxPercent, salaryPercent: 100 }),
    0,
    nation,
  );
  // 원작처럼 군주 자신의 봉록은 셈에서 뺀다.
  const payroll = Math.max(
    1,
    Object.values(view.generals)
      .filter(
        (general) =>
          general.nationId === nation.id &&
          general.id !== rulerId &&
          general.removedAt === undefined &&
          general.activeFromYear <= year,
      )
      .reduce((sum, general) => sum + salaryByDedication(general.dedication), 0),
  );
  const policy = npcNationPolicy(nation);
  const reserve =
    resource === 'gold'
      ? (policy.reserveGold ?? RULER_AFFAIRS.reserveGold)
      : (policy.reserveRice ?? RULER_AFFAIRS.reserveRice);
  const spare = nation[resource] + gross - reserve * 2;
  let salary = Math.trunc((gross / payroll) * 90);
  if (spare > payroll) salary = Math.max(salary, Math.trunc(((spare / payroll) * 80 + salary) / 2));
  return { taxPercent, salaryPercent: Math.max(20, Math.min(200, salary)) };
}

/** 분기 끝 달의 군주 차례에 국가 명령보다 먼저 한다. */
export function runRulerAffairs(
  view: WorldState,
  rulerId: number,
  tick: number,
  seed: string,
  duties: { promotion: boolean; finance: boolean },
  activity?: RulerActivity,
): { state: WorldState; logs: PersonnelLog[] } {
  const ruler = view.generals[rulerId];
  if (!isAffairsMonth(tick) || ruler?.nationId == null || ruler.officerLevel !== BALANCE.RULER_LEVEL)
    return { state: view, logs: [] };
  const court = duties.promotion
    ? appointCourt(view, rulerId, tick, seed, activity)
    : { state: view, logs: [] as PersonnelLog[] };
  if (!duties.finance) return court;
  const rates = chooseFinanceRates(court.state, rulerId, tick);
  const nation = court.state.nations[ruler.nationId]!;
  if (nation.financeRates?.taxPercent === rates.taxPercent && nation.financeRates.salaryPercent === rates.salaryPercent)
    return court;
  const state = cloneWorld(court.state);
  state.nations[nation.id]!.financeRates = rates;
  return { state, logs: court.logs };
}
