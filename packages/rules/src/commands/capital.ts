// core2026 81e101f packages/logic/src/actions/turn/nation/che_천도.ts와
// app/game-engine/src/turn/ai/generalAi/nation/capital.ts를 우리 월드 구조로 다시 썼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { z } from 'zod';
import type { WorldView } from '../model/world';
import { withPrepare } from '../preparedTurns/withPrepare';
import { refreshSupply } from '../supply';
import { developmentCost, DEVELOPMENT_FACTORS } from './developmentCost';
import { actPart, cityPart, generalPart, logSentence, textPart } from './logging';
import { defineCommand, fail, ownCity, positive, success } from './support';

export const CAPITAL_RULES = { turnsPerStep: 2, reserveGold: 0, reserveRice: 2000, meritPerTurn: 5 } as const;

/** 자기 국가 거점만 밟아 닿는 거리. 닿지 못하는 거점은 들어 있지 않다. */
export function nationDistances(view: WorldView, nationId: number, from: number): Map<number, number> {
  const distances = new Map([[from, 0]]);
  const queue = [from];
  for (const key of queue)
    for (const next of view.cities[key]?.connections ?? [])
      if (!distances.has(next) && view.cities[next]?.nationId === nationId) {
        distances.set(next, distances.get(key)! + 1);
        queue.push(next);
      }
  return distances;
}

export interface CapitalPlan {
  distance: number;
  /** 준비까지 합친 턴 수. */
  turns: number;
  gold: number;
  rice: number;
}

/** 수도에서 그 도시까지 천도하는 데 드는 턴과 국고 조건. 길이 없으면 null이다. */
export function capitalPlan(view: WorldView, nationId: number, cityKey: number, tick: number): CapitalPlan | null {
  const capital = view.nations[nationId]?.capitalCityKey;
  const distance = capital == null ? undefined : nationDistances(view, nationId, capital).get(cityKey);
  if (distance === undefined) return null;
  const cost = developmentCost(view, tick) * DEVELOPMENT_FACTORS.capital * 2 ** distance;
  return {
    distance,
    turns: 1 + distance * CAPITAL_RULES.turnsPerStep,
    gold: CAPITAL_RULES.reserveGold + cost,
    rice: CAPITAL_RULES.reserveRice + cost,
  };
}

const amount = (value: number) => value.toLocaleString('ko-KR');

/** 국가 예턴 화면이 고른 도시 옆에 보여 줄 조건. */
export function capitalNote(view: WorldView, nationId: number, cityKey: number, tick: number): string | null {
  const plan = capitalPlan(view, nationId, cityKey, tick);
  return plan && plan.distance > 0
    ? `${plan.turns}턴이 걸립니다. 국고에 금 ${amount(plan.gold)}, 쌀 ${amount(plan.rice)} 이상이 있어야 하지만 쓰지는 않습니다.`
    : null;
}

const move = defineCommand({
  key: 'nation_capital',
  name: '천도',
  category: 'nation',
  target: 'nation',
  args: z.strictObject({ cityKey: positive }),
  check(view, actor, args) {
    const nation = view.nations[view.generals[actor.generalId]!.nationId!]!,
      city = view.cities[args.cityKey];
    if (city?.nationId !== nation.id) return fail('NOT_OWN_CITY', '자국 도시만 수도로 정할 수 있습니다.');
    if (city.kind === 'PASS' || city.kind === 'FIELD') return fail('BAD_TARGET', '관문은 수도로 정할 수 없습니다.');
    if (nation.capitalCityKey === null) return fail('BAD_STATE', '수도가 없는 국가는 천도할 수 없습니다.');
    if (nation.capitalCityKey === args.cityKey) return fail('BAD_STATE', '이미 수도입니다.');
    const place = ownCity(view, actor);
    if (place) return place;
    const plan = capitalPlan(view, nation.id, args.cityKey, actor.tick ?? 0);
    if (!plan) return fail('NOT_ADJACENT', '수도에서 그 도시까지 자국 도시로 이어진 길이 없습니다.');
    if (!city.supplied) return fail('NO_SUPPLY', '옮길 도시의 보급이 끊겼습니다.');
    if (nation.gold < plan.gold) return fail('NO_GOLD', `국고에 금 ${amount(plan.gold)} 이상이 있어야 합니다.`);
    return nation.rice < plan.rice ? fail('NO_RICE', `국고에 쌀 ${amount(plan.rice)} 이상이 있어야 합니다.`) : null;
  },
  change(state, actor, args) {
    const general = state.generals[actor.generalId]!,
      nation = state.nations[general.nationId!]!,
      merit = capitalPlan(state, nation.id, args.cityKey, actor.tick ?? 0)!.turns * CAPITAL_RULES.meritPerTurn;
    nation.capitalCityKey = args.cityKey;
    general.experience += merit;
    general.dedication += merit;
    refreshSupply(state);
    const place = [cityPart(state.cities[args.cityKey]!), textPart(' '), actPart('nation_capital', '천도')];
    return {
      ...success(place),
      history: [{ nationId: nation.id, ...logSentence([generalPart(general), textPart(': '), ...place]) }],
    };
  },
});

