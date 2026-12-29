import { readCampaignState } from '../campaign/state';
import { descendants, followAllegiance } from '../campaign/allegiance';
import { followCampaignCommanders } from '../campaign/movement';
import type { AffairEffects } from '../affairs/effects';
import { captureCounties } from '../cityAffiliation';
import { disbandCityGarrison } from '../cityResources/ownership';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { cleanTroops } from '../commands/ext/troop/state';
import { removeNation } from '../commands/support';
import { commandLeadership } from '../general/combatSpecialty';
import { relocateGeneral } from '../general/relocate';
import { lineageActive, marriageEligibility } from '../lineage/eligibility';
import { LINEAGE_MAX } from '../lineage/config';
import { retireNpcWithoutHeir } from '../lineage/succession';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { transferRulership } from '../nationLifecycle/operations';
import { leaveNation } from '../personnel/departure';
import { clearLostCityOffices } from '../personnel/residentOffice';
import { refreshSupply } from '../supply';
import { battleBusy } from '../tactical/world';
import type { WorldInit } from '../world/bootstrap';
import { findHistoricalPeople } from '../world/historicalPeople';
import {
  HISTORY_CITIES,
  HISTORY_EVENTS,
  HISTORY_PEOPLE,
  type HistoryEffect,
  type HistoryEvent,
} from './historyCatalog';
import type { WorldEventsConfig } from './state';

const RULER = 12;
/** 새 월드가 역사 사건에 쓸 인물과 도시다. 아는 인물이 없으면 사건을 켜지 않는다. */
export function historyConfig(initial: Pick<WorldInit, 'generals' | 'cities'>): Pick<WorldEventsConfig, 'history'> {
  const found = findHistoricalPeople(initial.generals, HISTORY_PEOPLE);
  const people = HISTORY_PEOPLE.flatMap(([name], index): [string, number][] =>
    found[index] === undefined ? [] : [[name, found[index]]],
  );
  if (!people.length) return {};
  const cities = HISTORY_CITIES.flatMap((name): [string, number][] => {
    const rows = initial.cities.filter((city) => city.name === name);
    return rows.length === 1 ? [[name, rows[0]!.cityKey]] : [];
  });
  return { history: { version: 1, people, cities } };
}

class Scene {
  private readonly people: ReadonlyMap<string, number>;
  private readonly places: ReadonlyMap<string, number>;
  constructor(
    public state: WorldState,
    private readonly tick: number,
  ) {
    const { people, cities } = state.events!.config.history!;
    this.people = new Map(people);
    this.places = new Map(cities);
  }
  id = (name: string) => this.people.get(name);
  place = (name: string) => this.places.get(name);
  /** 등장해 살아 있는 장수다. */
  general(name: string) {
    const id = this.id(name);
    return id !== undefined && lineageActive(this.state, id, this.tick) ? this.state.generals[id] : undefined;
  }
  nation(name: string) {
    const nationId = this.general(name)?.nationId;
    return nationId == null ? undefined : this.state.nations[nationId];
  }
  ruler = (name: string) => this.general(name)?.officerLevel === RULER && this.nation(name) !== undefined;
  members = (nationId: number) =>
    Object.values(this.state.generals)
      .filter((row) => row.nationId === nationId && row.removedAt === undefined)
      .sort((a, b) => a.id - b.id);
  cities = (nationId: number) =>
    Object.values(this.state.cities)
      .filter((city) => city.nationId === nationId)
      .sort((a, b) => a.cityKey - b.cityKey);
  /** 도시와 현을 센다. 관문과 들판은 나라의 크기에 넣지 않는다. */
  seats = (nationId: number) => this.cities(nationId).filter((city) => city.kind !== 'PASS' && city.kind !== 'FIELD');
  /** 나라의 땅에서 그 도시까지 세 걸음 안이다. raid가 아니면 관문과 들판과 임자 없는 땅만 지나간다. */
  reaches(nationId: number, cityKey: number, raid = false): boolean {
    const seen = new Set([cityKey]);
    let edge = [cityKey];
    for (let steps = 0; steps < 3 && edge.length; steps++) {
      const next: number[] = [];
      for (const key of edge.flatMap((row) => this.state.cities[row]!.connections)) {
        const city = this.state.cities[key];
        if (!city || seen.has(key)) continue;
        if (city.nationId === nationId) return true;
        seen.add(key);
        if (raid || city.nationId === null || city.kind === 'PASS' || city.kind === 'FIELD') next.push(key);
      }
      edge = next;
    }
    return false;
  }
  neighbours = (a: number, b: number) => this.cities(b).some((city) => this.reaches(a, city.cityKey));
  /** 사람이 한 명이라도 든 나라의 장수와 도시는 사건이 건드리지 않는다. */
  free = (nationId: number) => this.members(nationId).every((row) => row.userId === null);
}

