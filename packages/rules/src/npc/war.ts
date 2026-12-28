import { BALANCE } from '../balance';
import { TICKS_PER_MONTH } from '../clock/constants';
import { protectionEndTick } from '../clock/protection';
import type { DeepReadonly, WorldView } from '../model/world';
import type { CampaignUnitState } from '../campaign/state';

// 원작(core2026 AutorunNationPolicy)의 기본값이다. 병력, 훈련과 사기, 통솔이 모자라면 나서지 않는다.
export const NPC_WAR = {
  MIN_CREW: 1500,
  READY_DRILL: 90,
  MIN_LEADERSHIP: 40,
  // 선전포고가 이만큼 남으면 병사를 모으고(징병 상태), 더 가까워지면 전선에 모인다(직전 상태).
  RECRUIT_MONTHS: 8,
  GATHER_MONTHS: 5,
  // 원작 개전 제한은 36개월이고 NPC는 시작 뒤 2년 5월이 지나야 준비한다. 제한이 끝나기 7개월 전이다.
  OPENING_PREPARE_MONTHS: 7,
  MIN_RECRUIT_POPULATION: 50000,
  SAFE_RECRUIT_RATIO: 0.5,
  BASE_RICE: 2000,
  LOW_RICE_REST: 0.7,
} as const;

// 국가마다 바꿀 수 있는 전쟁 기준. 운영 기준을 정하지 않은 국가는 위 기본값을 쓴다.
export interface WarLimits {
  minCrew: number;
  train: number;
  morale: number;
  minLeadership: number;
  minRecruitPopulation: number;
  safeRecruitRatio: number;
}
const DEFAULT_LIMITS: WarLimits = {
  minCrew: NPC_WAR.MIN_CREW,
  train: NPC_WAR.READY_DRILL,
  morale: NPC_WAR.READY_DRILL,
  minLeadership: NPC_WAR.MIN_LEADERSHIP,
  minRecruitPopulation: NPC_WAR.MIN_RECRUIT_POPULATION,
  safeRecruitRatio: NPC_WAR.SAFE_RECRUIT_RATIO,
};

export interface WarFront {
  // 지금 칠 수 있는 상대다. 빈 땅은 null로 적는다.
  targets: ReadonlySet<number | null>;
  // 병력을 모을 자기 도시다. 싸우거나 곧 싸울 상대와 맞닿은 곳만 센다.
  cities: ReadonlySet<number>;
  // 적과 맞닿아 곧 공격받을 수 있는 전선 도시다. 빈 땅만 맞댄 전선은 넣지 않는다.
  threatened: ReadonlySet<number>;
  // 병사를 모으고 훈련할 때인가. 아니면 내정만 한다.
  preparing: boolean;
}

// 원작 전방 판정(frontState): 교전국과 맞닿은 도시가 먼저고, 선전포고 중이면 병력만 모으며, 둘 다 없을 때만 빈 땅을 본다.
// 원작은 교전국이 하나라도 있으면 빈 땅을 보지 않는다. 우리는 맞닿지 않은 교전국에 갈 길이 빈 땅뿐일 수 있어 그때는 빈 땅을 연다.
export function warFront(
  view: Pick<WorldView, 'cities' | 'diplomacies' | 'presetRules'>,
  nationId: number,
  tick = 0,
): WarFront {
  const nobody: ReadonlySet<number | null> = new Set(),
    nowhere: ReadonlySet<number> = new Set();
  const peace = protectionEndTick(view);
  const opening = tick < peace;
  // 보호 기간에는 출병이 거절된다. 끝나기 전에는 상대를 고르지 않아 턴을 버리지 않는다.
  if (opening && tick < peace - NPC_WAR.OPENING_PREPARE_MONTHS * TICKS_PER_MONTH)
    return { targets: nobody, cities: nowhere, threatened: nowhere, preparing: false };
  const rivals = (state: 'WAR' | 'DECLARED', months = Infinity) =>
    new Set<number | null>(
      view.diplomacies
        .filter(
          (row) =>
            row.state === state &&
            (row.nationA === nationId || row.nationB === nationId) &&
            (state === 'WAR' || row.untilTick - tick <= months * TICKS_PER_MONTH),
        )
        .map((row) => (row.nationA === nationId ? row.nationB : row.nationA)),
    );
  const own = Object.values(view.cities).filter((city) => city.nationId === nationId);
  const facing = (targets: ReadonlySet<number | null>) =>
    new Set(
      own
        .filter((city) =>
          city.connections.some((key) => {
            const other = view.cities[key];
            return other !== undefined && targets.has(other.nationId);
          }),
        )
        .map((city) => city.cityKey),
    );
  const war = rivals('WAR'),
    warCities = facing(war);
  if (warCities.size)
    return { targets: opening ? nobody : war, cities: warCities, threatened: warCities, preparing: true };
  const declaredCities = facing(rivals('DECLARED', NPC_WAR.GATHER_MONTHS));
  if (declaredCities.size)
    return { targets: nobody, cities: declaredCities, threatened: declaredCities, preparing: true };
  const empty = new Set<number | null>([null]),
    emptyCities = facing(empty);
  return {
    targets: opening ? nobody : empty,
    cities: emptyCities,
    threatened: nowhere,
    // 원작은 칠 빈 땅이 있어도 전쟁 중으로 보아 후방에서도 병사를 모은다.
    preparing: emptyCities.size > 0 || war.size > 0 || rivals('DECLARED', NPC_WAR.RECRUIT_MONTHS).size > 0,
  };
}

