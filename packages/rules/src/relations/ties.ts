import type { WorldView } from '../model/world';
import type { RelationsData } from './data';

type Pair = RelationsData['pairs'][number];
// 관계 자료는 월드가 사는 동안 바뀌지 않는다. 같은 자료를 여러 번 훑지 않게 장수별로 모아 둔다.
const indexes = new WeakMap<object, Map<number, Map<number, Pair>>>();
function index(data: RelationsData): Map<number, Map<number, Pair>> {
  const held = indexes.get(data.pairs);
  if (held) return held;
  const rows = new Map<number, Map<number, Pair>>();
  const add = (from: number, to: number, pair: Pair) =>
    (rows.get(from) ?? rows.set(from, new Map()).get(from)!).set(to, pair);
  for (const pair of data.pairs) {
    add(pair.a.id, pair.b.id, pair);
    add(pair.b.id, pair.a.id, pair);
  }
  indexes.set(data.pairs, rows);
  return rows;
}
const live = (world: Pick<WorldView, 'relations'>) =>
  (world.relations as RelationsData | undefined)?.effects ? index(world.relations as RelationsData) : undefined;

/** 두 장수의 관계다. 관계가 규칙에 쓰이지 않는 옛 월드에서는 언제나 없다. */
export const relationBetween = (world: Pick<WorldView, 'relations'>, a: number, b: number): Pair | undefined =>
  live(world)?.get(a)?.get(b);

/** 관계표에서 이 장수의 부모로 적힌 사람들이다. */
export const relationParents = (world: Pick<WorldView, 'relations'>, id: number): number[] =>
  [...(live(world)?.get(id) ?? [])].flatMap(([other, { kind, parent, a, b }]) =>
    kind === 'kin' && parent !== undefined && (parent === 'a' ? a : b).id === other ? [other] : [],
  );

/** 임관할 나라를 고를 때 군주나 그 나라 사람과의 사이가 곱해지는 값이다. */
export const TIE_WEIGHT = {
  ruler: { sworn: 12, spouse: 12, kin: 8, lord: 8, friend: 5, rival: 0.05 },
  member: 2,
  memberRival: 0.5,
} as const;

export function joinTieWeight(world: WorldView, generalId: number, nationId: number): number {
  const ties = live(world)?.get(generalId);
  if (!ties) return 1;
  let weight = 1,
    member = false,
    rival = false;
  for (const [otherId, pair] of ties) {
    const other = world.generals[otherId];
    if (!other || other.nationId !== nationId || other.removedAt !== undefined) continue;
    const kind = pair.feud ? 'rival' : pair.kind;
    if (other.officerLevel === 12) weight *= TIE_WEIGHT.ruler[kind];
    else if (kind === 'rival') rival = true;
    else member = true;
  }
  return weight * (member ? TIE_WEIGHT.member : 1) * (rival ? TIE_WEIGHT.memberRival : 1);
}

/** 부부로 시작하는 두 사람이다. 한 사람은 한 번만 나온다. */
export function relationSpouses(world: Pick<WorldView, 'relations'>): [number, number][] {
  const data = world.relations as RelationsData | undefined;
  return data?.effects ? data.pairs.flatMap(({ a, b, kind }) => (kind === 'spouse' ? [[a.id, b.id]] : [])) : [];
}
