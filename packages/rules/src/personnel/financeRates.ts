import { z } from 'zod';
import { BALANCE } from '../balance';
import type { OfficeBonuses } from './residentOffice';
import type { RecordedInput, ReplayState } from '../replay';

export const NATION_FINANCE_FEATURE = 'nation-finance-v1';
export const NATION_FINANCE_KIND = 'nation.setFinanceRates';

type WallIncomeCity = {
  supplied: boolean;
  defence: number;
  wall: number;
  wallMax: number;
  security: number;
  securityMax: number;
};

// core2026 c81d304, packages/logic/src/economy/nationIncome.ts. MIT (c) 2025 devsam.
export function wallRiceIncome(
  city: WallIncomeCity,
  taxRate: number,
  multiplier: number,
  officeBonus: number,
  capitalLevel: number,
) {
  if (!city.supplied) return 0;
  const base = (city.defence * city.wall) / Math.max(1, city.wallMax) / 3;
  const security = 1 + city.security / Math.max(1, city.securityMax) / 10;
  const capital = capitalLevel > 0 ? 1 + 1 / (3 * capitalLevel) : 1;
  return Math.round(base * security * capital * officeBonus * multiplier) * (taxRate / 0.2);
}

export type TaxCity = WallIncomeCity & {
  cityKey: number;
  commerce: number;
  agriculture: number;
  population: number;
};
/** 도시마다 거두는 세수와 성벽 수입, 그 반올림 합계다. 월간 정산과 도시 적립이 같은 값을 쓴다. */
export function taxIncome(
  cities: readonly TaxCity[],
  resource: 'gold' | 'rice',
  taxRate: number,
  incomeMultiplier = 1,
  bonuses?: OfficeBonuses,
  capital?: { capitalCityKey: number | null; level: number },
) {
  const rows = cities.map((city) => {
    const office = 1 + (bonuses?.get(city.cityKey)?.tax?.percent ?? 0) / 100;
    return {
      tax:
        city[resource === 'gold' ? 'commerce' : 'agriculture'] *
        (city.population / BALANCE.MONTHLY_POPULATION_UNIT) *
        taxRate *
        office,
      wall:
        resource === 'rice' && capital
          ? wallRiceIncome(
              city,
              taxRate,
              incomeMultiplier,
              office,
              city.cityKey === capital.capitalCityKey ? capital.level : 0,
            )
          : 0,
    };
  });
  return {
    rows,
    tax: Math.round(incomeMultiplier * rows.reduce((sum, row) => sum + row.tax, 0)),
    wall: Math.round(rows.reduce((sum, row) => sum + row.wall, 0)),
  };
}

// core2026 c81d304, packages/logic/src/economy/nationIncome.ts. MIT (c) 2025 devsam.
export function salaryByDedication(dedication: number) {
  return 400 + Math.min(30, Math.ceil(Math.sqrt(Math.max(0, dedication)) / 10)) * 200;
}

export function rankedPayroll(members: readonly { dedication: number }[], salaryRate: number, resources: number) {
  const bases = members.map(({ dedication }) => salaryByDedication(dedication));
  const baseTotal = bases.reduce((sum, base) => sum + base, 0);
  const budget = Math.min(Math.round(baseTotal * salaryRate), resources);
  return bases.map((base) => Math.floor((base * budget) / baseTotal));
}
export const financeRatesSchema = z.strictObject({
  taxPercent: z.number().int().min(5).max(30),
  salaryPercent: z.number().int().min(20).max(200),
});
export const financeRatesInput = z.strictObject({
  nationId: z.number().int().positive().max(2_147_483_647),
  rates: financeRatesSchema,
});
export type FinanceRates = z.infer<typeof financeRatesSchema>;

export function storedFinanceRates(raw: unknown) {
  return raw == null ? undefined : financeRatesSchema.parse(raw);
}

export function financeRates(rates?: FinanceRates) {
  return {
    taxRate: rates ? rates.taxPercent / 100 : BALANCE.MONTHLY_TAX_RATE,
    salaryRate: rates ? rates.salaryPercent / 100 : BALANCE.MONTHLY_SALARY_RATE,
  };
}

export function applyFinanceRates(replay: ReplayState, input: RecordedInput): ReplayState {
  const request = financeRatesInput.parse(input.payload);
  const result = financeRatesInput.parse(input.result);
  const actor = input.generalId === null ? undefined : replay.state.generals[input.generalId];
  const nation = replay.state.nations[request.nationId];
  if (
    !actor ||
    actor.userId === null ||
    actor.removedAt !== undefined ||
    actor.nationId !== request.nationId ||
    actor.officerLevel < 5 ||
    !nation ||
    result.nationId !== request.nationId ||
    result.rates.taxPercent !== request.rates.taxPercent ||
    result.rates.salaryPercent !== request.rates.salaryPercent
  )
    throw new Error('국가 세율과 지급률 변경 기록이 올바르지 않습니다.');
  const next = structuredClone(replay);
  next.state.nations[nation.id]!.financeRates = request.rates;
  return next;
}
