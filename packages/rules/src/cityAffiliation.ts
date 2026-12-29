import { BALANCE } from './balance';
import type { WorldState, WorldView } from './model/world';
import type { InitialCity } from './world/bootstrap';

// 길 길이를 가중치로 쓰고 같은 거리에서는 키 순으로 고른다.
export function cityDistances(cities: WorldView['cities'], from: number) {
  const distances = new Map<number, number>([[from, 0]]);
  const pending = new Set(Object.keys(cities).map(Number));
  while (pending.size) {
    let key: number | undefined,
      distance = Infinity;
    for (const candidate of pending) {
      const value = distances.get(candidate) ?? Infinity;
      if (value < distance || (value === distance && key !== undefined && candidate < key)) {
        key = candidate;
        distance = value;
      }
    }
    if (key === undefined) break;
    pending.delete(key);
    const city = cities[key]!;
    for (const other of city.connections) {
      const target = cities[other];
      if (!target || !pending.has(other)) continue;
      const next = distance + Math.hypot(city.x - target.x, city.y - target.y);
      if (next < (distances.get(other) ?? Infinity)) distances.set(other, next);
    }
  }
  return distances;
}

export function assignCountyParents(cities: InitialCity[]) {
  const world = Object.fromEntries(cities.map((city) => [city.cityKey, city]));
  const major = cities.filter((city) => city.kind === 'CITY' && city.level >= 5);
  for (const city of cities) {
    if (city.kind !== 'CITY' || city.level !== 2) continue;
    const local = major.filter((parent) => parent.region === city.region);
    const distances = cityDistances(world, city.cityKey);
    const parent = (local.length ? local : major)
      .slice()
      .sort(
        (a, b) =>
          (distances.get(a.cityKey) ?? Infinity) - (distances.get(b.cityKey) ?? Infinity) || a.cityKey - b.cityKey,
      )[0];
    if (!parent || !distances.has(parent.cityKey)) throw new Error(`${city.name}: 부모 도시로 가는 길이 없습니다.`);
    city.parentCityKey = parent.cityKey;
  }
}

export function countyDetached(
  city: Pick<InitialCity, 'parentCityKey' | 'nationId'>,
  cities: Readonly<Record<number, { nationId: number | null }>>,
) {
  return city.parentCityKey != null && cities[city.parentCityKey]?.nationId !== city.nationId;
}

export function countyUndefended(world: WorldView, cityKey: number) {
  return (
    !Object.values(world.generals).some((general) => general.cityKey === cityKey && general.removedAt === undefined) &&
    !world.cityResources?.cities[String(cityKey)]?.garrison.some((row) => row.troops > 0)
  );
}

// 점령한 쪽이 성벽을 바로 고쳐 쓴다. 원작처럼 큰 도시는 정한 값까지, 작은 거점은 최대치의 절반까지 되돌린다.
export function restoreFortification(city: WorldState['cities'][number]) {
  for (const [field, max] of [
    ['defence', city.defenceMax],
    ['wall', city.wallMax],
  ] as const)
    city[field] = city.level > 3 ? Math.min(BALANCE.CAPTURE_FORTIFICATION, max) : Math.round(max / 2);
}

// 원작처럼 점령당한 도시는 농업, 상업, 치안을 30%씩 잃는다.
export function damageDomestic(city: WorldState['cities'][number]) {
  for (const field of ['agriculture', 'commerce', 'security'] as const)
    city[field] = Math.round(city[field] * BALANCE.CAPTURE_DOMESTIC_FACTOR);
}

/** 딸린 빈 현도 함께 넘긴다. 수도인 현은 넘기지 않는다. from을 주면 그 나라 것과 임자 없는 현만 넘긴다. */
export function captureCounties(world: WorldState, parentCityKey: number, from?: number | null) {
  const parent = world.cities[parentCityKey]!;
  for (const city of Object.values(world.cities)) {
    if (city.parentCityKey !== parentCityKey || !countyUndefended(world, city.cityKey)) continue;
    if (city.nationId !== null && world.nations[city.nationId]?.capitalCityKey === city.cityKey) continue;
    if (from !== undefined && city.nationId !== null && city.nationId !== from) continue;
    city.nationId = parent.nationId;
  }
}

export function countyTaxDestination(world: WorldView, cityKey: number) {
  const city = world.cities[cityKey]!;
  if (city.parentCityKey == null) return cityKey;
  if (!countyDetached(city, world.cities)) return city.parentCityKey;
  const distances = cityDistances(world.cities, cityKey);
  return (
    Object.values(world.cities)
      .filter(
        (candidate) =>
          candidate.nationId === city.nationId &&
          candidate.kind !== 'PASS' &&
          candidate.kind !== 'FIELD' &&
          candidate.parentCityKey == null &&
          distances.has(candidate.cityKey),
      )
      .sort((a, b) => distances.get(a.cityKey)! - distances.get(b.cityKey)! || a.cityKey - b.cityKey)[0]?.cityKey ??
    cityKey
  );
}