const starts = new Map(HISTORY_EVENTS.map(({ id, from }) => [id, from[0]]));
const startOf = (id: string) => starts.get(id) ?? Infinity;
const holds = (scene: Scene, done: readonly string[], [kind, a, b, ...rest]: HistoryEvent['when'][number]): boolean => {
  // 시나리오가 시작하기 전의 일은 이미 일어난 것으로 본다.
  if (kind === '뒤이어') return done.includes(a) || startOf(a) < scene.state.startYear;
  if (kind === '죽음') {
    const id = scene.id(a);
    return id !== undefined && !!scene.state.lineage?.persons[String(id)]?.exit;
  }
  const first = scene.general(a);
  if (!first) return false;
  if (kind === '군주') return scene.ruler(a);
  if (kind === '재야') return first.nationId === null;
  const nation = scene.nation(a);
  if (kind === '차지')
    return (
      nation !== undefined &&
      [b!, ...rest].some((name) => scene.state.cities[scene.place(name) ?? -1]?.nationId === nation.id)
    );
  const second = scene.general(b!);
  if (!second) return false;
  if (kind === '남남') return first.nationId === null || first.nationId !== second.nationId;
  if (!nation || second.nationId === null) return false;
  if (kind === '이웃') return nation.id !== second.nationId && scene.neighbours(nation.id, second.nationId);
  return nation.id === second.nationId && (kind === '한편' || scene.ruler(b!));
};

/** 소속을 바꾸거나 군주가 되기 전에 NPC 상관과 맺은 관계를 푼다. 맡아 이끌던 부곡은 주인에게 돌아간다. */
function releaseMaster(state: WorldState, id: number): boolean {
  if (!state.campaign) return true;
  const campaign = readCampaignState(state.campaign, state);
  if (
    descendants(campaign, id)
      .slice(1)
      .some((child) => state.generals[child]!.userId !== null)
  )
    return false;
  const link = campaign.links.find((row) => row.personId === id);
  if (!link) return true;
  if (campaign.revision === LINEAGE_MAX) return false;
  const troops = (commanderId: number) =>
    campaign.units.filter((unit) => unit.commanderId === commanderId).reduce((sum, unit) => sum + unit.troops, 0);
  for (const unit of campaign.units) {
    if (unit.commanderId !== id || unit.ownerId === id) continue;
    const owner = state.generals[unit.ownerId]!;
    const room = Math.max(0, commandLeadership(owner) * 100 - troops(owner.id));
    unit.troops = owner.cityKey === state.generals[id]!.cityKey ? Math.min(unit.troops, room) : 0;
    unit.commanderId = owner.id;
  }
  campaign.units = campaign.units.filter((unit) => unit.troops > 0);
  campaign.links = campaign.links.filter((row) => row !== link);
  if (campaign.staffOffices)
    campaign.staffOffices.holders = campaign.staffOffices.holders.filter((row) => row.personId !== id);
  campaign.revision++;
  state.campaign = campaign;
  return true;
}

/** 다른 나라나 재야로 갈 수 있는 NPC인지 본다. */
const movable = (scene: Scene, name: string) => {
  const general = scene.general(name);
  if (!general || general.userId !== null || general.officerLevel === RULER) return undefined;
  if (general.nationId !== null && !scene.free(general.nationId)) return undefined;
  return battleBusy(scene.state, { generalIds: [general.id] }) ? undefined : general;
};
/** 군주 자리에 앉을 수 있는 NPC인지 본다. */
const crown = (scene: Scene, name: string): boolean => {
  const { state } = scene;
  const heir = movable(scene, name);
  if (!heir || heir.nationId === null || !releaseMaster(state, heir.id)) return false;
  const ruler = scene.members(heir.nationId).find((row) => row.officerLevel === RULER);
  if (!ruler) return false;
  delete heir.officerCityKey;
  transferRulership(state, heir.nationId, ruler.id, heir.id);
  return true;
};

