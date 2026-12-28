// 여는 조건, 입찰, 낙찰 순서와 거절 글의 출처: core2026 81e101ff(MIT, resources/NOTICE.md)의
// app/game-engine/src/auction/{opener,bidder,finalizer}.ts. 물건은 이 월드의 명품 장비와 명품 도구다.
import { TICKS_PER_MONTH } from '../clock/constants';
import type { ContestEffects, HeritageMove } from '../contest/effects';
import { isPayee, payeeOf } from '../contest/purse';
import type { UniqueAuctionRecord } from '../contest/records';
import type { UniqueAuction, UniqueBid } from '../contest/state';
import { number, objectOf, quoted, subject } from '../contest/text';
import { availableRareEquipmentTools, rareEquipmentCatalog } from '../equipment/config';
import { lineageYear } from '../lineage/eligibility';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import { delayUniqueClose, extendAuctionClose, uniqueLimit, uniqueSchedule } from './unique';

export type UniqueItem = ReturnType<typeof uniqueItems>[number];
/** 경매로 구할 수 있는 물건이다. 장비 기능이 없는 월드에서는 비어 있다. */
export function uniqueItems(world: WorldView) {
  const config = world.equipment?.config;
  return config ? [...rareEquipmentCatalog(config), ...availableRareEquipmentTools(config)] : [];
}
export const uniqueItem = (world: WorldView, key: string): UniqueItem | undefined =>
  uniqueItems(world).find((item) => item.key === key);
export const uniqueTitle = (name: string): string => `${name} 경매`;

/** 장수가 부위마다 든 명품의 번호다. 상점 장비는 세지 않는다. */
export function heldUniques(world: WorldView, generalId: number): Partial<Record<UniqueItem['slot'], string>> {
  const slots = world.equipment?.generals[generalId];
  if (!slots) return {};
  const held: Partial<Record<UniqueItem['slot'], string>> = {};
  for (const { slot, key } of uniqueItems(world))
    if ((slot === 'tool' ? slots.tool?.key : slots[slot]) === key) held[slot] = key;
  return held;
}
/** 물건은 세상에 하나씩이다. 누가 들고 있으면 더 얻을 수 없다. */
export const uniqueTaken = (world: WorldView, item: UniqueItem): boolean =>
  Object.values(world.equipment?.generals ?? {}).some(
    (slots) => (item.slot === 'tool' ? slots.tool?.key : slots[item.slot]) === item.key,
  );

export const leadingBid = (row: DeepReadonly<UniqueAuction>): DeepReadonly<UniqueBid> => row.bids[row.bids.length - 1]!;

/** 새 경매를 만든다. 연 사람이 첫 입찰자가 되어 부른 포인트를 바로 낸다. */
export function openUniqueAuction(
  id: number,
  item: UniqueItem,
  bid: UniqueBid,
  effects: ContestEffects,
): UniqueAuction {
  effects.heritage.push(bidMove(id, item.name, bid.userId, -bid.amount));
  effects.news.push({
    kind: 'auction',
    text: `【보물수배】누군가가 ${quoted(item.name)}는 보물을 구한다는 소문이 들려옵니다.`,
  });
  return {
    id,
    itemKey: item.key,
    hostId: bid.generalId,
    startBid: bid.amount,
    openedTick: bid.tick,
    ...uniqueSchedule(bid.tick),
    bids: [bid],
  };
}
const bidMove = (id: number, name: string, userId: string, delta: number): HeritageMove => ({
  userId,
  kind: delta < 0 ? 'AUCTION_BID' : 'AUCTION_REFUND',
  delta,
  key: `${delta < 0 ? 'unique-bid' : 'unique-refund'}:${id}`,
  text:
    delta < 0
      ? `유니크 ${uniqueTitle(name)}에 ${number(-delta)} 포인트를 입찰`
      : `유니크 ${uniqueTitle(name)}에 건 ${number(delta)} 포인트를 돌려받음`,
});

/** 앞선 1순위의 포인트를 모두 돌려준다. 스스로 올리면 차액만 나간다. */
export function placeUniqueBid(
  world: WorldView,
  row: UniqueAuction,
  item: UniqueItem,
  bid: UniqueBid,
  effects: ContestEffects,
): void {
  const last = leadingBid(row);
  const mine = last.userId === bid.userId;
  effects.heritage.push(bidMove(row.id, item.name, bid.userId, (mine ? last.amount : 0) - bid.amount));
  if (!mine) {
    refund(world, row, item, effects);
    const loser = payeeOf(world, last.generalId);
    if (loser !== null)
      effects.logs.push({
        generalId: loser,
        text: `${row.id}번 ${uniqueTitle(item.name)}에 더 높은 값이 나왔습니다.`,
      });
  }
  row.bids.push(bid);
  row.closesTick = extendAuctionClose(bid.tick, row.closesTick, row.latestClosesTick);
}
const refund = (world: WorldView, row: DeepReadonly<UniqueAuction>, item: UniqueItem, effects: ContestEffects) => {
  const { userId, amount } = leadingBid(row);
  effects.heritage.push(bidMove(row.id, item.name, userId, amount));
};

