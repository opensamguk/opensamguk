// 사건의 때, 수, 거리 규칙의 출처: core2026 81e101f app/game-engine/src/turn/monthly{CreateManyNpc,RaiseNpcNation,
// ProvideNpcTroopLeader}Action.ts와 resources/scenario/extensions/events/classic.json. MIT (c) 2025 devsam. resources/NOTICE.md.
import { rngFor, type Rng } from '@opensamguk/shared';
import { recruitName, recruitRoom } from '../basicCommands/recruits';
import { BALANCE } from '../balance';
import { toGameDate } from '../clock/clock';
import { commandMeta } from '../commands/support';
import { reconcileTroops, troopSlice, type TroopSlice } from '../commands/ext/troop/state';
import type { WorldState, WorldView } from '../model/world';
import { nationPhilosophyNames } from '../personnel/nationPhilosophy';
import { refreshSupply } from '../supply';
import type { InitialCity } from '../world/bootstrap';
import { addNewcomer, npcStats } from './people';

export const CROWD = { count: 10, perRuler: 10, months: [6, 12] } as const;
export const NPC_NATION = {
  yearsAfterStart: 1,
  month: 1,
  cityLevels: [5, 6],
  occupiedDistance: 3,
  createdDistance: 2,
  // 다른 나라가 없을 때 한 나라에 두는 장수 수다.
  generals: 10,
  rice: 2000,
  level: 2,
} as const;
/** 국가 작위별로 둘 수 있는 NPC 부대장 수다. */
export const LEADERS_BY_LEVEL = [0, 0, 1, 3, 4, 6, 7, 9] as const;
const COLORS = [
  ...['#b03a2e', '#c0672a', '#b7950b', '#6c7a1f', '#2e7d4f', '#1f7a72', '#2a6f97', '#34529c', '#5b3f9e', '#8e3b82'],
  ...['#7b3f3f', '#8a6d3b', '#4f6b52', '#3f5f6f', '#5d5470', '#96603a'],
] as const;
// 동이(15)와 이민족(16) 땅에는 임의 국가를 세우지 않는다. 통일 판정(season.ts)도 이 땅을 세지 않는다.
const OUTER_REGIONS: readonly number[] = [15, 16];

export interface WorldEventNews {
  news: string[];
}
const settled = (city: WorldView['cities'][number]) => city.kind !== 'PASS' && city.kind !== 'FIELD';
const alive = (state: WorldView, year: number) =>
  Object.values(state.generals).filter((row) => row.removedAt === undefined && row.activeFromYear <= year);

/** 아직 치르지 않은 한 번짜리 사건 가운데 이 달에 할 일이다. tick은 막 지난 월 정산 시각이다. */
export function dueScenarioEvents(world: Pick<WorldView, 'events' | 'startYear'>, tick: number) {
  const events = world.events;
  if (!events?.config.classic || events.invasion) return { crowd: false, nations: false };
  const { year, month } = toGameDate(world.startYear, tick);
  const target = world.startYear + NPC_NATION.yearsAfterStart;
  return {
    crowd: !events.crowd && (CROWD.months as readonly number[]).includes(month),
    nations: !events.nations && year === target && month === NPC_NATION.month,
  };
}

/** 재야 NPC가 한꺼번에 나온다. 사람 군주의 나라가 아직 비어 있을수록 더 많이 나온다. */
export function raiseCrowd(state: WorldState, tick: number, out: WorldEventNews): void {
  const events = state.events!;
  events.crowd = true;
  const { year } = toGameDate(state.startYear, tick);
  const rng = rngFor(events.seed, 'events-crowd', tick);
  const people = alive(state, year);
  const rulers = people.filter((row) => row.userId !== null && row.officerLevel === BALANCE.RULER_LEVEL);
  const nations = new Set(rulers.map((row) => row.nationId));
  const members = people.filter((row) => nations.has(row.nationId)).length;
  const count = Math.min(recruitRoom(state), CROWD.count + rulers.length * CROWD.perRuler - members);
  const cities = Object.values(state.cities).filter(settled);
  if (count < 1 || !cities.length) return;
  const names: string[] = [];
  for (let index = 0; index < count; index++) {
    const age = rng.int(20, 25);
    const general = addNewcomer(
      state,
      tick,
      {
        name: recruitName(state, rng),
        nationId: null,
        cityKey: rng.pick(cities).cityKey,
        stats: npcStats(rng, ['strength', 'intel', 'both']),
        age,
        lifespan: rng.int(10, 50),
        experience: age * 100,
        dedication: age * 100,
        gold: 1000,
        rice: 1000,
      },
      rng,
    );
    if (general) names.push(general.name);
  }
  out.news.push(
    names.length === 1 ? `새 장수 ${names[0]!} 등장` : `새 장수 ${names.length}명이 한꺼번에 세상에 나왔습니다.`,
  );
}

