// core2026 81e101f app/game-engine/src/turn/ai/generalAi/general/politicsActions.ts의 거병, 건국, 방랑군 이동, 해산,
// 국가 선택을 우리 월드에 맞춰 옮겼다. MIT (c) 2025 devsam. resources/NOTICE.md.
import type { Rng } from '@opensamguk/shared';
import { BALANCE } from '../balance';
import { NATION_COLORS } from '../basicCommands/nationName';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { commandRegistry } from '../commands/registry';
import type { DeepReadonly, WorldView } from '../model/world';
import { foundableCity, FOUNDING, inOpening, isUprising } from '../nationLifecycle/founding';
import { isWandering } from '../nationLifecycle/state';
import { JOIN_OPENING, presentMembers } from '../personnel/joining';
import { nationPhilosophyNames } from '../personnel/nationPhilosophy';
import type { InitialGeneral } from '../world/bootstrap';
import type { NpcCandidate, NpcContext } from './index';

type General = DeepReadonly<InitialGeneral>;
type Choice = Pick<NpcCandidate, 'key' | 'args' | 'reason'>;

export const NPC_FOUNDING = {
  uprisingChance: 0.0075,
  otherCityChance: 0.5,
  uprisingRange: 3,
  moveRange: 4,
  // 원작의 NPC 능력치 최대 75와 수뇌 최소 70.
  statLimit: 145,
  joinChance: 0.3,
  lateJoinChance: 0.5,
  moveChance: 0.2,
  searchChance: 0.2,
  /** 어느 나라에도 들어가지 않는 장수의 상성. */
  loner: 999,
} as const;

interface Nearby {
  cityKey: number;
  distance: number;
  /** 그 도시로 가는 첫 칸. 지금 도시면 null이다. */
  first: number | null;
}
/** 가까운 순서로 본 도시와 거리. 같은 거리면 번호가 작은 길이 먼저다. */
function nearbyCities(view: WorldView, from: number, range: number, open: (cityKey: number) => boolean): Nearby[] {
  const seen = new Set([from]),
    result: Nearby[] = [{ cityKey: from, distance: 0, first: null }];
  for (let i = 0; i < result.length; i++) {
    const { cityKey, distance, first } = result[i]!;
    if (distance === range) continue;
    for (const key of [...(view.cities[cityKey]?.connections ?? [])].sort((a, b) => a - b)) {
      if (seen.has(key) || !view.cities[key] || !open(key)) continue;
      seen.add(key);
      result.push({ cityKey: key, distance: distance + 1, first: first ?? key });
    }
  }
  return result;
}

/** 빈 도시에 머무는 다른 방랑군 군주. 그 도시는 이미 임자가 있는 것으로 본다. */
const rulerCities = (view: WorldView, except: number) =>
  new Set(
    Object.values(view.generals)
      .filter((row) => row.id !== except && row.officerLevel === BALANCE.RULER_LEVEL && isWandering(view, row.nationId))
      .map((row) => row.cityKey),
  );

function wantsUprising(view: WorldView, general: General, rng: Rng, tick: number): boolean {
  if (!view.nationLifecycle || !inOpening(view, tick)) return false;
  const years = toGameDate(view.startYear, tick).year - view.startYear;
  // 원작과 확률은 같고, 드문 조건을 먼저 보아 지도를 덜 훑는다.
  if (rng.next() >= NPC_FOUNDING.uprisingChance * Math.min(3, Math.max(1, 3 - years))) return false;
  if ((rng.next() * NPC_FOUNDING.statLimit) / 2 >= (general.leadership + general.strength + general.intel) / 3)
    return false;
  if (!FOUNDING.cityLevels.includes(view.cities[general.cityKey]!.level) && rng.next() < NPC_FOUNDING.otherCityChance)
    return false;
  const taken = rulerCities(view, general.id);
  return nearbyCities(view, general.cityKey, NPC_FOUNDING.uprisingRange, () => true).some(
    ({ cityKey, distance }) =>
      !taken.has(cityKey) &&
      foundableCity(view, cityKey) &&
      (distance < NPC_FOUNDING.uprisingRange || rng.next() >= 0.5),
  );
}

