import {
  financeRates,
  storedFinanceRates,
  rankedPayroll,
  cityWarIncome,
  estimateTaxIncome,
  isTroopLeader,
  nationPhilosophy,
  nowTick,
  residentOfficeBonuses,
  toGameDate,
  type WorldView,
} from '@opensamguk/rules';
import { worldClock } from '../queries';

type TaxCity = Parameters<typeof estimateTaxIncome>[0][number];
type City = TaxCity & { populationMax: number; warCasualties?: number | null };
type Member = { id: number; dedication: number; activeFromYear: number; removedAt: number | null };
type World = Parameters<typeof worldClock>[0] & {
  startYear: number;
};

function nextTaxDate(current: { year: number; month: number }, first: number, second: number) {
  const month = current.month <= first ? first : current.month <= second ? second : first;
  return { month, year: current.year + (month < current.month ? 1 : 0) };
}

type NationFinanceSource = {
  philosophy: string;
  financeRates: unknown;
  capitalCityKey: number | null;
  level: number;
  gold?: number;
  rice?: number;
};
function projectedWarIncome(cities: readonly City[], nation?: NationFinanceSource | null): { warIncome: number } {
  const multiplier = nationPhilosophy(nation?.philosophy)?.gold;
  return {
    warIncome:
      nation && nation.level > 0
        ? cities.reduce(
            (sum, city) =>
              sum + cityWarIncome({ supplied: city.supplied, warCasualties: city.warCasualties ?? 0 }, multiplier),
            0,
          )
        : 0,
  };
}
export const effectiveFinanceRates = (nation?: NationFinanceSource | null) =>
  financeRates(storedFinanceRates(nation?.financeRates));

export function projectCityIncome(
  world: World,
  now: number,
  city: City,
  state?: WorldView,
  nation?: NationFinanceSource | null,
) {
  const current = toGameDate(world.startYear, nowTick(worldClock(world), now));
  const estimate = (resource: 'gold' | 'rice', first: number, second: number) => {
    const date = nextTaxDate(current, first, second);
    const bonuses = state?.officeEffects ? residentOfficeBonuses(state, date.year) : undefined;
    const multiplier = nationPhilosophy(nation?.philosophy)?.[resource];
    const income = estimateTaxIncome(
      [city],
      0,
      resource,
      bonuses,
      multiplier,
      effectiveFinanceRates(nation),
      0,
      nation ?? undefined,
    );
    return {
      ...date,
      amount: income.gross,
      wallIncome: income.wallIncome,
    };
  };
  return { gold: estimate('gold', 1, 7), rice: estimate('rice', 4, 10), ...projectedWarIncome([city], nation) };
}

export function nationPopulation(settlements: readonly City[]) {
  return {
    population: settlements.reduce((sum, city) => sum + city.population, 0),
    populationMax: settlements.reduce((sum, city) => sum + city.populationMax, 0),
  };
}

export function projectNationFinance(
  world: World,
  now: number,
  settlements: readonly City[],
  generals: readonly Member[],
  state?: WorldView,
  nation?: NationFinanceSource,
) {
  const current = toGameDate(world.startYear, nowTick(worldClock(world), now));
  const estimate = (resource: 'gold' | 'rice', first: number, second: number) => {
    const { year, month } = nextTaxDate(current, first, second);
    const members = generals.filter(
      (general) =>
        general.removedAt === null && general.activeFromYear <= year && !(state && isTroopLeader(state, general.id)),
    );
    const bonuses = state?.officeEffects ? residentOfficeBonuses(state, year) : undefined;
    const multiplier = nationPhilosophy(nation?.philosophy)?.[resource];
    const rates = effectiveFinanceRates(nation);
    const reserves = 0;
    const totals = estimateTaxIncome(
      settlements,
      members.length,
      resource,
      bonuses,
      multiplier,
      rates,
      reserves,
      nation,
    );
    const payments = rankedPayroll(members, rates.salaryRate, totals.gross + reserves);
    const payroll = payments.reduce((sum, amount) => sum + amount, 0);
    return {
      totals: {
        year,
        month,
        gross: totals.gross,
        wallIncome: totals.wallIncome,
        payroll,
        net: totals.gross - payroll,
        perGeneral: members.length ? Math.floor(payroll / members.length) : 0,
      },
      salaries: new Map(members.map(({ id }, index) => [id, payments[index]!])),
      cityGross: new Map(
        settlements.map((city) => [
          city.cityKey,
          estimateTaxIncome([city], 0, resource, bonuses, multiplier, rates, 0, nation).gross,
        ]),
      ),
    };
  };
  const gold = estimate('gold', 1, 7);
  const rice = estimate('rice', 4, 10);
  return {
    financeEstimate: {
      ...projectedWarIncome(settlements, nation),
      gold: gold.totals,
      rice: rice.totals,
      destination: 'city' as const,
    },
    salaries: { gold: gold.salaries, rice: rice.salaries },
    cityIncome: new Map(
      settlements.map((city) => [
        city.cityKey,
        { gold: gold.cityGross.get(city.cityKey)!, rice: rice.cityGross.get(city.cityKey)! },
      ]),
    ),
  };
}