export const nationCapital = withPrepare(move, {
  preReqTurn(view, actor, raw) {
    const nationId = view.generals[actor.generalId]!.nationId!;
    const plan = capitalPlan(view, nationId, (raw as { cityKey: number }).cityKey, actor.tick ?? 0);
    if (!plan) throw new Error('천도할 길이 없습니다.');
    return plan.turns - 1;
  },
});

export interface CapitalChoice {
  cityKeys: number[];
  /** 준비하던 천도를 이어 간다. */
  continuing: boolean;
}

/**
 * NPC 국가가 옮길 수도. 준비하던 천도가 있으면 그대로 잇고, 없으면 주민이 많고 내정이 앞서며
 * 영토 한가운데에 가까운 도시를 향해 한 칸 옮긴다. 수도가 이미 상위 4분의 1이면 옮기지 않는다.
 */
export function chooseCapital(view: WorldView, nationId: number, officerLevel: number): CapitalChoice | null {
  const capital = view.nations[nationId]?.capitalCityKey;
  if (capital == null) return null;
  const record = view.preparedTurns?.nations[nationId]?.[officerLevel];
  if (record?.commandKey === 'nation_capital') {
    const { cityKey } = record.args as { cityKey: number };
    if (cityKey !== capital) return { cityKeys: [cityKey], continuing: true };
  }
  const reachable = [...nationDistances(view, nationId, capital).keys()];
  if (reachable.length <= 1) return null;
  const distances = new Map(reachable.map((key) => [key, nationDistances(view, nationId, key)]));
  const sums = new Map(
    reachable.map((key) => [key, [...distances.get(key)!.values()].reduce((sum, value) => sum + value, 0)]),
  );
  const farthest = Math.max(...sums.values());
  const ranked = reachable
    .map((key) => view.cities[key]!)
    .filter((city) => city.kind !== 'PASS' && city.kind !== 'FIELD')
    .map((city) => ({
      cityKey: city.cityKey,
      score: city.population * (farthest / sums.get(city.cityKey)!) * Math.sqrt(developmentRatioOf(city)),
    }))
    .sort((a, b) => b.score - a.score || a.cityKey - b.cityKey);
  const top = Math.min(Math.ceil(ranked.length * 0.25), ranked.length - 1);
  if (!ranked.length || ranked.slice(0, top + 1).some((row) => row.cityKey === capital)) return null;
  const goal = ranked[0]!.cityKey;
  const fromGoal = distances.get(goal)!;
  const steps = view.cities[capital]!.connections.filter((key) => {
    const kind = view.cities[key]?.kind;
    return kind !== 'PASS' && kind !== 'FIELD' && fromGoal.get(key) === fromGoal.get(capital)! - 1;
  });
  return { cityKeys: steps.length ? steps.sort((a, b) => a - b) : [goal], continuing: false };
}

const DEVELOPMENT = ['agriculture', 'commerce', 'security', 'defence', 'wall'] as const;
/** 다섯 내정 수치를 합쳐 최대치와 견준 비율. */
export function developmentRatioOf(city: WorldView['cities'][number]): number {
  const max = DEVELOPMENT.reduce((sum, field) => sum + city[`${field}Max`], 0);
  return max > 0 ? DEVELOPMENT.reduce((sum, field) => sum + city[field], 0) / max : 0;
}
