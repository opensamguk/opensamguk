// core2026 81e101f app/game-engine/src/turn/monthlySemiAnnualAction.ts의 도시 내정과 보유 자원 정산을 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import type { GameDate } from '@opensamguk/shared';
import { BALANCE } from '../balance';
import type { WorldState } from '../model/world';
import { financeRates } from '../personnel/financeRates';

export const HALF_YEAR = { months: [1, 7], decay: 0.99, taxStep: 0.5 } as const;
const FIELDS = ['agriculture', 'commerce', 'security', 'defence', 'wall'] as const;

/** 많이 쌓아 둘수록 관리에 더 든다. 1,000 이하는 줄지 않는다. */
const UPKEEP = {
  general: [
    [10_000, 0.97],
    [1_000, 0.99],
  ],
  nation: [
    [100_000, 0.95],
    [10_000, 0.97],
    [1_000, 0.99],
  ],
} as const;
const afterUpkeep = (value: number, rows: readonly (readonly [number, number])[]): number =>
  Math.round(value * (rows.find(([above]) => value > above)?.[1] ?? 1));

/**
 * 1월과 7월에 모든 거점의 내정 수치가 1% 줄고, 주인 없는 거점은 한 번 더 준다.
 * 보급되는 국가 거점은 세율이 20%보다 낮으면 그만큼 오르고 높으면 내려간다.
 * 이어서 장수와 국가가 쌓아 둔 금(1월)이나 쌀(7월)이 많은 만큼 조금 준다.
 */
export function settleHalfYear(state: WorldState, date: GameDate): void {
  if (!(HALF_YEAR.months as readonly number[]).includes(date.month)) return;
  for (const city of Object.values(state.cities)) {
    const nation = city.nationId === null ? undefined : state.nations[city.nationId];
    const growth =
      nation && city.supplied
        ? 1 + (BALANCE.MONTHLY_TAX_RATE - financeRates(nation.financeRates).taxRate) * HALF_YEAR.taxStep
        : 1;
    for (const field of FIELDS) {
      let value = Math.round(city[field] * HALF_YEAR.decay);
      if (city.nationId === null) value = Math.round(value * HALF_YEAR.decay);
      city[field] = growth === 1 ? value : Math.round(Math.min(city[`${field}Max`], value * growth));
    }
  }
  const resource = date.month === 1 ? 'gold' : 'rice';
  for (const general of Object.values(state.generals))
    if (general.removedAt === undefined) general[resource] = afterUpkeep(general[resource], UPKEEP.general);
  for (const nation of Object.values(state.nations)) nation[resource] = afterUpkeep(nation[resource], UPKEEP.nation);
}
