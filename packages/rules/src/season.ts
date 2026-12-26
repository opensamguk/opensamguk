import type { WorldState } from './model/world';
import { isWandering } from './nationLifecycle/state';

// 지역 구분 province-191의 동이(15)와 이민족(16) 땅. 이 구분이 아닌 지도는 지역 번호가 14를 넘지 않는다.
const OUTER_REGIONS: readonly number[] = [15, 16];

// D-096: 13주와 남중의 큰 도시(크기 단계 5~9)만 센다. 그 밖의 땅에 세력이 남아 있어도 통일이다.
export function unifiedNation(state: WorldState): number | null {
  const nations = Object.values(state.nations).filter((nation) => !isWandering(state, nation.id));
  const all = Object.values(state.cities);
  const cities = all.filter((city) => city.kind !== 'PASS' && city.kind !== 'FIELD');
  if (all.some((city) => city.state != null || OUTER_REGIONS.includes(city.region))) {
    const counted = cities.filter((city) => city.level >= 5 && !OUTER_REGIONS.includes(city.region));
    const owner = counted[0]?.nationId;
    return owner != null &&
      nations.some((nation) => nation.id === owner) &&
      counted.every((city) => city.nationId === owner)
      ? owner
      : null;
  }
  return nations.length === 1 && cities.length > 0 && cities.every((city) => city.nationId === nations[0]!.id)
    ? nations[0]!.id
    : null;
}

export type SeasonOutcome = { reason: 'UNIFIED' | 'END_YEAR'; winnerNationId: number | null };
export function seasonOutcome(
  state: WorldState,
  options: { endYear: number | null; settled?: { year: number; month: number } },
): SeasonOutcome | null {
  const winnerNationId = unifiedNation(state);
  if (winnerNationId !== null) return { reason: 'UNIFIED', winnerNationId };
  if (options.endYear !== null && options.settled?.year === options.endYear && options.settled.month === 12)
    return { reason: 'END_YEAR', winnerNationId: null };
  return null;
}