function wantsJoin(view: WorldView, rng: Rng, tick: number): boolean {
  if (!inOpening(view, tick)) return rng.next() < NPC_FOUNDING.lateJoinChance;
  const nations = Object.values(view.nations),
    open = nations.filter((nation) => presentMembers(view, nation.id, tick) < JOIN_OPENING.members).length;
  if (!open) return false;
  // 나라와 빈자리가 많을수록 덜 망설인다.
  return rng.next() >= (1 / (nations.length + 1) / open ** 3) ** (1 / 4);
}

/** 원작과 달리 우리 이동은 남의 나라 도시로 들어가지 못해 빈 도시만 지난다. */
const isOpen = (view: WorldView) => (cityKey: number) => view.cities[cityKey]!.nationId === null;

function wandererMove(view: WorldView, general: General): Choice | null {
  const taken = rulerCities(view, general.id);
  const target = nearbyCities(view, general.cityKey, NPC_FOUNDING.moveRange, isOpen(view)).find(
    ({ cityKey }) => !taken.has(cityKey) && foundableCity(view, cityKey),
  );
  return target && target.first !== null
    ? { key: 'move', args: { cityKey: target.first }, reason: '나라를 세울 빈 도시를 찾아 옮긴다.' }
    : null;
}

/** 재야 NPC와 방랑군을 이끄는 NPC가 자기 차례에 할 일. 해당하지 않으면 undefined다. */
export function chooseFoundingTurn(
  view: WorldView,
  general: General,
  rng: Rng,
  context: NpcContext,
): NpcCandidate | null | undefined {
  const tick = context.tick ?? 0;
  const usable = (choice: Choice | null): NpcCandidate | null => {
    if (!choice) return null;
    const command = context.resolver ? context.resolver.get(choice.key) : commandRegistry.get(choice.key);
    const parsed = command?.args.safeParse(choice.args);
    const actor = {
      generalId: general.id,
      tick,
      unitSet: context.unitSet,
      target: 'general' as const,
      worldSeed: context.worldSeed,
    };
    return parsed?.success && !command!.check(view, actor, parsed.data) ? { ...choice, score: 100 } : null;
  };
  if (general.nationId === null) {
    if (wantsUprising(view, general, rng, tick)) {
      const uprising = usable({ key: 'uprising', args: {}, reason: '가까운 빈 도시에 자기 나라를 세우려 한다.' });
      if (uprising) return uprising;
    }
    if (rng.next() < NPC_FOUNDING.joinChance) {
      const join =
        general.affinity !== NPC_FOUNDING.loner && wantsJoin(view, rng, tick)
          ? usable({ key: 'join_random', args: {}, reason: '재야 장수는 국가에 임관한다.' })
          : null;
      if (join) return join;
    } else if (rng.next() < NPC_FOUNDING.moveChance) {
      const neighbors = view.cities[general.cityKey]!.connections.filter(isOpen(view));
      const move = neighbors.length
        ? usable({ key: 'move', args: { cityKey: rng.pick(neighbors) }, reason: '이웃 도시로 옮겨 앞날을 살핀다.' })
        : null;
      if (move) return move;
    }
    const search =
      rng.next() < NPC_FOUNDING.searchChance
        ? usable({ key: 'scout_talent', args: {}, reason: '숨은 인재를 찾는다.' })
        : null;
    return search ?? usable({ key: 'travel', args: {}, reason: '달리 할 일이 없으면 세상을 둘러본다.' });
  }
  if (general.officerLevel !== BALANCE.RULER_LEVEL || !isWandering(view, general.nationId)) return undefined;
  if (!isUprising(view, general.nationId))
    return (
      usable({ key: 'resettle', args: {}, reason: '빈 도시에 다시 자리를 잡는다.' }) ??
      usable(wandererMove(view, general)) ??
      undefined
    );
  const settled = tick >= 2 * TICKS_PER_MONTH;
  const found = settled
    ? usable({
        key: 'found',
        args: {
          name: view.nations[general.nationId]!.name,
          color: rng.pick(NATION_COLORS),
          philosophy: rng.pick(nationPhilosophyNames()),
        },
        reason: '사람이 모여 나라를 세운다.',
      })
    : null;
  return (
    found ??
    usable(wandererMove(view, general)) ??
    (settled ? usable({ key: 'disband', args: {}, reason: '사람이 모이지 않아 방랑군을 해산한다.' }) : null) ??
    undefined
  );
}