function join(scene: Scene, name: string, host: string): boolean {
  const { state } = scene;
  const nation = scene.nation(host);
  if (!nation || nation.capitalCityKey === null) return false;
  if (scene.nation(name)?.id === nation.id) return true;
  const general = movable(scene, name);
  if (!general || !releaseMaster(state, general.id)) return false;
  const before = cloneWorld(state);
  if (general.nationId !== null) leaveNation(state, general.id, null);
  general.nationId = nation.id;
  general.officerLevel = 1;
  followAllegiance(before, state, general.id);
  const family = state.campaign ? descendants(readCampaignState(state.campaign, before), general.id) : [general.id];
  for (const id of family) relocateGeneral(state.generals[id]!, nation.capitalCityKey);
  if (state.commandMeta) delete state.commandMeta.offers[general.id];
  return true;
}

function leave(scene: Scene, name: string): boolean {
  const { state } = scene;
  const general = movable(scene, name);
  if (!general || !releaseMaster(state, general.id)) return false;
  if (general.nationId === null) return true;
  const before = cloneWorld(state);
  leaveNation(state, general.id, null);
  followAllegiance(before, state, general.id);
  return true;
}

function die(scene: Scene, name: string, tick: number): boolean {
  const general = scene.general(name);
  if (!general || general.userId !== null) return false;
  if (general.nationId !== null && !scene.free(general.nationId)) return false;
  if (general.officerLevel === RULER || battleBusy(scene.state, { generalIds: [general.id] })) return false;
  const outcome = retireNpcWithoutHeir(scene.state, general.id, tick);
  if (!outcome.ok) return false;
  scene.state = outcome.world;
  return true;
}

/** 뒷사람의 나라를 앞사람의 나라에 합친다. 싸워서 얻은 도시의 수비병만 흩어진다. */
function merge(scene: Scene, to: string, from: string, fought: boolean): boolean {
  const { state } = scene;
  const winner = scene.nation(to);
  const loser = scene.nation(from);
  if (!winner || !loser || winner.id === loser.id || winner.capitalCityKey === null) return false;
  if (!scene.free(winner.id) || !scene.free(loser.id)) return false;
  if (
    fought &&
    (!scene.neighbours(winner.id, loser.id) || scene.seats(winner.id).length * 2 < scene.seats(loser.id).length)
  )
    return false;
  const cities = scene.cities(loser.id);
  const members = scene.members(loser.id);
  if (
    battleBusy(state, {
      generalIds: [...members, ...scene.members(winner.id)].map((row) => row.id),
      cityKeys: [...cities, ...scene.cities(winner.id)].map((row) => row.cityKey),
    })
  )
    return false;
  for (const { cityKey } of cities) {
    if (fought) {
      const ended = disbandCityGarrison(state, cityKey);
      if (ended.state.cityResources) state.cityResources = ended.state.cityResources;
      state.cities[cityKey]!.population = ended.state.cities[cityKey]!.population;
    }
    state.cities[cityKey]!.nationId = winner.id;
  }
  for (const general of members) {
    general.nationId = winner.id;
    general.officerLevel = 1;
    delete general.officerCityKey;
  }
  winner.gold += loser.gold;
  winner.rice += loser.rice;
  removeNation(state, loser.id);
  if (state.nationLifecycle) delete state.nationLifecycle.nations[String(loser.id)];
  return true;
}