/** 양 끝 6분의 1씩을 뺀 값이다. 셋보다 적으면 그대로 쓴다. */
function middle<T>(sorted: readonly T[]): T[] {
  if (sorted.length < 3) return [...sorted];
  const cut = Math.max(Math.round(sorted.length / 6), 1);
  return sorted.slice(cut, sorted.length - cut);
}
const average = (values: readonly number[]) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const DOMESTIC = ['population', 'agriculture', 'commerce', 'security', 'defence', 'wall'] as const;
type Domestic = Record<(typeof DOMESTIC)[number], number>;

function typicalCity(cities: readonly InitialCity[], rng: Rng): Domestic {
  const occupied = cities.filter((city) => city.nationId !== null);
  if (!occupied.length) {
    const city = rng.pick(cities);
    return Object.fromEntries(DOMESTIC.map((key) => [key, city[`${key}Max`]])) as Domestic;
  }
  const sum = (city: InitialCity) => city.agriculture + city.commerce + city.security + city.defence + city.wall;
  const rows = middle([...occupied].sort((a, b) => sum(a) - sum(b) || a.cityKey - b.cityKey));
  return Object.fromEntries(
    DOMESTIC.map((key) => [key, Math.trunc(average(rows.map((city) => city[key])))]),
  ) as Domestic;
}
/** 여러 도시에서 동시에 센 길의 칸 수다. limit 앞까지만 센다. */
function near(state: WorldView, starts: readonly number[], limit: number): Set<number> {
  const seen = new Set(starts);
  let edge = [...starts];
  for (let distance = 1; distance < limit; distance++)
    edge = edge.flatMap((key) =>
      state.cities[key]!.connections.filter((next) => state.cities[next] && !seen.has(next) && seen.add(next)),
    );
  return seen;
}
function shuffled<T>(rows: readonly T[], rng: Rng): T[] {
  const next = [...rows];
  for (let last = next.length - 1; last > 0; last--) {
    const index = rng.int(0, last);
    [next[last], next[index]] = [next[index]!, next[last]!];
  }
  return next;
}
function freeName(state: WorldView, name: string): string {
  const used = new Set(Object.values(state.nations).map((nation) => nation.name));
  if (!used.has(name)) return name;
  for (let number = 2; ; number++) if (!used.has(`${name}${number}`)) return `${name}${number}`;
}

