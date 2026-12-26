// 규칙의 출처: core2026 81e101ff(MIT, resources/NOTICE.md)의 app/game-engine/src/auction/{opener,bidder,finalizer,neutralRegistrar}.ts,
// packages/logic/src/auction/neutral.ts.
import { rngFor, type Rng } from '@opensamguk/shared';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { ContestEffects } from '../contest/effects';
import { credit } from '../contest/purse';
import type { AuctionRecord } from '../contest/records';
import type { AuctionKindKey, ContestState, OpenAuction } from '../contest/state';
import { RESOURCE_NAMES, number, subject, type Resource } from '../contest/text';
import type { DeepReadonly, WorldState } from '../model/world';
import { extendAuctionClose } from './unique';

export const auctionLot = (kind: AuctionKindKey): Resource => (kind === 'buyRice' ? 'rice' : 'gold');
export const auctionPay = (kind: AuctionKindKey): Resource => (kind === 'buyRice' ? 'gold' : 'rice');
export const auctionTitle = (row: { kind: AuctionKindKey; amount: number }): string =>
  `${RESOURCE_NAMES[auctionLot(row.kind)]} ${number(row.amount)} 경매`;

/** 지금 낼 수 있는 가장 낮은 값이다. 즉시 거래가까지 찼으면 null이다. */
export function nextAuctionBid(row: DeepReadonly<OpenAuction>): number | null {
  if (!row.highest) return row.startBid;
  return row.highest.amount >= row.finishBid ? null : row.highest.amount + 1;
}

/** 입찰을 받는다. 앞선 최고 입찰자의 돈을 먼저 돌려주므로 스스로 값을 올리면 차액만 나간다. */
export function placeAuctionBid(
  state: WorldState,
  row: OpenAuction,
  bidderId: number,
  amount: number,
  tick: number,
  effects: ContestEffects,
): void {
  const pay = auctionPay(row.kind);
  if (row.highest) {
    const refunded = credit(state, row.highest.generalId, { [pay]: row.highest.amount });
    if (refunded !== null && row.highest.generalId !== bidderId)
      effects.logs.push({
        generalId: refunded,
        text: `${row.id}번 ${auctionTitle(row)}에 더 높은 값이 나왔습니다.`,
      });
  }
  const bidder = state.generals[bidderId]!;
  bidder[pay] -= amount;
  row.highest = { generalId: bidderId, name: bidder.name, amount, tick };
  // 즉시 거래가를 부르면 한 턴 뒤에 닫는다.
  row.closesTick = amount === row.finishBid ? tick + TICKS_PER_MONTH : extendAuctionClose(tick, row.closesTick, null);
}

const record = (
  row: OpenAuction,
  closedTick: number,
  rest: Pick<AuctionRecord, 'outcome' | 'lotTo' | 'payTo'>,
): AuctionRecord => ({
  kind: 'auction',
  number: row.id,
  auction: row.kind,
  openedTick: row.openedTick,
  closedTick,
  host: row.host,
  amount: row.amount,
  winner: row.highest ? { id: row.highest.generalId, name: row.highest.name } : null,
  price: row.highest?.amount ?? null,
  ...rest,
});

/** 마감이 지난 경매 하나를 닫는다. */
export function finalizeAuction(state: WorldState, row: OpenAuction, effects: ContestEffects): void {
  const lot = auctionLot(row.kind);
  const pay = auctionPay(row.kind);
  const lotText = `${RESOURCE_NAMES[lot]} ${number(row.amount)}`;
  const { host, highest } = row;
  if (!highest) {
    const lotTo = host ? credit(state, host.id, { [lot]: row.amount }) : null;
    effects.records.push(record(row, row.closesTick, { outcome: 'unsold', lotTo, payTo: null }));
    if (!host) return;
    if (lotTo !== null)
      effects.logs.push({ generalId: lotTo, text: `경매에 입찰이 없어 ${lotText}을 돌려받았습니다.` });
    effects.news.push({ kind: 'auction', text: `경매 ${row.id}번이 유찰되었습니다.` });
    return;
  }
  const payTo = host ? credit(state, host.id, { [pay]: highest.amount }) : null;
  if (host && payTo === null) {
    // 주최자와 후계자가 모두 없으면 입찰금을 돌려주고 취소한다.
    cancelAuction(state, row, row.closesTick, effects);
    return;
  }
  const lotTo = credit(state, highest.generalId, { [lot]: row.amount });
  effects.records.push(record(row, row.closesTick, { outcome: 'sold', lotTo, payTo }));
  if (payTo !== null)
    effects.logs.push({
      generalId: payTo,
      text: `${row.id}번 경매가 성사되어 ${subject(host!.name)} ${lotText}을 팔았습니다.`,
    });
  if (lotTo !== null)
    effects.logs.push({ generalId: lotTo, text: `${row.id}번 경매에서 ${lotText}을 낙찰받았습니다.` });
  effects.news.push({ kind: 'auction', text: `경매 ${row.id}번 거래가 성사되었습니다.` });
}

/** 매물과 입찰금을 저마다 돌려준다. 주최자가 떠났거나 월드가 끝났을 때 쓴다. */
export function cancelAuction(state: WorldState, row: OpenAuction, tick: number, effects: ContestEffects): void {
  const lotTo = row.host ? credit(state, row.host.id, { [auctionLot(row.kind)]: row.amount }) : null;
  const payTo = row.highest
    ? credit(state, row.highest.generalId, { [auctionPay(row.kind)]: row.highest.amount })
    : null;
  effects.records.push(record(row, tick, { outcome: 'cancelled', lotTo, payTo }));
  for (const id of [lotTo, payTo])
    if (id !== null) effects.logs.push({ generalId: id, text: `${row.id}번 ${auctionTitle(row)}가 취소되었습니다.` });
}

