// 확률, 부위 제한, 환불 순서의 출처: core2026 81e101ff(MIT, resources/NOTICE.md)의
// packages/logic/src/rewards/uniqueLottery.ts, app/game-engine/src/turn/{reservedTurnHandler,inheritanceActionService}.ts.
import { rngFor } from '@opensamguk/shared';
import { uniqueLimit } from '../auction/unique';
import { heldUniques, uniqueItems, uniqueTaken, type UniqueItem } from '../auction/uniqueSale';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { number, objectOf, subject } from '../contest/text';
import { lineageAlive } from '../lineage/eligibility';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { affairEffects, editEvents, nationTitle, type AffairEffects } from './effects';

export const UNIQUE_LOTTERY = {
  /** 무작위 유니크를 사는 값이다. */
  buyPoints: 3000,
  /** 산 유니크를 반드시 주기 시작하는 달이다. 그 전에는 보통 확률로 추첨하고 구입은 남는다. */
  buyFromMonth: 4,
  maxChance: 0.25,
  /** 빈 땅에서 시작하는 시나리오는 확률이 3분의 1이다. */
  classicDivisor: 3,
} as const;
export type UniqueSource = '아이템' | '설문조사' | '랜덤 임관' | '건국';

/** 실행을 마치면 유니크를 추첨하는 장수 명령이다. 휴식, 요양, 하야, 해산, 계략에는 없다. */
const COMMANDS: ReadonlySet<string> = new Set([
  ...['farm', 'commerce', 'security', 'defence', 'wall', 'settle', 'goodwill', 'research', 'procure', 'travel'],
  ...['conscript', 'recruit', 'train', 'morale', 'drill', 'convert_proficiency', 'troop_gather', 'attack'],
  ...['move', 'forced_march', 'return', 'trade_rice', 'equipment_trade', 'donate', 'gift', 'scout_talent'],
  ...['invite', 'join', 'join_general', 'join_random', 'uprising', 'found', 'retire'],
  ...['reset_domestic_trait', 'reset_war_trait'],
]);
const sourceOf = (commandKey: string): UniqueSource =>
  commandKey === 'found' ? '건국' : commandKey === 'join_random' ? '랜덤 임관' : '아이템';

export type UniqueDraw = { status: 'NO_SLOT' | 'NO_SUPPLY' | 'FAILED' } | { status: 'ACQUIRED'; item: UniqueItem };

export const humanCount = (world: WorldView): number =>
  Object.values(world.generals).filter((row) => row.userId !== null && lineageAlive(world, row.id)).length;
export const uniqueSlots = (world: WorldView): string[] => [...new Set(uniqueItems(world).map((item) => item.slot))];
/** 한 번 굴릴 때의 처음 확률이다. 굴릴 때마다 10의 네제곱근을 곱한다. */
export function uniqueChance(people: number, slots: number, source: UniqueSource, classic: boolean): number {
  if (source === '건국') return 1;
  const base = people * slots;
  const divisor =
    source === '설문조사'
      ? (base * 0.7) / 3
      : source === '랜덤 임관'
        ? base / 10 / 2
        : base * (classic ? UNIQUE_LOTTERY.classicDivisor : 1);
  return Math.min(UNIQUE_LOTTERY.maxChance, 1 / divisor) / Math.sqrt(7);
}

/** 유니크 하나를 추첨한다. 상태는 바꾸지 않는다. */
export function drawUnique(
  world: WorldView,
  generalId: number,
  tick: number,
  source: UniqueSource,
  scope: readonly (string | number)[],
  bought = false,
): UniqueDraw {
  const slots = uniqueSlots(world);
  const held = heldUniques(world, generalId);
  const free = slots.length - Object.keys(held).length;
  const years = toGameDate(world.startYear, tick).year - world.startYear;
  if (Math.min(slots.length, uniqueLimit(years)) - Object.keys(held).length <= 0 || free <= 0)
    return { status: 'NO_SLOT' };
  const people = humanCount(world);
  if (!people) return { status: 'FAILED' };
  const rng = rngFor(world.events!.seed, ...scope);
  let chance = bought ? 1 : uniqueChance(people, slots.length, source, world.events!.config.classic);
  let won = false;
  for (let roll = 0; roll < free && !won; roll++) {
    won = rng.next() < chance;
    chance *= 10 ** (1 / 4);
  }
  if (!won) return { status: 'FAILED' };
  const selling = new Set(world.contest?.auction.unique.map((row) => row.itemKey));
  const items = uniqueItems(world).filter(
    (item) => held[item.slot] === undefined && !selling.has(item.key) && !uniqueTaken(world, item),
  );
  // 이 월드의 명품은 하나씩이라 남은 수량의 무게가 모두 같다.
  return items.length ? { status: 'ACQUIRED', item: rng.pick(items) } : { status: 'NO_SUPPLY' };
}

