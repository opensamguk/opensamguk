import { rngFor, battleStructureSchema, type BattleSide } from '@opensamguk/shared';
import { BALANCE } from '../balance';
import { captureCounties, damageDomestic, restoreFortification } from '../cityAffiliation';
import { removeNation } from '../commands/support';
import { applyLastNationRecruitmentLock } from '../commands/recruitmentLock';
import { refreshSupply } from '../supply';
import type { WorldState, WorldView, DeepReadonly } from '../model/world';
import type { CampaignUnitState } from '../campaign/state';
import type { UnitSetResource } from '../world/resources';
import { battleHash, type BattleState, type BattleUnitState } from './state';
import { recordBattleFrame, canEnter, canBattleStep } from './battle';
import { tacticalMap } from './map';
import { widenTacticalMap } from './widen';
import { endExpeditionAtHome } from '../campaign/expedition';
import { relocateGeneral } from '../general/relocate';
import { rollEnvironment } from './environment';
import { TICKS_PER_MONTH } from '../clock/constants';
import { collectModifiers } from '../modifiers';
import { battleModifiersForEffectiveStats } from '../general/fiveStatsBattle';
import { commandConditionStats } from '../general/condition';
import { settleCityConflict } from '../battle/cityConflict';
import { addBattleWin } from '../general/combatSpecialty';
import { combatTraits, settleBattleGrowth, settleBattleItems, unitRicePerTurn } from './traits';
import { resolveMarchRoute } from '../campaign/supply';
import { disbandCityGarrison } from '../cityResources/ownership';

