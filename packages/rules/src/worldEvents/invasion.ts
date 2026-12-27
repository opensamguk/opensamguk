// 소환 자격과 난이도, 이민족의 수와 능력치, 끝나는 조건의 출처: core2026 81e101f app/game-engine/src/turn/
// {unificationHandler,actionableMessageResponse,monthlyInvaderAction}.ts. MIT (c) 2025 devsam. resources/NOTICE.md.
import { rngFor } from '@opensamguk/shared';
import { recruitRoom } from '../basicCommands/recruits';
import { BALANCE } from '../balance';
import { disbandCityGarrison } from '../cityResources/ownership';
import { CITY_RESOURCE_MAX } from '../cityResources/state';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { commandMeta } from '../commands/support';
import { relocateGeneral } from '../general/relocate';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { dissolveNation } from '../nationLifecycle/operations';
import { unifiedNation } from '../season';
import { refreshSupply } from '../supply';
import { addNewcomer } from './people';
import type { WorldEventNews } from './scenario';
import type { InvasionLevel } from './state';

/** 음수는 살아 있는 장수나 나라 평균의 배수이고, 양수는 그 값 그대로다. */
export const INVASION_LEVEL = {
  hard: { name: '어려움', each: -2, stats: -1.2, tech: 15_000, proficiency: -1 },
  normal: { name: '보통', each: -2, stats: -1.2, tech: -1, proficiency: -0.5 },
  easy: { name: '쉬움', each: -1, stats: -1, tech: -0.8, proficiency: 0 },
} as const satisfies Record<InvasionLevel, object>;
export const INVASION = {
  cityLevel: 4,
  minimum: 10,
  declareMonths: 24,
  pactMonths: 480,
  soldierCoins: 99_999,
  everyoneCoins: 999_999,
  treasury: 9_999_999,
  defence: 100_000,
  wall: 10_000,
  /** 소환할 수 있는 관직의 아래 끝과 사람 수다. */
  officerLevel: 5,
  callers: 2,
} as const;

export const invaderCities = (world: WorldView) =>
  Object.values(world.cities)
    .filter((city) => city.level === INVASION.cityLevel && city.kind !== 'PASS' && city.kind !== 'FIELD')
    .sort((a, b) => a.cityKey - b.cityKey);

/** 이민족이 일어날 도시다. 옮겨 갈 도시가 없는 나라의 수도는 빼앗지 않는다. */
export function invaderSeats(world: WorldView) {
  const cities = invaderCities(world),
    keys = new Set(cities.map((city) => city.cityKey));
  const kept = new Set(
    Object.values(world.nations)
      .filter((nation) => !relocations(world, nation.id, keys).length)
      .map((nation) => nation.capitalCityKey),
  );
  return cities.filter((city) => !kept.has(city.cityKey));
}
/** 이민족 도시를 뺀 그 나라의 도시, 곧 수도를 옮길 수 있는 곳이다. */
const relocations = (world: WorldView, nationId: number, taken: ReadonlySet<number>) =>
  Object.values(world.cities).filter(
    (city) => city.nationId === nationId && !taken.has(city.cityKey) && city.kind !== 'PASS' && city.kind !== 'FIELD',
  );

/** 통일한 나라에서 관직이 가장 높은 사람 둘이 부를 수 있다. */
export function invasionCallers(world: WorldView, winnerNationId: number): number[] {
  return Object.values(world.generals)
    .filter(
      (row) =>
        row.nationId === winnerNationId &&
        row.userId !== null &&
        row.removedAt === undefined &&
        row.officerLevel >= INVASION.officerLevel,
    )
    .sort((a, b) => b.officerLevel - a.officerLevel || a.id - b.id)
    .slice(0, INVASION.callers)
    .map((row) => row.id);
}
export function invasionDenied(world: WorldView, winnerNationId: number | null, generalId: number): string | null {
  if (!world.events) return '이 월드에서는 이민족을 부를 수 없습니다.';
  if (world.events.invasion) return '이미 이민족을 불렀습니다.';
  if (winnerNationId === null || !world.nations[winnerNationId]) return '천하를 통일한 뒤에 부를 수 있습니다.';
  if (!invaderCities(world).length) return '이민족의 도시가 없는 지도입니다.';
  if (!invasionCallers(world, winnerNationId).includes(generalId))
    return '통일한 나라에서 관직이 가장 높은 두 사람만 부를 수 있습니다.';
  const seats = invaderSeats(world).length;
  if (!seats) return '이민족이 일어날 도시가 없습니다.';
  return recruitRoom(world) < seats ? '이민족 장수를 만들 자리가 없습니다.' : null;
}