export function equipUnique(state: WorldState, generalId: number, item: UniqueItem): void {
  const equipment = state.equipment!;
  state.equipment = {
    ...equipment,
    generals: {
      ...equipment.generals,
      [generalId]: {
        ...equipment.generals[generalId],
        ...(item.slot === 'tool' ? { tool: { key: item.key, charges: item.charges } } : { [item.slot]: item.key }),
      },
    },
  };
}
export function announceUnique(
  state: WorldView,
  generalId: number,
  item: UniqueItem,
  source: UniqueSource,
  effects: AffairEffects,
): void {
  const general = state.generals[generalId]!;
  effects.logs.push({ generalId, text: `${objectOf(item.name)} 얻었습니다!` });
  effects.news.push(
    `【${source}】${nationTitle(state, general.nationId)}의 ${subject(general.name)} ${objectOf(item.name)} 얻었습니다!`,
  );
}

const refund = (
  state: WorldView,
  { generalId, userId }: { generalId: number; userId: string },
  reason: string,
  effects: AffairEffects,
): void => {
  const text = `${reason} ${number(UNIQUE_LOTTERY.buyPoints)} 포인트를 돌려받음.`;
  effects.heritage.push({
    userId,
    kind: 'UNIQUE_REFUND',
    delta: UNIQUE_LOTTERY.buyPoints,
    key: `unique-refund:${generalId}`,
    text,
  });
  // 주인이 바뀐 장수의 기록에는 남이 돌려받은 일을 적지 않는다.
  if ([null, undefined, userId].includes(state.generals[generalId]?.userId)) effects.logs.push({ generalId, text });
};
/** 옛 주인이 산 몫이면 옛 주인에게 돌려주고 지운다. 새 주인은 산 것이 아니다. */
export function refundFormerOwner(state: WorldState, generalId: number, effects: AffairEffects): void {
  const order = state.events?.uniqueOrders.find((row) => row.generalId === generalId);
  if (!order || order.userId === state.generals[generalId]?.userId) return;
  const events = editEvents(state);
  events.uniqueOrders = events.uniqueOrders.filter((row) => row.generalId !== generalId);
  refund(state, order, '유니크를 산 뒤 장수의 주인이 바뀌어', effects);
}

/** 장수 명령을 마친 뒤에 추첨한다. 무작위 유니크를 산 장수는 이때 물건이나 포인트를 받는다. */
export function drawAfterCommand(
  state: WorldState,
  generalId: number,
  commandKey: string,
  tick: number,
  effects: AffairEffects,
): void {
  if (!state.events || !state.equipment || !COMMANDS.has(commandKey)) return;
  const general = state.generals[generalId];
  if (!general?.userId || !lineageAlive(state, generalId)) return;
  // 두 턴 명령은 준비한 턴에 추첨하지 않는다.
  if (state.nationStrategy?.basic?.generals[String(generalId)]?.prepare?.commandKey === commandKey) return;
  refundFormerOwner(state, generalId, effects);
  const order = state.events.uniqueOrders.find((row) => row.generalId === generalId);
  const bought = order !== undefined && Math.floor(tick / TICKS_PER_MONTH) >= UNIQUE_LOTTERY.buyFromMonth;
  const source = sourceOf(commandKey);
  const drawn = drawUnique(state, generalId, tick, source, ['unique', tick, generalId, commandKey], bought);
  if (drawn.status === 'ACQUIRED') {
    equipUnique(state, generalId, drawn.item);
    announceUnique(state, generalId, drawn.item, source, effects);
  }
  if (!order || drawn.status === 'FAILED' || (drawn.status === 'ACQUIRED' && !bought)) return;
  const events = editEvents(state);
  events.uniqueOrders = events.uniqueOrders.filter((row) => row.generalId !== generalId);
  if (drawn.status !== 'ACQUIRED')
    refund(state, order, drawn.status === 'NO_SLOT' ? '유니크를 둘 자리가 없어' : '얻을 유니크가 없어', effects);
}

/** 떠난 장수가 산 몫이 남았는지 본다. */
export const strandedOrders = (world: WorldView) =>
  (world.events?.uniqueOrders ?? []).filter(
    (row) => world.generals[row.generalId]?.userId !== row.userId || !lineageAlive(world, row.generalId),
  );
/** 떠난 장수의 몫을, all이면 남은 모든 몫을 돌려준다. */
export function refundOrders(state: WorldState, effects: AffairEffects, all = false): void {
  const rows = all ? [...(state.events?.uniqueOrders ?? [])] : strandedOrders(state);
  if (!rows.length) return;
  const events = editEvents(state);
  events.uniqueOrders = events.uniqueOrders.filter((row) => !rows.some((gone) => gone.generalId === row.generalId));
  for (const row of rows) refund(state, row, all ? '월드가 끝나' : '유니크를 산 장수가 떠나', effects);
}
/** 월드를 끝낼 때 아직 못 받은 유니크 값을 돌려준다. 할 일이 없으면 null이다. */
export function closeAffairs(world: WorldView): { state: WorldState; effects: AffairEffects } | null {
  if (!world.events?.uniqueOrders.length) return null;
  const state = cloneWorld(world);
  const effects = affairEffects();
  refundOrders(state, effects, true);
  return { state, effects };
}