type Army = Pick<DeepReadonly<CampaignUnitState>, 'troops' | 'train' | 'atmos'>;
const crewFloor = (leadership: number, minCrew: number) =>
  Math.max(1, Math.min(Math.max(1, leadership - 2) * BALANCE.CREW_PER_LEADERSHIP, minCrew));

export function hasWarCrew(leadership: number, army: readonly Army[], { minCrew } = DEFAULT_LIMITS) {
  return army.reduce((sum, unit) => sum + unit.troops, 0) >= crewFloor(leadership, minCrew);
}

// 원작에서는 통솔이 모자란 장수가 병사를 모으지 않아 출병도 하지 않는다. 우리는 배속받은 병력이 있을 수 있어 함께 본다.
// 하한은 원작에서도 바꿀 수 있는 정책값이다. 공격 성향이 1보다 큰 규칙표는 그만큼 덜 준비된 병력으로도 나선다.
export function readyToAttack(leadership: number, army: readonly Army[], aggression = 1, limits = DEFAULT_LIMITS) {
  const eased = Math.max(1, aggression);
  return (
    leadership >= limits.minLeadership &&
    hasWarCrew(leadership, army, limits) &&
    army.every((unit) => unit.train >= limits.train / eased && unit.atmos >= limits.morale / eased)
  );
}

type Town = Pick<DeepReadonly<WorldView['cities'][number]>, 'population' | 'populationMax'>;
export const populationRatio = (city: Town) => (city.populationMax > 0 ? city.population / city.populationMax : 0);

// 원작 NPC는 징병 뒤에도 주민이 5만 넘게 남는 도시에서만 병사를 모은다.
export const canLevy = (city: Town, leadership: number, { minRecruitPopulation } = DEFAULT_LIMITS) =>
  city.population > minRecruitPopulation + leadership * BALANCE.CREW_PER_LEADERSHIP;

export interface WeightedCity {
  cityKey: number;
  weight: number;
}

// 병사를 모을 후방을 고른다. 전선이 아닌 도시가 먼저고, 없으면 보급되는 전선 도시를 절반 비중으로 본다.
export function rearCities(
  view: Pick<WorldView, 'cities'>,
  nationId: number,
  front: WarFront,
  leadership: number,
  except: number,
  limits = DEFAULT_LIMITS,
): WeightedCity[] {
  const fit = Object.values(view.cities)
    .filter(
      (city) =>
        city.nationId === nationId &&
        city.supplied &&
        city.cityKey !== except &&
        populationRatio(city) >= limits.safeRecruitRatio &&
        canLevy(city, leadership, limits),
    )
    .sort((a, b) => a.cityKey - b.cityKey);
  const rear = fit.filter((city) => !front.cities.has(city.cityKey));
  return rear.length
    ? rear.map((city) => ({ cityKey: city.cityKey, weight: populationRatio(city) }))
    : fit.map((city) => ({ cityKey: city.cityKey, weight: populationRatio(city) / 2 }));
}

export const suppliedFront = (view: Pick<WorldView, 'cities'>, front: WarFront): number[] =>
  [...front.cities].filter((key) => view.cities[key]!.supplied).sort((a, b) => a - b);

// 나라의 군량이다. 우리는 거둔 쌀과 원정 군량이 도시 창고를 드나들어 나라 창고의 쌀은 군량을 나타내지 않는다.
export function warRice(view: Pick<WorldView, 'cities' | 'nations' | 'cityResources'>, nationId: number): number {
  const stores = view.cityResources?.cities;
  if (!stores) return view.nations[nationId]!.rice;
  return Object.values(view.cities)
    .filter((city) => city.nationId === nationId)
    .reduce((sum, city) => sum + (stores[String(city.cityKey)]?.rice ?? 0), 0);
}

// 도시에 곧 배속받을 병사가 있으면 그 장수를 다른 곳으로 보내지 않는다. 우리는 징병한 병사가 도시를 거쳐 부곡이 된다.
export function awaitingTroops(
  view: Pick<WorldView, 'cityResources'>,
  cityKey: number,
  { minCrew } = DEFAULT_LIMITS,
): boolean {
  const garrison = view.cityResources?.cities[String(cityKey)]?.garrison ?? [];
  return garrison.some((row) => row.troops >= Math.max(1, minCrew));
}