/** 도시 하나를 넘겨받는다. 상대의 마지막 도시는 빼앗지 않는다. */
function take(scene: Scene, name: string, place: string): boolean {
  const { state } = scene;
  const winner = scene.nation(name);
  const city = state.cities[scene.place(place) ?? -1];
  if (!winner || !city) return false;
  if (city.nationId === winner.id) return true;
  if (!scene.free(winner.id) || !scene.reaches(winner.id, city.cityKey, true)) return false;
  const loser = city.nationId === null ? undefined : state.nations[city.nationId]!;
  const left = loser
    ? scene
        .seats(loser.id)
        .filter((row) => row.cityKey !== city.cityKey)
        .sort((a, b) => b.population - a.population || a.cityKey - b.cityKey)
    : [];
  const residents = loser ? scene.members(loser.id).filter((row) => row.cityKey === city.cityKey) : [];
  if (loser && (!left.length || !scene.free(loser.id))) return false;
  if (battleBusy(state, { cityKeys: [city.cityKey], generalIds: residents.map((row) => row.id) })) return false;
  const ended = disbandCityGarrison(state, city.cityKey);
  if (ended.state.cityResources) state.cityResources = ended.state.cityResources;
  city.population = ended.state.cities[city.cityKey]!.population;
  city.nationId = winner.id;
  // 싸움에 끼지 않은 나라의 현은 그대로 둔다.
  captureCounties(state, city.cityKey, loser?.id ?? null);
  if (!loser) return true;
  if (loser.capitalCityKey === city.cityKey) {
    // 딸린 현이 함께 넘어갔을 수 있어 남은 도시를 다시 본다.
    const capital = left.find((row) => row.nationId === loser.id);
    if (!capital) return false;
    loser.capitalCityKey = capital.cityKey;
  }
  for (const general of residents) relocateGeneral(general, loser.capitalCityKey!);
  return true;
}

function pact(scene: Scene, a: string, b: string, months: number, tick: number): boolean {
  const { state } = scene;
  const pair = [scene.nation(a), scene.nation(b)];
  if (!pair[0] || !pair[1] || pair[0].id === pair[1].id) return false;
  if (!scene.free(pair[0].id) || !scene.free(pair[1].id)) return false;
  const [nationA, nationB] = [Math.min(pair[0].id, pair[1].id), Math.max(pair[0].id, pair[1].id)];
  const fighting = [nationA, nationB].flatMap((id) => scene.members(id).map((row) => row.id));
  if (battleBusy(state, { generalIds: fighting })) return false;
  const untilTick = tick + months * TICKS_PER_MONTH;
  const held = state.diplomacies.find((row) => row.nationA === nationA && row.nationB === nationB);
  if (held?.state === 'NON_AGGRESSION' && (held.untilTick ?? 0) >= untilTick) return true;
  state.diplomacies = state.diplomacies.filter((row) => row !== held);
  state.diplomacies.push({ nationA, nationB, state: 'NON_AGGRESSION', untilTick });
  state.diplomacies.sort((x, y) => x.nationA - y.nationA || x.nationB - y.nationB);
  return true;
}

/** 이미 부부인 두 사람은 그대로 둔다. 그 밖에 혼인할 수 없는 사이면 사건 전체가 일어나지 않는다. */
function marry(scene: Scene, a: string, b: string, tick: number): boolean {
  const { state } = scene;
  const pair = [scene.general(a), scene.general(b)];
  if (!pair[0] || !pair[1] || pair.some((row) => row!.userId !== null)) return false;
  const [first, second] = pair[0].id < pair[1].id ? [pair[0], pair[1]] : [pair[1], pair[0]];
  const { lineage } = state;
  if (!lineage) return false;
  if (lineage.marriages.some((row) => row.a === first.id && row.b === second.id)) return true;
  if (lineage.nextMarriageId >= LINEAGE_MAX || marriageEligibility(state, first.id, second.id, tick)) return false;
  lineage.marriages.push({
    id: lineage.nextMarriageId++,
    a: first.id,
    b: second.id,
    householdGeneralId: first.sex === 'MALE' ? first.id : second.id,
    sinceTick: tick,
  });
  return true;
}

