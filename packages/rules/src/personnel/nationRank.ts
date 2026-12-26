import type { WorldState } from '../model/world';
import { courtOfficeTitle, courtTitles, nationTitles } from './officeNames';

/** 등급 이름과 자리 이름. 세력 이름을 주면 그 세력이 쓰던 관직 이름을 섞는다. */
export function nationRank(level: number, nationName?: string) {
  const offices = courtTitles[level];
  if (!offices) return null;
  return {
    level,
    title: nationTitles[level]!,
    offices: offices.map((_, index) => ({
      officerLevel: 12 - index,
      title: courtOfficeTitle(level, 12 - index, nationName)!,
    })),
  };
}

export const COURT_RANK_FEATURE = 'court-rank-v1';

// core2026 c81d304, app/game-engine/src/turn/worldCommandHandler.ts (MIT).
export function courtAbilityRequirement(level: number) {
  if (level < 5 || level > 10) return null;
  return { stat: level % 2 === 0 ? ('strength' as const) : ('intel' as const), minimum: 70 };
}

// core2026 c81d304, app/game-engine/src/turn/monthlyNationLevelAction.ts (MIT).
const citiesRequired = [0, 1, 2, 5, 8, 11, 16, 21];

export function promoteNationCourts(state: WorldState) {
  const cities = new Map<number, number>();
  for (const city of Object.values(state.cities)) {
    if (city.nationId !== null && city.kind !== 'PASS' && city.kind !== 'FIELD' && city.level >= 4)
      cities.set(city.nationId, (cities.get(city.nationId) ?? 0) + 1);
  }
  for (const nation of Object.values(state.nations)) {
    const count = cities.get(nation.id) ?? 0;
    const rank = citiesRequired.findLastIndex((required) => count >= required);
    if (rank <= nation.level) continue;
    nation.level = rank;
    nation.gold += rank * 1000;
    nation.rice += rank * 1000;
  }
}
