import { z } from 'zod';
import type { WorldView } from '../model/world';
import type { InitialCity } from '../world/bootstrap';

const conflict = z.record(z.string().regex(/^[1-9]\d*$/), z.number().positive().finite());

const conflictOrder = z.array(z.number().int().positive());

export function storedCityConflict(value: unknown, order?: unknown) {
  return {
    ...(value == null ? {} : { conflict: conflict.parse(value) }),
    ...(order == null ? {} : { conflictOrder: conflictOrder.parse(order) }),
  };
}

function rankedContributors(scores: Readonly<Record<string, number>>, order: readonly number[] = []) {
  const preferred = new Map(order.map((id, index) => [id, index]));
  return Object.keys(scores)
    .map(Number)
    .sort(
      (a, b) => scores[b]! - scores[a]! || (preferred.get(a) ?? Infinity) - (preferred.get(b) ?? Infinity) || a - b,
    );
}

// core2026 c81d304, war/units/city.ts. MIT (c) 2025 devsam.
export function recordSiegeContribution(city: InitialCity, nationId: number, damage: number) {
  const current = { ...city.conflict };
  const bonus = Object.keys(current).length === 0 || city.wall === 0 ? 1.05 : 1;
  current[nationId] = (current[nationId] ?? 0) + Math.max(1, damage) * bonus;
  city.conflict = current;
  city.conflictOrder = rankedContributors(current, city.conflictOrder);
}

// core2026 c81d304, war/aftermath.ts and war/utils.ts. MIT (c) 2025 devsam.
export function settleCityConflict(
  view: Pick<WorldView, 'nations'>,
  city: InitialCity,
  attackerNationId: number,
  history: { nationId: number; text: string }[],
) {
  const recipient =
    rankedContributors(city.conflict ?? {}, city.conflictOrder).find(
      (id) => id !== city.nationId && view.nations[id],
    ) ?? attackerNationId;
  if (city.conflict) city.conflict = {};
  if (city.conflictOrder) city.conflictOrder = [];
  if (recipient !== attackerNationId) {
    const source = view.nations[attackerNationId]!.name;
    const target = view.nations[recipient]!.name;
    const text = `${city.name} 영토 분쟁에서 공성 기여가 앞선 ${target}에 도시가 넘어갔습니다 (${source} 공략)`;
    history.push({ nationId: attackerNationId, text }, { nationId: recipient, text });
  }
  return recipient;
}

export function publicCityConflict(
  value: unknown,
  nations: ReadonlyMap<number, { id: number; name: string; color: string }>,
  order?: unknown,
) {
  const stored = storedCityConflict(value, order);
  const scores = stored.conflict ?? {};
  const entries = rankedContributors(scores, stored.conflictOrder).flatMap((id) => {
    const nation = nations.get(id);
    return nation ? [{ nation, score: scores[id]! }] : [];
  });
  if (entries.length < 2) return [];
  const total = entries.reduce((sum, { score }) => sum + score, 0);
  return entries.map(({ nation, score }) => ({
    id: nation.id,
    name: nation.name,
    color: nation.color,
    percent: Math.round((score * 1000) / total) / 10,
  }));
}
