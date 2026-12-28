import { TICKS_PER_MONTH } from '../clock/constants';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import { battleBusy } from '../tactical/world';
import type { InitialGeneral } from '../world/bootstrap';
import { isTroopLeader } from '../worldEvents/state';
import { npcNationPolicy, npcWarLimits } from './policy';
import { awaitingTroops, hasWarCrew, populationRatio, rearCities, suppliedFront, warFront } from './war';

export interface NpcAssignment {
  generalId: number;
  cityKey: number;
  score: number;
  reason: string;
  weight: number;
}

/** 원작의 내정 발령 기준. 다 가꾼 도시의 장수를 덜 가꾼 도시로 보낸다. */
const DOMESTIC_ASSIGN = { ENOUGH: 0.99, SETTLED: 0.95, CEILING: 0.999 } as const;
const DEVELOPED = ['agriculture', 'commerce', 'security', 'defence', 'wall'] as const;
const development = (city: DeepReadonly<WorldState['cities'][number]>) =>
  DEVELOPED.reduce((sum, field) => sum + city[field], 0) /
  Math.max(
    1,
    DEVELOPED.reduce((sum, field) => sum + city[`${field}Max`], 0),
  );

// 원작 NPC 군주의 구출, 후방, 전방, 내정 발령이다. 원작은 장수를 먼저 고르고 도시를 고르므로 장수마다 비중의 합을 1로 맞춘다.
export function npcAssignments(
  view: WorldView,
  ruler: DeepReadonly<InitialGeneral>,
  tick: number,
): readonly NpcAssignment[] {
  const nationId = ruler.nationId!;
  if (view.nations[nationId]?.capitalCityKey == null) return [];
  const units = view.campaign?.units ?? [],
    links = view.campaign?.links ?? [];
  const own = Object.values(view.cities).filter((city) => city.nationId === nationId);
  const supplied = own.filter((city) => city.supplied).sort((a, b) => a.cityKey - b.cityKey);
  const limits = npcWarLimits(npcNationPolicy(view.nations[nationId]));
  const front = warFront(view, nationId, tick);
  const year = view.startYear + Math.floor(tick / (12 * TICKS_PER_MONTH));
  // 남의 부곡에 묶인 장수와 전투 중인 장수는 옮기지 않는다. 원작도 부대에 든 장수를 뺀다.
  const members = Object.values(view.generals)
    .filter(
      (general) =>
        general.nationId === nationId &&
        general.id !== ruler.id &&
        general.userId === null &&
        !isTroopLeader(view, general.id) &&
        general.removedAt === undefined &&
        general.activeFromYear <= year &&
        !links.some((link) => link.personId === general.id) &&
        !units.some((unit) => unit.commanderId === general.id && unit.ownerId !== general.id) &&
        !battleBusy(view, { generalIds: [general.id] }),
    )
    .sort((a, b) => a.id - b.id);
  const army = (generalId: number, cityKey: number) =>
    units.filter(
      (unit) => unit.ownerId === generalId && unit.troops > 0 && view.generals[unit.commanderId]!.cityKey === cityKey,
    );
  const spread = (
    generalId: number,
    cities: readonly { cityKey: number; weight: number }[],
    score: number,
    reason: string,
  ): NpcAssignment[] => {
    const open = cities.filter((city) => !battleBusy(view, { cityKeys: [city.cityKey] }));
    const total = open.reduce((sum, city) => sum + city.weight, 0);
    return open.map((city) => ({ generalId, cityKey: city.cityKey, score, reason, weight: city.weight / total }));
  };
  const developed = new Map(supplied.map((city) => [city.cityKey, development(city)]));
  const lacking =
    supplied.length > 1 &&
    [...developed.values()].reduce((sum, value) => sum + value, 0) / supplied.length < DOMESTIC_ASSIGN.ENOUGH;
  const residents = (cityKey: number) =>
    Object.values(view.generals).filter(
      (general) =>
        general.nationId === nationId &&
        general.cityKey === cityKey &&
        general.removedAt === undefined &&
        general.activeFromYear <= year,
    ).length;
  // 덜 가꾼 도시일수록, 장수가 적은 도시일수록 자주 고른다. 지금 있는 도시보다 나은 곳으로는 보내지 않는다.
  const needy = lacking
    ? supplied.map((city) => ({
        cityKey: city.cityKey,
        developed: developed.get(city.cityKey)!,
        weight:
          (1 - Math.min(developed.get(city.cityKey)!, DOMESTIC_ASSIGN.CEILING)) ** 2 /
          Math.sqrt(residents(city.cityKey) + 1),
      }))
    : [];
  const even = (keys: readonly number[]) => keys.map((cityKey) => ({ cityKey, weight: 1 }));

  const result: NpcAssignment[] = [];
  for (const general of members) {
    const city = view.cities[general.cityKey];
    if (!city || city.nationId !== nationId || !city.supplied) {
      result.push(
        ...spread(
          general.id,
          even(supplied.map((row) => row.cityKey)),
          95,
          '남의 땅이나 보급이 끊긴 도시에 있는 장수를 불러들인다.',
        ),
      );
      continue;
    }
    if (general.leadership < limits.minLeadership || !front.preparing) {
      const here = developed.get(city.cityKey)!;
      if (here >= DOMESTIC_ASSIGN.SETTLED)
        result.push(
          ...spread(
            general.id,
            needy.filter((row) => row.developed < here),
            40,
            '다 가꾼 도시의 장수를 내정이 모자란 도시로 보낸다.',
          ),
        );
      continue;
    }
    if (!front.cities.size) continue;
    const present = army(general.id, city.cityKey);
    if (!hasWarCrew(general.leadership, present, limits)) {
      // 후방 발령은 전쟁 중에만 한다. 선전포고 기간과 개전 보호 기간에는 하지 않는다.
      if (
        front.targets.size &&
        supplied.length > 1 &&
        populationRatio(city) < limits.safeRecruitRatio &&
        !awaitingTroops(view, city.cityKey, limits)
      )
        result.push(
          ...spread(
            general.id,
            rearCities(view, nationId, front, general.leadership, ruler.cityKey, limits),
            90,
            '주민이 모자란 도시의 장수를 병사를 모을 후방으로 보낸다.',
          ),
        );
    } else if (
      !front.cities.has(city.cityKey) &&
      present.every((unit) => unit.train >= limits.train || unit.atmos >= limits.morale)
    )
      result.push(
        ...spread(general.id, even(suppliedFront(view, front)), 45, '병력을 갖춘 장수를 싸울 전선 도시로 보낸다.'),
      );
  }
  return result;
}