function apply(scene: Scene, effect: HistoryEffect, tick: number): boolean {
  switch (effect[0]) {
    case '합류':
      return join(scene, effect[1], effect[2]);
    case '떠남':
      return leave(scene, effect[1]);
    case '사망':
      return die(scene, effect[1], tick);
    case '계승':
      return (
        scene.ruler(effect[1]) &&
        scene.nation(effect[1])!.id === scene.nation(effect[2])?.id &&
        crown(scene, effect[2]) &&
        die(scene, effect[1], tick)
      );
    case '즉위':
      return crown(scene, effect[1]);
    case '정복':
      return merge(scene, effect[1], effect[2], true);
    case '귀순':
      return merge(scene, effect[1], effect[2], false);
    case '점령':
      return take(scene, effect[1], effect[2]);
    case '불가침':
      return pact(scene, effect[1], effect[2], effect[3], tick);
    case '혼인':
      return marry(scene, effect[1], effect[2], tick);
  }
}

/** 사건을 치른 월드를 돌려준다. 결과를 하나라도 이룰 수 없으면 null이고 아무 일도 일어나지 않는다. */
function play(world: WorldView, event: HistoryEvent, tick: number): WorldState | null {
  const done = world.events!.history!;
  const scene = new Scene(cloneWorld(world), tick);
  if (!event.when.every((condition) => holds(scene, done, condition))) return null;
  if (!event.then.every((effect) => apply(scene, effect, tick))) return null;
  let { state } = scene;
  if (event.then.length) {
    clearLostCityOffices(world, state);
    cleanTroops(state);
    refreshSupply(state);
    if (state.campaign) state = followCampaignCommanders(world, state);
  }
  state.events = { ...structuredClone(state.events!), history: [...done, event.id] };
  return state;
}

function inWindow(world: WorldView, tick: number): HistoryEvent[] {
  const { events } = world;
  // 이민족이 쳐들어온 뒤에는 옛 역사가 이어지지 않는다.
  if (!events?.config.history || !events.history || events.invasion) return [];
  const { year, month } = toGameDate(world.startYear, tick);
  const now = year * 12 + month;
  return HISTORY_EVENTS.filter(
    ({ id, from, to }) =>
      from[0] >= world.startYear &&
      from[0] * 12 + from[1] <= now &&
      now <= to[0] * 12 + to[1] &&
      !events.history!.includes(id),
  );
}

export const historyDue = (world: WorldView, tick: number): boolean =>
  inWindow(world, tick).some((event) => play(world, event, tick) !== null);

/** 사건에 나오는 사람들이다. 조건과 대사에 나온 사람 뒤에 효과로만 움직이는 사람을 붙인다. */
const castOf = (event: HistoryEvent): string[] => {
  const names = [
    ...event.when.flatMap(([kind, a, b]) =>
      kind === '뒤이어' ? [] : kind === '차지' || b === undefined ? [a] : [a, b],
    ),
    ...event.lines.map(([speaker]) => speaker),
    ...event.then.flatMap(([kind, a, b]) => (kind === '점령' || b === undefined ? [a] : [a, b])),
  ];
  return [...new Set(names)];
};

/** 이 달에 조건이 맞는 역사 사건을 표의 차례대로 치른다. */
export function advanceHistory(world: WorldState, tick: number, out: AffairEffects): WorldState {
  let state = world;
  for (const event of inWindow(world, tick)) {
    const next = play(state, event, tick);
    if (!next) continue;
    const before = new Scene(state, tick);
    const cast = castOf(event).flatMap((name) => {
      const general = before.general(name);
      return general ? [{ name, general }] : [];
    });
    const title = event.source === '연의' ? `${event.title}, 연의` : event.title;
    const text = `【${title}】 ${event.text}`;
    // 사람이 맡은 장수의 말은 지어내지 않는다.
    const lines = event.lines.filter(([name]) => cast.some((row) => row.name === name && row.general.userId === null));
    out.news.push(text, ...lines.map(([name, line]) => `${name}: “${line}”`));
    for (const { name, general } of cast) {
      const own = lines.filter(([speaker]) => speaker === name).map(([, line]) => ` “${line}”`);
      out.logs.push({ generalId: general.id, text: `${text}${own.join('')}` });
    }
    const nations = new Set(cast.flatMap(({ general }) => (general.nationId === null ? [] : [general.nationId])));
    out.history = [
      ...(out.history ?? []),
      ...[...nations].sort((a, b) => a - b).map((nationId) => ({ nationId, text })),
    ];
    state = next;
  }
  return state;
}