/** 사람 나라에서 떨어진 빈 도시마다 NPC 나라를 세운다. */
export function raiseNpcNations(state: WorldState, tick: number, out: WorldEventNews): void {
  const events = state.events!;
  events.nations = true;
  const { year } = toGameDate(state.startYear, tick);
  const rng = rngFor(events.seed, 'events-nations', tick);
  const targets = Object.values(state.cities).filter(
    (city) =>
      settled(city) &&
      (NPC_NATION.cityLevels as readonly number[]).includes(city.level) &&
      !OUTER_REGIONS.includes(city.region),
  );
  if (!targets.length) return;
  const typical = typicalCity(targets, rng);
  const blocked = near(
    state,
    targets.filter((city) => city.nationId !== null).map((city) => city.cityKey),
    NPC_NATION.occupiedDistance,
  );
  const active = Object.values(state.nations).filter((nation) => nation.level > 0);
  const people = alive(state, year);
  const counts = active.map((nation) => people.filter((row) => row.nationId === nation.id).length);
  const size = counts.length ? Math.round(average(middle(counts.sort((a, b) => a - b)))) : NPC_NATION.generals;
  const tech = Math.trunc(average(active.map((nation) => nation.tech)));
  const created: number[] = [];
  for (const city of shuffled(
    targets.filter((row) => row.nationId === null),
    rngFor(events.seed, 'events-nations-order', tick),
  )) {
    if (blocked.has(city.cityKey) || near(state, created, NPC_NATION.createdDistance).has(city.cityKey)) continue;
    // 한 나라를 다 채울 자리가 없으면 더 세우지 않는다.
    if (recruitRoom(state) < Math.max(1, size)) break;
    const id = commandMeta(state).nextNationId++;
    state.nations[id] = {
      id,
      name: freeName(state, city.name),
      color: rng.pick(COLORS),
      gold: 0,
      rice: NPC_NATION.rice,
      description: '',
      tech,
      philosophy: rng.pick(nationPhilosophyNames()),
      level: NPC_NATION.level,
      capitalCityKey: city.cityKey,
      isNpc: true,
    };
    const join = (ruler: boolean) =>
      addNewcomer(
        state,
        tick,
        {
          name: ruler ? `${city.name}태수` : recruitName(state, rng),
          nationId: id,
          cityKey: city.cityKey,
          stats: npcStats(rng, ['strength', 'intel']),
          age: 20,
          lifespan: ruler ? 60 : 10 + Math.trunc(60 * (1 - Math.log2(1 + rng.next() * 1023) / 10)),
          experience: 2000,
          dedication: 2000,
          gold: 1000,
          rice: 1000,
          officerLevel: ruler ? BALANCE.RULER_LEVEL : 1,
        },
        rng,
      );
    join(true);
    for (let index = 1; index < size; index++) join(false);
    city.nationId = id;
    for (const key of DOMESTIC) city[key] = Math.min(city[`${key}Max`], typical[key]);
    city.trust = 100;
    created.push(city.cityKey);
  }
  if (!created.length) return;
  refreshSupply(state);
  out.news.push(`빈 땅에 새 나라 ${created.length}곳이 일어났습니다.`);
}

/** 작위에 견주어 모자란 부대장 수다. 할 일이 있는지 볼 때도 쓴다. */
export function missingLeaders(world: WorldView): { nationId: number; count: number }[] {
  if (!world.events) return [];
  const held = new Map<number, number>();
  const troops = (world.ext?.troop as TroopSlice | undefined)?.troops;
  for (const id of world.events.leaders.ids) {
    const general = world.generals[id];
    // 나라가 합쳐져 부대가 흩어진 부대장은 세지 않는다.
    if (general && general.removedAt === undefined && general.nationId !== null && troops?.[id])
      held.set(general.nationId, (held.get(general.nationId) ?? 0) + 1);
  }
  return Object.values(world.nations)
    .filter((nation) => nation.capitalCityKey !== null)
    .map((nation) => ({
      nationId: nation.id,
      count: (LEADERS_BY_LEVEL[nation.level] ?? 0) - (held.get(nation.id) ?? 0),
    }))
    .filter((row) => row.count > 0)
    .sort((a, b) => a.nationId - b.nationId);
}

/** 작위에 맞춰 부대장을 채운다. 싸우지 않고 자기 부대를 모으기만 한다. */
export function provideLeaders(state: WorldState, tick: number): void {
  const events = state.events!;
  events.leaders.ids = events.leaders.ids.filter((id) => state.generals[id]?.removedAt === undefined);
  const rng = rngFor(events.seed, 'events-leaders', tick);
  for (const { nationId, count } of missingLeaders(state))
    for (let index = 0; index < count; index++) {
      const name = `부대장 ${events.leaders.next}`;
      const general = addNewcomer(
        state,
        tick,
        {
          name,
          // 혼인과 출생에 끼지 않는다.
          sex: 'UNKNOWN',
          nationId,
          cityKey: state.nations[nationId]!.capitalCityKey!,
          stats: { leadership: 10, strength: 10, intel: 10 },
          age: 20,
          // 원작의 70턴이다.
          lifespan: 6,
          experience: 0,
          dedication: 0,
          gold: 0,
          rice: 0,
          personality: '은둔',
        },
        rng,
      );
      if (!general) return;
      events.leaders.next++;
      events.leaders.ids.push(general.id);
      const troops = reconcileTroops(state, troopSlice.clone(state.ext!.troop!));
      troops.troops[general.id] = { leaderId: general.id, nationId, name, members: [] };
      state.ext!.troop = troops;
    }
}