export function activeBattles(view: WorldView) {
  return view.campaign?.tactical?.battles.filter((b) => !b.settled) ?? [];
}
export function battleBusy(
  view: WorldView,
  targets: { generalIds?: readonly number[]; unitIds?: readonly number[]; cityKeys?: readonly number[] },
) {
  return activeBattles(view).some(
    (b) =>
      targets.cityKeys?.includes(b.targetCityKey) ||
      b.units.some(
        (u) =>
          targets.unitIds?.includes(u.sourceId ?? -1) ||
          targets.generalIds?.includes(u.ownerId ?? -1) ||
          targets.generalIds?.includes(u.commanderId ?? -1),
      ),
  );
}
export function battleCommandBusy(view: WorldView, actorId: number, key: string, raw: unknown) {
  const args = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const moving = [
    'move',
    'return',
    'attack',
    'recruit',
    'conscript',
    'disband',
    'assign',
    'appoint',
    'dismiss',
    'leave',
    'resign',
    'accept_invite',
    'forced_march',
    'join_general',
    'retire',
  ];
  const ids = ['generalId', 'targetId', 'recipientId', 'commanderId'].flatMap((k) =>
    typeof args[k] === 'number' ? [args[k] as number] : [],
  );
  return (
    battleBusy(view, {
      unitIds: typeof args.unitId === 'number' ? [args.unitId] : [],
      cityKeys: typeof args.cityKey === 'number' ? [args.cityKey] : [],
    }) ||
    (moving.some((k) => key.includes(k)) && battleBusy(view, { generalIds: [actorId, ...ids] }))
  );
}
// 전투를 열지 못한 까닭. 출병 거절 문구가 이 까닭을 그대로 알린다.
export class BattleOpenError extends Error {
  constructor(
    readonly code: 'BATTLE_BUSY' | 'NO_ROUTE' | 'NO_UNIT_SET' | 'NO_SPACE',
    message: string,
  ) {
    super(message);
  }
}
const UNIT_LIMIT = 40;
// 한 전장의 부대 상한(40)을 넘으면 병력이 많은 부대부터 세운다. 상대가 적게 남긴 자리는 더 쓸 수 있다.
function fieldedUnits(units: BattleUnitState[]): BattleUnitState[] {
  if (units.length <= UNIT_LIMIT) return units;
  const count = (side: BattleSide) => units.filter((u) => u.side === side).length;
  const attack = Math.min(count('attack'), Math.max(UNIT_LIMIT / 2, UNIT_LIMIT - count('defend')));
  const room = { attack, defend: UNIT_LIMIT - attack };
  const chosen = new Set(
    (['attack', 'defend'] as const).flatMap((side) =>
      units
        .filter((u) => u.side === side)
        .sort((a, b) => b.troops - a.troops || a.id - b.id)
        .slice(0, room[side]),
    ),
  );
  return units.filter((u) => chosen.has(u));
}
type Deployment = Map<BattleUnitState, { x: number; y: number }>;
// 모든 부대를 세울 수 있고 공격 부대가 거점까지 갈 수 있을 때만 배치를 돌려준다.
function deployUnits(
  b: BattleState,
  map: ReturnType<typeof tacticalMap>,
  spots: Record<BattleSide, readonly { x: number; y: number }[]>,
): Deployment | null {
  Object.assign(b, { board: map.board, cells: map.cells, edges: map.edges, exits: map.exits });
  const placed: Deployment = new Map(),
    occupied = new Set<string>();
  for (const u of [...b.units.filter((u) => u.side === 'attack'), ...b.units.filter((u) => u.side === 'defend')]) {
    const cell = spots[u.side].find((c) => !occupied.has(`${c.x}:${c.y}`) && canEnter(b, u, c.x, c.y));
    if (!cell) return null;
    placed.set(u, { x: cell.x, y: cell.y });
    occupied.add(`${cell.x}:${cell.y}`);
  }
  for (const [u, start] of placed) {
    if (u.side !== 'attack') continue;
    const queue = [start],
      seen = new Set([`${start.x}:${start.y}`]);
    let reached = false;
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i]!;
      if (Math.max(Math.abs(at.x - b.exits.defend.x), Math.abs(at.y - b.exits.defend.y)) <= u.range) {
        reached = true;
        break;
      }
      for (let y = at.y - 1; y <= at.y + 1; y++)
        for (let x = at.x - 1; x <= at.x + 1; x++)
          if (!seen.has(`${x}:${y}`) && canBattleStep(b, u, at, { x, y })) {
            seen.add(`${x}:${y}`);
            queue.push({ x, y });
          }
    }
    if (!reached) return null;
  }
  return placed;
}
export function openTacticalBattle(
  state: WorldState,
  tick: number,
  force: readonly DeepReadonly<CampaignUnitState>[],
  defenders: readonly DeepReadonly<CampaignUnitState>[],
  targetCityKey: number,
  unitSet: DeepReadonly<UnitSetResource>,
  options: Parameters<typeof resolveMarchRoute>[3] = {},
): BattleState {
  if (
    battleBusy(state, {
      unitIds: [...force, ...defenders].map((u) => u.id),
      generalIds: [...force, ...defenders].flatMap((u) => [u.ownerId, u.commanderId]),
      cityKeys: [targetCityKey],
    })
  )
    throw new BattleOpenError('BATTLE_BUSY', 'BATTLE_BUSY');
  const originCityKey = state.generals[force[0]!.ownerId]!.cityKey;
  const route = resolveMarchRoute(state, force[0]!, targetCityKey, options);
  if (!route) throw new BattleOpenError('NO_ROUTE', '전장 경로 원장이 없습니다.');
  const nationId = state.generals[force[0]!.ownerId]!.nationId;
  let map = tacticalMap(state, route, targetCityKey, nationId);
  const city = state.cities[targetCityKey]!,
    routeTerrain = map.board.terrain;
  const makeArmy = (id: number | null): BattleState['sides']['attack'] => {
    const nation = id === null ? null : state.nations[id]!;
    return {
      nationId: id,
      nationName: nation?.name ?? '무주',
      color: nation?.color ?? '#777777',
      commanderId: null,
      advisorId: null,
      commander: '도시 수비',
      strategist: null,
      schemePoints: 0,
      morale: 100,
      rice: 0,
      riceOwners: [],
      ready: false,
      routeReward: false,
    };
  };
  state.campaign!.tactical ??= { nextId: 1, battles: [] };
  state.campaign!.tactical.battles = state.campaign!.tactical.battles.filter((b) => !b.settled);
  const ledger = state.campaign!.tactical;
  const b: BattleState = {
    formatVersion: 1,
    rulesVersion: 'tactical-v1',
    unitSetHash: battleHash(unitSet),
    id: `tactical:${tick}:${ledger.nextId++}`,
    revision: 0,
    tick,
    year: state.startYear + Math.floor(tick / (12 * TICKS_PER_MONTH)),
    month: (Math.floor(tick / TICKS_PER_MONTH) % 12) + 1,
    place: city.name,
    seed: state.campaign!.seed,
    targetCityKey,
    originCityKey,
    fortificationDefence: city.defence,
    settled: false,
    phase: 'council',
    mode: 'RESERVED',
    turn: 0,
    windowNo: 0,
    deadlineAt: 0,
    hardDeadlineAt: 0,
    pausedAt: null,
    fault: null,
    turnMs: 0,
    councilMs: 120000,
    mapHash: battleHash(map),
    ...rollEnvironment(
      rngFor(state.campaign!.seed, 'tactical', 'tactical-v1', tick, ledger.nextId - 1, 'weather-start'),
    ),
    burningCells: [],
    board: map.board,
    cells: map.cells,
    edges: map.edges,
    exits: map.exits,
    route: 'front',
    defense: 'intercept',
    sides: { attack: makeArmy(nationId), defend: makeArmy(city.nationId) },
    units: [],
    bases: [],
    traps: [],
    schemes: [],
    siege:
      city.kind === 'FIELD' ? null : { defense: city.wall, defenseMax: city.wall, gate: city.wall, gateMax: city.wall },
    frames: [],
    views: { attack: [], defend: [] },
    records: [],
    receipts: [],
    result: null,
    reason: null,
  };
  const category = (armType: number) => unitSet.armTypes[String(armType)] ?? '';
  const combat = (id: number) => {
    const g = state.generals[id]!;
    const base = battleModifiersForEffectiveStats(commandConditionStats(state, g, g));
    return {
      tech: g.nationId === null ? 0 : state.nations[g.nationId]!.tech,
      dealt: [...collectModifiers(state, id, { stage: 'battle.dealt', commandKey: 'attack' }), ...base.dealt],
      taken: [...collectModifiers(state, id, { stage: 'battle.taken', commandKey: 'attack' }), ...base.taken],
    };
  };
  function add(
    row: {
      id: number;
      ownerId: number | null;
      commanderId: number | null;
      troops: number;
      crewType: number;
      train: number;
      supply?: DeepReadonly<CampaignUnitState['supply']>;
    },
    side: BattleSide,
  ) {
    const general = row.commanderId === null ? null : state.generals[row.commanderId]!,
      crew = unitSet.crewTypes.find((c) => c.id === row.crewType);
    if (!crew) throw new BattleOpenError('NO_UNIT_SET', '전장 병종이 없습니다.');
    const type = category(crew.armType);
    const u: BattleUnitState = {
      id: row.id,
      sourceId: row.commanderId === null ? null : row.id,
      ownerId: row.ownerId,
      commanderId: row.commanderId,
      side,
      generalName: general?.name ?? city.name + ' 수비병',
      portraitId: general?.portraitId ?? null,
      crewTypeName: crew.name,
      crewType: row.crewType,
      troops: row.troops,
      troopsMax: row.troops,
      train: row.train,
      intelligence: general?.intel ?? 0,
      leadership: general?.leadership ?? 0,
      strength: general?.strength ?? 0,
      injury: 0,
      x: 0,
      y: 0,
      sp: row.supply?.remaining ?? null,
      loadedSp: row.supply?.loaded ?? null,
      originCityKey: row.supply?.originCityKey ?? (side === 'attack' ? originCityKey : targetCityKey),
      order: type.includes('수군')
        ? 4
        : type.includes('공성')
          ? 3
          : type.includes('궁')
            ? 2
            : type.includes('기병')
              ? 1
              : 0,
      move: type.includes('기병') ? 3 : type.includes('공성') ? 1 : 2,
      range: type.includes('궁') ? 2 : 1,
      naval: type.includes('수군'),
      volley: false,
      status: 'normal',
      role: null,
      cursor: 0,
      plan: null,
      combat: general
        ? { ...combat(general.id), traits: combatTraits(crew.armType, general, state) }
        : {
            tech: city.nationId === null ? 0 : state.nations[city.nationId]!.tech,
            dealt: [],
            taken: [],
            traits: combatTraits(crew.armType, null, state),
          },
    };
    b.units.push(u);
  }
  force.forEach((u) => add(u, 'attack'));
  defenders.forEach((u) => add(u, 'defend'));
  for (const row of state.cityResources?.cities[String(targetCityKey)]?.garrison ?? [])
    if (row.troops > 0) add({ ...row, id: -row.crewType, ownerId: null, commanderId: null }, 'defend');
  b.units = fieldedUnits(b.units);
  const defenseStock = state.cityResources?.cities[String(targetCityKey)];
  const unloaded = b.units.filter((u) => u.side === 'defend' && u.sp === null);
  if (defenseStock && unloaded.length) {
    const costPerSp = Math.ceil(unloaded.reduce((n, u) => n + u.troops, 0) / 100);
    const loaded = Math.min(100, Math.floor(defenseStock.rice / Math.max(1, costPerSp)));
    defenseStock.rice -= loaded * costPerSp;
    for (const u of unloaded) {
      u.sp = loaded;
      u.loadedSp = loaded;
    }
  }
  let placed =
    map.path.length >= Math.max(3, b.units.length)
      ? deployUnits(b, map, { attack: map.path, defend: [...map.path].reverse() })
      : null;
  let objectives: { x: number; y: number }[] | undefined;
  if (!placed) {
    const from = state.cities[originCityKey]!,
      heading = { x: Math.sign(from.x - city.x), y: Math.sign(from.y - city.y) };
    const count = (side: BattleSide) => b.units.filter((u) => u.side === side).length;
    const wide = widenTacticalMap(
      map,
      { attack: count('attack'), defend: count('defend') },
      heading.x || heading.y ? heading : { x: -1, y: 0 },
    );
    map = wide.map;
    // 넓힌 전장은 땅에서 싸운다.
    for (const u of b.units) u.naval = false;
    placed = deployUnits(b, map, wide);
    if (!placed) throw new BattleOpenError('NO_SPACE', '전장 배치 공간이 부족합니다.');
    objectives = [...map.path, ...wide.middle];
  }
  const occupied = new Set<string>();
  for (const [u, cell] of placed) {
    Object.assign(u, cell);
    occupied.add(`${cell.x}:${cell.y}`);
  }
  for (const side of ['attack', 'defend'] as const) {
    const own = b.units.filter((u) => u.side === side);
    const people = [...new Set(own.flatMap((u) => (u.commanderId === null ? [] : [u.commanderId])))].map(
      (id) => state.generals[id]!,
    );
    const commander = [...people].sort(
      (a, c) =>
        Number(c.officerLevel === BALANCE.RULER_LEVEL) - Number(a.officerLevel === BALANCE.RULER_LEVEL) ||
        Number(c.officerLevel === 4 && c.officerCityKey === targetCityKey) -
          Number(a.officerLevel === 4 && a.officerCityKey === targetCityKey) ||
        c.strength - a.strength ||
        a.id - c.id,
    )[0];
    const advisor = [...people].sort(
      (a, c) => Number(c.officerLevel === 3) - Number(a.officerLevel === 3) || c.intel - a.intel || a.id - c.id,
    )[0];
    const army = b.sides[side];
    army.commanderId = commander?.id ?? null;
    army.advisorId = advisor?.id ?? null;
    army.commander = commander?.name ?? '도시 수비';
    army.strategist = advisor?.name ?? null;
    army.schemePoints = advisor ? Math.min(10, Math.floor(advisor.intel / 10)) : 0;
    for (const u of own)
      u.role = u.commanderId === commander?.id ? 'commander' : u.commanderId === advisor?.id ? 'strategist' : null;
    for (const ownerId of [...new Set(own.flatMap((u) => (u.ownerId === null ? [] : [u.ownerId])))]) {
      const general = state.generals[ownerId]!,
        need = own.filter((u) => u.ownerId === ownerId).reduce((n, u) => n + unitRicePerTurn(u) * 30, 0),
        loaded = Math.min(general.rice, need);
      general.rice -= loaded;
      army.riceOwners.push({ kind: 'general', id: ownerId, remaining: loaded });
      army.rice += loaded;
    }
    const garrison = own.filter((u) => u.sourceId === null),
      resource = state.cityResources?.cities[String(targetCityKey)];
    if (garrison.length && resource) {
      const loaded = Math.min(
        resource.rice,
        garrison.reduce((n, u) => n + unitRicePerTurn(u) * 30, 0),
      );
      resource.rice -= loaded;
      army.riceOwners.push({ kind: 'city', id: targetCityKey, remaining: loaded });
      army.rice += loaded;
    }
  }
  b.sides.attack.morale = routeTerrain.includes('mountain') ? 70 : routeTerrain.includes('sea') ? 80 : 100;
  const free = (cells: readonly { x: number; y: number }[]) => cells.filter((c) => !occupied.has(`${c.x}:${c.y}`));
  const pathObjectives = free(map.path);
  // 넓힌 전장은 길이 부대로 메워질 수 있어 가운데 빈 칸으로 거점 셋을 채운다.
  objectives =
    objectives && pathObjectives.length < 3
      ? [...new Map(free(objectives).map((c) => [`${c.x}:${c.y}`, c])).values()].slice(0, 3)
      : pathObjectives;
  for (let i = 1; i <= Math.min(5, objectives.length); i++) {
    const cell = objectives[Math.floor(((i - 0.5) * objectives.length) / Math.min(5, objectives.length))]!;
    const scenery = b.board.objects.find((o) => o.x === cell.x && o.y === cell.y);
    const baseStructure = battleStructureSchema.safeParse(scenery?.kind);
    b.bases.push({
      id: i,
      ...cell,
      kind: 'contest',
      structure: baseStructure.success ? baseStructure.data : 'camp',
      owner: null,
      rewarded: false,
    });
    if (!b.board.objects.some((o) => o.x === cell.x && o.y === cell.y)) b.board.objects.push({ ...cell, kind: 'camp' });
  }
  const structure =
    city.kind === 'PASS'
      ? 'gate'
      : city.kind === 'FIELD'
        ? 'camp'
        : city.level <= 2
          ? 'village'
          : city.level <= 4
            ? 'fort-small'
            : city.level <= 7
              ? 'fort-medium'
              : 'fort-large';
  const targetCell = b.exits.defend;
  if (!b.board.objects.some((o) => o.x === targetCell.x && o.y === targetCell.y))
    b.board.objects.push({
      ...targetCell,
      kind: state.cityRuins?.cities.some((r) => r.cityKey === targetCityKey) ? 'rubble' : structure,
    });
  b.mapHash = battleHash({ board: b.board, cells: b.cells, edges: b.edges, exits: b.exits });
  recordBattleFrame(b, []);
  ledger.battles.push(b);
  state.campaign!.revision++;
  return b;
}
export function battleCancellation(view: WorldView, b: DeepReadonly<BattleState>) {
  if (b.sides.attack.nationId !== null && !view.nations[b.sides.attack.nationId]) return '공격 국가 멸망';
  if (b.sides.defend.nationId !== null && !view.nations[b.sides.defend.nationId]) return '수비 국가 멸망';
  if (view.cities[b.targetCityKey]?.nationId !== b.sides.defend.nationId) return '노리던 거점의 주인이 바뀜';
  const a = b.sides.attack.nationId,
    d = b.sides.defend.nationId;
  if (
    a !== null &&
    d !== null &&
    !view.diplomacies.some(
      (r) => r.state === 'WAR' && ((r.nationA === a && r.nationB === d) || (r.nationA === d && r.nationB === a)),
    )
  )
    return '휴전이나 동맹으로 교전 종료';
  if (
    b.units.some((u) =>
      [u.commanderId, u.ownerId].some(
        (id) =>
          id !== null &&
          (!view.generals[id] ||
            view.generals[id]!.removedAt !== undefined ||
            view.generals[id]!.nationId !== b.sides[u.side].nationId),
      ),
    )
  )
    return '참가 장수가 죽거나 하야하거나 소속을 바꿈';
  return null;
}
const NATION_FALL = '참가 국가 멸망';
/** 전적과 전공에 세지 않는 전투다. 스스로 취소됐거나, 다른 전투로 참가 국가가 멸망해 함께 끝난 것이다. */
export const isVoidedBattle = (before: WorldView, old: DeepReadonly<BattleState>, settled: DeepReadonly<BattleState>) =>
  battleCancellation(before, old) !== null || settled.reason === NATION_FALL;