export interface NeutralAuctionPlan {
  kind: AuctionKindKey;
  amount: number;
  startBid: number;
  finishBid: number;
  turns: number;
}
/** 상인이 이번 달에 열 매물을 정한다. counts는 지금까지 연 수라 많을수록 덜 열린다. */
export function planNeutralAuctions(
  config: DeepReadonly<ContestState>['config']['auction'],
  average: { gold: number; rice: number },
  counts: Readonly<Record<AuctionKindKey, number>>,
  rng: Rng,
): NeutralAuctionPlan[] {
  const { neutral } = config;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  const tens = (value: number) => Math.round(value / 10) * 10;
  const gold = clamp(average.gold, neutral.average.min, neutral.average.max);
  const rice = clamp(average.rice, neutral.average.min, neutral.average.max);
  const plans: NeutralAuctionPlan[] = [];
  for (const kind of ['buyRice', 'sellRice'] as const) {
    if (rng.next() >= 1 / (counts[kind] + neutral.chanceBase)) continue;
    const multiplier = rng.int(neutral.multiplier.min, neutral.multiplier.max);
    const amount = ((kind === 'buyRice' ? rice : gold) / neutral.divisor) * multiplier;
    const worth = ((kind === 'buyRice' ? gold * 0.9 : rice * 1.1) / neutral.divisor) * multiplier;
    const plan = {
      kind,
      amount: tens(amount),
      startBid: tens(clamp(worth, amount * 0.8, amount * 1.2)),
      finishBid: tens(amount * 2),
      turns: rng.int(neutral.turns.min, neutral.turns.max),
    };
    // 반올림한 값이 사람의 매물 규칙을 벗어나면 이번 달은 열지 않는다.
    if (resourceTermsDenied(config, plan) === null) plans.push(plan);
  }
  return plans;
}

export function openNeutralAuctions(state: WorldState, contest: ContestState, tick: number): void {
  const humans = Object.values(state.generals).filter(
    (general) => general.userId !== null && general.removedAt === undefined,
  );
  const average = (key: Resource) =>
    humans.length ? humans.reduce((sum, general) => sum + general[key], 0) / humans.length : 0;
  const { neutral } = contest.auction;
  for (const plan of planNeutralAuctions(
    contest.config.auction,
    { gold: average('gold'), rice: average('rice') },
    neutral,
    rngFor(contest.seed, 'auction-neutral', tick),
  )) {
    neutral[plan.kind]++;
    contest.auction.open.push({
      id: contest.auction.nextId++,
      kind: plan.kind,
      host: null,
      amount: plan.amount,
      startBid: plan.startBid,
      finishBid: plan.finishBid,
      openedTick: tick,
      closesTick: tick + plan.turns * TICKS_PER_MONTH,
      highest: null,
    });
  }
}

/** 매물 조건을 본다. 어긋나면 원작의 거절 글을 돌려준다. */
export function resourceTermsDenied(
  rules: DeepReadonly<ContestState>['config']['auction'],
  input: { amount: number; turns: number; startBid: number; finishBid: number },
): string | null {
  const { amount, turns, startBid, finishBid } = input;
  const outside = (value: number, row: { min: number; max: number }) => value < row.min || value > row.max;
  const percent = (value: number, row: { min: number; max: number }) =>
    value * 100 < amount * row.min || value * 100 > amount * row.max;
  if (outside(turns, rules.turns)) return `종료 기한은 ${rules.turns.min}~${rules.turns.max}턴이어야 합니다.`;
  if (outside(amount, rules.amount)) return `거래량은 ${rules.amount.min}~${rules.amount.max} 사이여야 합니다.`;
  if (percent(startBid, rules.startBidPercent))
    return `시작 거래가는 ${rules.startBidPercent.min}%~${rules.startBidPercent.max}% 사이여야 합니다.`;
  if (percent(finishBid, rules.finishBidPercent))
    return `즉시 거래가는 ${rules.finishBidPercent.min}%~${rules.finishBidPercent.max}% 사이여야 합니다.`;
  if (finishBid * 100 < startBid * rules.finishOverStartPercent)
    return `즉시 거래가는 시작 거래가의 ${rules.finishOverStartPercent}% 이상이어야 합니다.`;
  return null;
}

/** 지난 경매를 한 줄로 적는다. */
export function auctionRecordText(row: DeepReadonly<AuctionRecord>): string {
  const lot = `${RESOURCE_NAMES[auctionLot(row.auction)]} ${number(row.amount)}`;
  const host = row.host?.name ?? '상인';
  if (row.outcome === 'sold')
    return `${row.number}번 경매 성사: ${subject(host)} ${lot}을 팔고 ${subject(row.winner!.name)} ${RESOURCE_NAMES[auctionPay(row.auction)]} ${number(row.price!)}에 샀습니다.`;
  return row.outcome === 'unsold'
    ? `${row.number}번 경매 유찰: ${subject(host)} 내놓은 ${lot}에 입찰이 없었습니다.`
    : `${row.number}번 경매 취소: ${subject(host)} 내놓은 ${lot} 거래가 취소되었습니다.`;
}