const record = (
  row: DeepReadonly<UniqueAuction>,
  item: UniqueItem,
  closedTick: number,
  winner: UniqueAuctionRecord['winner'],
): UniqueAuctionRecord => ({
  kind: 'unique',
  number: row.id,
  item: { key: item.key, name: item.name, slot: item.slot },
  closedTick,
  outcome: winner ? 'sold' : 'cancelled',
  winner,
  auction: structuredClone(row) as UniqueAuction,
});

/** 1순위의 포인트를 돌려주고 끝낸다. 1순위가 떠났거나 월드가 끝났을 때 쓴다. */
export function cancelUniqueAuction(world: WorldView, row: UniqueAuction, tick: number, effects: ContestEffects): void {
  const item = uniqueItem(world, row.itemKey)!;
  refund(world, row, item, effects);
  effects.records.push(record(row, item, tick, null));
  const bidder = payeeOf(world, leadingBid(row).generalId);
  if (bidder !== null)
    effects.logs.push({ generalId: bidder, text: `${row.id}번 ${uniqueTitle(item.name)}가 취소되었습니다.` });
}

/** 마감이 지난 경매 하나를 닫는다. 아직 넘길 수 없어 마감을 미뤘으면 true다. */
export function closeUniqueAuction(state: WorldState, row: UniqueAuction, effects: ContestEffects): boolean {
  const bid = leadingBid(row);
  const delay = (reason: Parameters<typeof delayUniqueClose>[1]) => {
    Object.assign(row, delayUniqueClose(row.closesTick, reason));
    return true;
  };
  if (bid.extend && row.extensions > 0) {
    row.extensions--;
    return delay('request');
  }
  const item = uniqueItem(state, row.itemKey)!;
  const winnerId = payeeOf(state, bid.generalId);
  if (winnerId === null || state.generals[winnerId]!.userId !== bid.userId) {
    cancelUniqueAuction(state, row, row.closesTick, effects);
    return false;
  }
  const tell = (text: string) => effects.logs.push({ generalId: winnerId, text });
  if (uniqueTaken(state, item)) {
    tell('그 유니크는 이미 모두 주인이 있습니다.');
    return delay('supply');
  }
  const held = heldUniques(state, winnerId);
  // 보유 제한으로 미룬 경매는 연 사람이 1순위가 아니면 상인의 것이 된다.
  const hold = (reason: 'limit' | 'slot', news: string, text: string) => {
    if (!isPayee(state, row.hostId, winnerId)) row.hostId = null;
    effects.news.push({ kind: 'auction', text: `유니크 경매 ${row.id}번이 ${news}으로 연장되었습니다.` });
    tell(text);
    return delay(reason);
  };
  if (Object.keys(held).length >= uniqueLimit(lineageYear(state, row.closesTick) - state.startYear))
    return hold('limit', '전체 보유 제한', '가질 수 있는 유니크 수를 채웠습니다. 경매 마감이 미뤄집니다.');
  if (held[item.slot] !== undefined) return hold('slot', '보유 제한', '같은 부위에 이미 다른 유니크가 있습니다.');

  const equipment = state.equipment!;
  equipment.generals[winnerId] = {
    ...equipment.generals[winnerId],
    ...(item.slot === 'tool' ? { tool: { key: item.key, charges: item.charges } } : { [item.slot]: item.key }),
  };
  const winner = state.generals[winnerId]!;
  const nation = winner.nationId === null ? '재야' : state.nations[winner.nationId]!.name;
  effects.records.push(record(row, item, row.closesTick, { id: winnerId, name: winner.name }));
  tell(
    `${objectOf(item.name)} 얻었습니다! 유니크 ${uniqueTitle(item.name)}에 ${number(bid.amount)} 포인트를 썼습니다.`,
  );
  effects.news.push({
    kind: 'auction',
    text: `【보물수배】${nation}의 ${subject(winner.name)} ${objectOf(item.name)} 얻었습니다!`,
  });
  return false;
}

/** 이 입찰로 낙찰받을 장수인지 본다. 계승했으면 후계자이고, 장수의 주인이 바뀌었으면 아무도 아니다. */
const wins = (world: WorldView, bid: DeepReadonly<UniqueBid>, generalId: number): boolean =>
  isPayee(world, bid.generalId, generalId) && world.generals[generalId]!.userId === bid.userId;
/** 지금 1순위인 다른 경매 가운데 같은 부위가 있는지 본다. */
export const leadingSameSlot = (world: WorldView, generalId: number, item: UniqueItem, exceptId?: number): boolean =>
  world.contest!.auction.unique.some(
    (row) =>
      row.id !== exceptId &&
      wins(world, leadingBid(row), generalId) &&
      uniqueItem(world, row.itemKey)?.slot === item.slot,
  );
/** 저장 범위를 넘지 않도록 남겨 두는 여유다. 가장 길게 미루는 24턴과 최대 지연을 더한 값이다. */
export const UNIQUE_CLOSE_ROOM = 2 * uniqueSchedule(0).latestClosesTick + TICKS_PER_MONTH;