const mean = (values: readonly number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const scaled = (setting: number, average: () => number) => Math.trunc(setting < 0 ? average() * -setting : setting);

/** 이민족 도시마다 나라를 세우고 모든 나라에 선전포고한다. 이미 확정된 시즌 결과는 건드리지 않는다. */
export function raiseInvasion(world: WorldView, level: InvasionLevel, tick: number, out: WorldEventNews): WorldState {
  const state = cloneWorld(world);
  const events = state.events!;
  const setting = INVASION_LEVEL[level];
  const rng = rngFor(events.seed, 'events-invasion', tick);
  const { year } = toGameDate(state.startYear, tick);
  const cities = invaderCities(state).map((city) => state.cities[city.cityKey]!);
  const keys = new Set(cities.map((city) => city.cityKey));
  const seats = invaderSeats(state).map((city) => state.cities[city.cityKey]!);
  const people = Object.values(state.generals).filter(
    (row) => row.removedAt === undefined && row.activeFromYear <= year && !events.leaders.ids.includes(row.id),
  );
  const each = Math.min(
    Math.max(
      INVASION.minimum,
      scaled(setting.each, () => people.length / cities.length),
    ),
    Math.floor(recruitRoom(state) / seats.length),
  );
  if (!seats.length || each < 1) throw new Error('이민족 장수를 만들 자리가 없습니다.');
  const stat = Math.trunc(
    scaled(setting.stats, () => mean(people.map((row) => row.leadership + row.strength + row.intel))) / 3,
  );
  const tech = scaled(setting.tech, () => mean(Object.values(state.nations).map((nation) => nation.tech)));
  const proficiency = scaled(setting.proficiency, () =>
    mean(people.map((row) => [1, 2, 3, 4, 5].reduce((sum, arm) => sum + (row.proficiency?.[arm] ?? 0), 0) / 5)),
  );
  const experience = mean(people.map((row) => row.experience));

  for (const nation of Object.values(state.nations).sort((a, b) => a.id - b.id)) {
    const capital = nation.capitalCityKey;
    if (capital === null || !keys.has(capital)) continue;
    const next = relocations(state, nation.id, keys);
    if (next.length) nation.capitalCityKey = rng.pick(next).cityKey;
  }
  const seatKeys = new Set(seats.map((city) => city.cityKey));
  for (const general of Object.values(state.generals)) {
    if (general.removedAt !== undefined) continue;
    if (general.officerCityKey != null && seatKeys.has(general.officerCityKey)) {
      general.officerLevel = 1;
      delete general.officerCityKey;
    }
    // 원작은 옛 수도의 장수만 옮긴다. 우리는 적의 도시에 갇히지 않게 이민족 도시의 장수를 모두 수도로 옮긴다.
    // 수도가 없는 방랑군은 있던 곳에 머문다.
    const capital = general.nationId === null ? null : state.nations[general.nationId]!.capitalCityKey;
    if (capital !== null && seatKeys.has(general.cityKey)) relocateGeneral(general, capital);
    general.gold = general.rice = INVASION.everyoneCoins;
  }
  const before = Object.keys(state.nations)
    .map(Number)
    .sort((a, b) => a - b);
  const invaders: number[] = [];
  const people400 = stat * each * 400;
  for (const city of seats) {
    const id = commandMeta(state).nextNationId++;
    state.nations[id] = {
      id,
      name: `${city.name}족`,
      color: '#6b2d73',
      gold: INVASION.treasury,
      rice: INVASION.treasury,
      description: '',
      tech,
      philosophy: '병가',
      level: 2,
      capitalCityKey: city.cityKey,
      isNpc: true,
    };
    invaders.push(id);
    if (city.nationId !== null && state.cityResources) {
      const ended = disbandCityGarrison(state, city.cityKey);
      state.cityResources = ended.state.cityResources!;
    }
    city.nationId = id;
    const soldier = (name: string, stats: [number, number, number], arms: number[], worth: number, officer: number) =>
      addNewcomer(
        state,
        tick,
        {
          name,
          sex: 'UNKNOWN',
          nationId: id,
          cityKey: city.cityKey,
          stats: { leadership: stats[0], strength: stats[1], intel: stats[2] },
          age: 20,
          lifespan: 20,
          experience: Math.trunc(worth) || 2000,
          dedication: 2000,
          gold: INVASION.soldierCoins,
          rice: INVASION.soldierCoins,
          officerLevel: officer,
          personality: '패권',
          special: '인덕',
          combatSpecial: '척사',
          proficiency: arms,
        },
        rng,
      );
    const strong = Math.trunc(stat * 1.8);
    soldier(
      `${city.name} 대추장`,
      [strong, strong, Math.trunc(stat * 1.2)],
      [0, 0, 0, 0, 0],
      experience * 1.2,
      BALANCE.RULER_LEVEL,
    );
    for (let index = 1; index < each; index++) {
      const low = Math.trunc(stat * 1.2);
      const high = Math.max(low, Math.trunc(stat * 1.4));
      const leadership = rng.int(low, high);
      const main = rng.int(low, high);
      const rest = Math.max(0, stat * 3 - leadership - main);
      const warrior = rng.int(0, 1) === 1;
      const favourite = warrior ? rng.int(0, 2) : 3;
      soldier(
        `${city.name} 부장 ${index}`,
        warrior ? [leadership, main, rest] : [leadership, rest, main],
        [0, 1, 2, 3].map((arm) => (arm === favourite ? proficiency * 2 : proficiency)).concat(0),
        experience,
        1,
      );
    }
  }
  const pact = (a: number, b: number, kind: 'DECLARED' | 'NON_AGGRESSION', months: number) => {
    const [nationA, nationB] = [Math.min(a, b), Math.max(a, b)];
    state.diplomacies = state.diplomacies.filter((row) => row.nationA !== nationA || row.nationB !== nationB);
    state.diplomacies.push({ nationA, nationB, state: kind, untilTick: tick + months * TICKS_PER_MONTH });
  };
  for (const nation of before)
    for (const invader of invaders) pact(nation, invader, 'DECLARED', INVASION.declareMonths);
  for (const [index, invader] of invaders.entries())
    for (const other of invaders.slice(index + 1)) pact(invader, other, 'NON_AGGRESSION', INVASION.pactMonths);
  state.diplomacies.sort((a, b) => a.nationA - b.nationA || a.nationB - b.nationB);

  for (const city of Object.values(state.cities)) {
    if (city.nationId !== null && invaders.includes(city.nationId)) {
      city.populationMax = Math.max(city.populationMax, people400);
      city.defenceMax = INVASION.defence;
      city.wallMax = INVASION.wall;
      // 우리 군량은 도시 창고에서 나간다. 국고와 같은 양을 창고에 둔다.
      const store = state.cityResources?.cities[String(city.cityKey)];
      if (store) store.rice = Math.min(CITY_RESOURCE_MAX, INVASION.treasury);
    }
    city.population = city.populationMax;
    city.agriculture = city.agricultureMax;
    city.commerce = city.commerceMax;
    city.security = city.securityMax;
  }
  refreshSupply(state);
  events.invasion = { level, startedTick: tick, nationIds: invaders, won: null };
  out.news.push(
    `변방의 이민족이 한꺼번에 군사를 일으켰습니다. 난이도는 ${setting.name}입니다.`,
    '이민족이 중원의 모든 나라에 선전포고했습니다.',
  );
  return state;
}

/** 싸움이 끝난 이민족을 흩고 승패를 가린다. 끝났으면 won이 정해진다. */
export function settleInvasion(state: WorldState, out: WorldEventNews): void {
  const invasion = state.events!.invasion!;
  for (const id of invasion.nationIds) {
    if (!state.nations[id]) continue;
    const fighting = state.diplomacies.some(
      (row) => (row.nationA === id || row.nationB === id) && (row.state === 'WAR' || row.state === 'DECLARED'),
    );
    if (!fighting) dissolveNation(state, id);
  }
  const left = Object.keys(state.nations).map(Number);
  const invaders = left.filter((id) => invasion.nationIds.includes(id));
  if (left.length === invaders.length) {
    invasion.won = false;
    out.news.push('이민족이 중원을 휩쓸었습니다. 백성은 새로운 영웅을 기다립니다.');
  } else if (!invaders.length && unifiedNation(state) !== null) {
    invasion.won = true;
    out.news.push('이민족을 모두 물리쳤습니다. 천하에 다시 평화가 찾아왔습니다.');
  }
}