// 총대장끼리 겨뤄 이겼으면 전공 기록(reputationBattleEvents)과 같은 조건으로 승리를 센다.
function countVictory(state: WorldState, b: BattleState) {
  if (!b.result || battleCancellation(state, b)) return;
  const winner = b.sides[b.result].commanderId;
  const loser = b.sides[b.result === 'attack' ? 'defend' : 'attack'].commanderId;
  if (winner !== null && loser !== null && state.generals[winner]) addBattleWin(state.generals[winner]!);
}

export function settleTacticalBattle(state: WorldState, b: BattleState, tick = b.tick, cancelled = false) {
  if (b.settled) return;
  if (b.phase !== 'ended') throw Error('끝나지 않은 전투입니다.');
  if (!cancelled) countVictory(state, b);
  const loot = settleBattleItems(state, b);
  if (loot.length)
    recordBattleFrame(
      b,
      loot.map((text) => ({ kind: 'end', text })),
    );
  const injuries = new Map<number, number>();
  for (const u of b.units)
    if (u.commanderId !== null) injuries.set(u.commanderId, Math.max(injuries.get(u.commanderId) ?? 0, u.injury));
  const healed = new Set(b.units.filter((u) => u.healed).map((u) => u.commanderId));
  for (const [id, injury] of injuries) {
    const general = state.generals[id];
    if (general && general.removedAt === undefined)
      general.injury = healed.has(id)
        ? Math.min(80, injury)
        : Math.max(general.injury, Math.min(80, general.injury + injury));
  }
  for (const u of b.units) {
    if (u.sourceId !== null) {
      const row = state.campaign!.units.find((v) => v.id === u.sourceId);
      if (!row) continue;
      row.troops = Math.max(0, row.troops - (u.troopsMax - u.troops));
      if (row.supply && u.sp !== null) row.supply.remaining = u.sp;
    } else {
      const row = state.cityResources?.cities[String(b.targetCityKey)]?.garrison.find((v) => v.crewType === u.crewType);
      if (row) row.troops = Math.max(0, row.troops - (u.troopsMax - u.troops));
    }
  }
  const city = state.cities[b.targetCityKey]!;
  const disband = (cityKey: number) => {
    if (!state.cityResources) return;
    const ended = disbandCityGarrison(state, cityKey);
    state.cityResources = ended.state.cityResources!;
    state.cities[cityKey]!.population = ended.state.cities[cityKey]!.population;
  };
  if (b.siege) {
    const damage = b.siege.defenseMax - b.siege.defense;
    city.wall = Math.max(0, city.wall - damage);
    // 원작 도시 공격은 수비와 성벽을 함께 깎는다. 체력으로 쓰는 쪽이 온전히, 다른 쪽이 절반 줄어든다.
    city.defence = Math.max(0, city.defence - Math.round(damage / 2));
  }
  // 즉시 해결하는 출병처럼 깎인 성벽을 보고 공성 기여를 적는다.
  settleBattleGrowth(state, b);
  for (const side of ['attack', 'defend'] as const)
    for (const owner of b.sides[side].riceOwners) {
      if (owner.kind === 'general') {
        const general = state.generals[owner.id];
        if (general && general.removedAt === undefined) general.rice += owner.remaining;
      } else {
        const resource = state.cityResources?.cities[String(owner.id)];
        if (resource) resource.rice += owner.remaining;
      }
      owner.remaining = 0;
    }
  const attackingNation = b.sides.attack.nationId,
    defendingNation = b.sides.defend.nationId;
  if (
    b.result === 'attack' &&
    attackingNation !== null &&
    state.nations[attackingNation] &&
    city.nationId === defendingNation
  ) {
    // 공성 기여가 가장 큰 국가가 도시를 받는다. 양도 기록은 tacticalBattleReports가 남긴다.
    city.nationId = settleCityConflict(state, city, attackingNation, []);
    restoreFortification(city);
    damageDomestic(city);
    city.trust = Math.max(0, city.trust - BALANCE.CAPTURE_TRUST_LOSS);
    captureCounties(state, city.cityKey);
    disband(city.cityKey);
    for (const u of b.units.filter((u) => u.side === 'attack' && u.troops > 0 && city.nationId === attackingNation))
      for (const id of new Set([u.ownerId, u.commanderId]))
        if (id !== null && state.generals[id]) relocateGeneral(state.generals[id]!, city.cityKey);
    if (defendingNation !== null && state.nations[defendingNation]) {
      const left = Object.values(state.cities)
        .filter((c) => c.nationId === defendingNation && c.kind !== 'PASS' && c.kind !== 'FIELD')
        .sort((a, c) => c.population - a.population || a.cityKey - c.cityKey);
      if (!left.length) {
        for (const other of state.campaign!.tactical!.battles.filter(
          (v) =>
            v.id !== b.id &&
            !v.settled &&
            (v.sides.attack.nationId === defendingNation || v.sides.defend.nationId === defendingNation),
        )) {
          other.phase = 'ended';
          other.result = 'defend';
          other.reason = NATION_FALL;
          recordBattleFrame(other, [{ kind: 'end', text: other.reason }]);
          settleTacticalBattle(state, other, tick, true);
        }
        for (const owned of Object.values(state.cities).filter((c) => c.nationId === defendingNation))
          disband(owned.cityKey);
        removeNation(state, defendingNation);
        applyLastNationRecruitmentLock(state, defendingNation, tick);
      } else if (state.nations[defendingNation]!.capitalCityKey === city.cityKey)
        state.nations[defendingNation]!.capitalCityKey = left[0]!.cityKey;
    }
    refreshSupply(state);
  }
  state.campaign!.units = state.campaign!.units.filter((u) => u.troops > 0);
  // 떠나온 도시에 남은 원정군은 원정을 끝낸다. 점령한 도시에 들어갔으면 그곳이 수도와 이어졌을 때만 끝낸다.
  const expedition = new Set(b.units.filter((u) => u.side === 'attack').map((u) => u.ownerId));
  endExpeditionAtHome(
    state,
    state.campaign!.units.filter((u) => expedition.has(u.ownerId)).map((u) => u.commanderId),
    false,
  );
  if (state.cityResources)
    for (const resource of Object.values(state.cityResources.cities))
      resource.garrison = resource.garrison.filter((u) => u.troops > 0);
  b.settled = true;
  b.revision++;
  state.campaign!.revision++;
}
export function restoreReservedMilitary(before: WorldView, after: WorldState) {
  for (const b of activeBattles(before)) {
    for (const u of b.units)
      if (u.sourceId !== null) {
        const old = before.campaign!.units.find((v) => v.id === u.sourceId),
          row = after.campaign?.units.find((v) => v.id === u.sourceId);
        if (old && row) {
          row.troops = old.troops;
          row.train = old.train;
          row.atmos = old.atmos;
          if (old.exempt === undefined) delete row.exempt;
          else row.exempt = old.exempt;
        }
      }
    const old = before.cityResources?.cities[String(b.targetCityKey)],
      next = after.cityResources?.cities[String(b.targetCityKey)];
    if (old && next)
      next.garrison = structuredClone(old.garrison) as NonNullable<
        WorldState['cityResources']
      >['cities'][string]['garrison'];
    if (after.cities[b.targetCityKey]) after.cities[b.targetCityKey]!.wall = before.cities[b.targetCityKey]!.wall;
  }
}
