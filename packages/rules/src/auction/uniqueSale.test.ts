import { describe, expect, it } from 'vitest';
import { contestReplay, exit } from '../../test/contestFixture';
import { TICKS_PER_MONTH as M } from '../clock/constants';
import { checkAuctionBid, checkUniqueOpen, decideContestInput, type ContestInputKindKey } from '../contest/actions';
import { advanceContests, closeContests } from '../contest/settle';
import { readContestState } from '../contest/state';
import { readEquipmentState } from '../equipment/state';
import type { WorldState } from '../model/world';
import { UNIQUE_OPEN_TICKS, uniqueLimit } from './unique';
import { uniqueItems } from './uniqueSale';

// 항목은 core2026 81e101ff의 auctionRouter, auctionWorker 시험에서 골라 우리 구조에 맞춰 새로 썼다.
const T = 3 * M;
const END = T + UNIQUE_OPEN_TICKS;
const HORSE = 'horse_15';
const OTHER_HORSE = 'horse_13_적로';
const WEAPON = 'weapon_15';
function act(state: WorldState, actor: number, kind: ContestInputKindKey, payload: unknown, tick = T) {
  const outcome = decideContestInput(state, actor, kind, payload, tick);
  if (!outcome.ok) throw new Error(outcome.message);
  readContestState(outcome.state.contest);
  return outcome;
}
const denied = (state: WorldState, actor: number, kind: ContestInputKindKey, payload: unknown, tick = T) => {
  const outcome = decideContestInput(state, actor, kind, payload, tick);
  return outcome.ok ? null : outcome.message;
};
const open = (state: WorldState, actor = 1, itemKey = HORSE, amount = 5000) =>
  act(state, actor, 'auction.unique', { itemKey, amount });
const bid = (state: WorldState, actor: number, amount: number, extend?: boolean, tick = T, auctionId = 1) =>
  act(state, actor, 'auction.bid', { auctionId, amount, ...(extend === undefined ? {} : { extend }) }, tick);
const moves = (outcome: ReturnType<typeof act>) =>
  outcome.effects.heritage.map((row) => [row.userId, row.kind, row.delta]);

describe('INT-32 유니크 경매', () => {
  it('원작의 여는 조건과 거절 글을 지키고, 연 사람이 첫 입찰자가 되어 포인트를 낸다', () => {
    const { state } = contestReplay(3);
    const no = (itemKey: string, amount = 5000, tick = T) =>
      denied(state, 1, 'auction.unique', { itemKey, amount }, tick);
    expect(no(HORSE, 5000, T - 1)).toBe('시작하고 3개월이 지나야 경매를 열 수 있습니다.');
    expect(no(HORSE, 4999)).toBe('유니크 경매는 5000 포인트부터 열 수 있습니다.');
    expect(no('horse_01')).toBe('상점에서 살 수 있는 아이템은 경매에 올릴 수 없습니다.');
    expect(no('tool_01')).toBe('상점에서 살 수 있는 아이템은 경매에 올릴 수 없습니다.');
    expect(no('horse_99')).toBe('없는 아이템입니다.');
    const opened = open(state);
    expect(opened.result).toEqual({ targetId: 1, tick: T });
    expect(moves(opened)).toEqual([['user-1', 'AUCTION_BID', -5000]]);
    expect(opened.effects.news).toEqual([
      { kind: 'auction', text: '【보물수배】누군가가 적토마라는 보물을 구한다는 소문이 들려옵니다.' },
    ]);
    expect(opened.state.contest!.auction.unique).toMatchObject([
      { id: 1, hostId: 1, closesTick: END, latestClosesTick: END + M / 2, extensions: 1, bids: [{ generalId: 1 }] },
    ]);
    const second = (actor: number, itemKey: string) =>
      denied(opened.state, actor, 'auction.unique', { itemKey, amount: 5000 });
    expect(second(2, HORSE)).toBe('그 유니크는 이미 경매 중입니다.');
    expect(second(1, WEAPON)).toBe('먼저 연 경매가 아직 끝나지 않았습니다.');
    // 자원 경매를 연 것과는 따로 센다.
    expect(second(2, WEAPON)).toBeNull();
    state.equipment!.generals[2] = { horse: HORSE };
    expect(no(HORSE)).toBe('그 유니크를 더 얻을 수 없습니다.');
    state.equipment!.generals[1] = { horse: OTHER_HORSE };
    expect(no(HORSE)).toBe('같은 부위에 이미 가진 유니크가 있습니다.');
    expect(checkUniqueOpen(state, 3, T, { itemKey: WEAPON, amount: 5000 }, 4999)).toMatchObject({
      message: '경매를 시작할 포인트가 부족합니다.',
    });
  });

  it('입찰은 1%와 10을 넘어야 하고, 밀린 사람은 모두 돌려받고, 스스로 올리면 차액만 낸다', () => {
    const { state } = open(contestReplay(3).state);
    const no = (actor: number, amount: number) => denied(state, actor, 'auction.bid', { auctionId: 1, amount });
    expect(no(2, 5000)).toBe('지금 입찰가보다 높게 불러야 합니다.');
    expect(no(2, 5049)).toBe('지금 입찰가보다 1% 이상 높게 불러야 합니다.');
    expect(no(2, 5050)).toBeNull();
    const next = bid(state, 2, 5050);
    expect(moves(next)).toEqual([
      ['user-2', 'AUCTION_BID', -5050],
      ['user-1', 'AUCTION_REFUND', 5000],
    ]);
    expect(next.effects.logs).toEqual([{ generalId: 1, text: '1번 적토마 경매에 더 높은 값이 나왔습니다.' }]);
    const raised = bid(next.state, 2, 6000);
    expect(moves(raised)).toEqual([['user-2', 'AUCTION_BID', -950]]);
    expect(raised.effects.logs).toEqual([]);
    // 잔액은 차액만 넘으면 된다.
    expect(checkAuctionBid(next.state, 2, { auctionId: 1, amount: 6000 }, T, 950)).toEqual({ ok: true });
    expect(checkAuctionBid(next.state, 3, { auctionId: 1, amount: 6000 }, T, 5999)).toMatchObject({
      message: '유산 포인트가 부족합니다.',
    });
  });

  it('같은 부위의 유니크를 가졌거나 다른 경매의 1순위면 입찰하지 못한다', () => {
    let { state } = open(contestReplay(3).state);
    ({ state } = open(state, 2, OTHER_HORSE));
    const no = (actor: number) => denied(state, actor, 'auction.bid', { auctionId: 1, amount: 6000 });
    expect(no(2)).toBe('같은 부위의 다른 경매에서 이미 1순위입니다.');
    // 입찰로 1순위가 된 사람은 같은 부위의 경매를 새로 열지도 못한다.
    const leading = bid(state, 3, 6000).state;
    expect(denied(leading, 3, 'auction.unique', { itemKey: 'horse_14_적란마', amount: 5000 })).toBe(
      '같은 부위의 다른 경매에서 이미 1순위입니다.',
    );
    state.equipment!.generals[3] = { horse: 'horse_14_적란마' };
    expect(no(3)).toBe('같은 부위에 이미 다른 유니크가 있습니다.');
    state.equipment!.generals[3] = { horse: 'horse_03' };
    expect(no(3)).toBeNull();
  });

  it('AC-INT-32-3 계승한 장수는 앞 장수의 1순위와 연 경매를 자기 것으로 본다', () => {
    let { state } = open(contestReplay(3).state);
    ({ state } = open(state, 2, OTHER_HORSE));
    exit(state, 1, 4);
    state.generals[4]!.userId = 'user-1';
    expect(denied(state, 4, 'auction.bid', { auctionId: 2, amount: 6000 })).toBe(
      '같은 부위의 다른 경매에서 이미 1순위입니다.',
    );
    expect(denied(state, 4, 'auction.unique', { itemKey: 'horse_14_적란마', amount: 5000 })).toBe(
      '같은 부위의 다른 경매에서 이미 1순위입니다.',
    );
    expect(denied(state, 4, 'auction.unique', { itemKey: WEAPON, amount: 5000 })).toBe(
      '먼저 연 경매가 아직 끝나지 않았습니다.',
    );
    // 보유 제한으로 미뤄도 연 사람의 후계자가 1순위면 상인의 것이 되지 않는다.
    state.equipment!.generals[4] = { weapon: WEAPON };
    const held = advanceContests(state, END + 1).state.contest!.auction.unique.find((row) => row.id === 1);
    expect(held).toMatchObject({ closesTick: END + UNIQUE_OPEN_TICKS, hostId: 1 });
  });

  it('끝나기 직전에 입찰하면 마감이 밀리지만 최대 지연을 넘지 않는다', () => {
    let { state } = open(contestReplay(3).state);
    ({ state } = bid(state, 2, 6000, false, END));
    expect(state.contest!.auction.unique[0]!.closesTick).toBe(END + 1667);
    ({ state } = bid(state, 3, 7000, false, END + 1667));
    ({ state } = bid(state, 2, 8000, false, END + 3334));
    expect(state.contest!.auction.unique[0]!.closesTick).toBe(END + M / 2);
  });

  it('낙찰하면 장비를 갈아 끼우고 기록과 소식을 남기며, 도구는 쓸 수 있는 횟수를 채운다', () => {
    const { state } = contestReplay(3);
    state.equipment!.generals[1] = { horse: 'horse_03', book: 'book_02' };
    state.generals[1]!.name = '조운';
    const opened = open(state).state;
    expect(advanceContests(opened, END).state.contest!.auction.unique).toHaveLength(1);
    const { state: done, effects } = advanceContests(opened, END + 1);
    expect(done.contest!.auction.unique).toEqual([]);
    expect(done.equipment!.generals[1]).toEqual({ horse: HORSE, book: 'book_02' });
    expect(() => readEquipmentState(done.equipment, done)).not.toThrow();
    // 이미 낸 포인트라 낙찰 때는 움직이지 않는다.
    expect(effects.heritage).toEqual([]);
    expect(effects.records).toMatchObject([
      { kind: 'unique', number: 1, outcome: 'sold', winner: { id: 1 }, item: { key: HORSE, name: '적토마' } },
    ]);
    expect(effects.news.map((row) => row.text)).toEqual([
      `【보물수배】${state.nations[1]!.name}의 조운이 적토마를 얻었습니다!`,
    ]);
    expect(effects.logs).toEqual([
      { generalId: 1, text: '적토마를 얻었습니다! 유니크 적토마 경매에 5,000 포인트를 썼습니다.' },
    ]);
    const tool = advanceContests(open(state, 1, 'tool_08').state, END + 1).state;
    expect(tool.equipment!.generals[1]).toMatchObject({ tool: { key: 'tool_08', charges: 1 } });
  });

  it('1순위가 연장을 바라면 한 번만 한 턴 미룬다', () => {
    const { state } = bid(open(contestReplay(3).state).state, 2, 6000, true);
    const later = advanceContests(state, END + 1).state;
    expect(later.contest!.auction.unique).toMatchObject([{ closesTick: END + M, extensions: 0 }]);
    const done = advanceContests(later, END + M + 1);
    expect(done.state.contest!.auction.unique).toEqual([]);
    expect(done.state.equipment!.generals[2]).toEqual({ horse: HORSE });
  });

  it('물건이 이미 나갔으면 한 턴 뒤, 보유 한도면 24턴 뒤에 다시 보고 주최자는 상인이 된다', () => {
    const { state } = bid(open(contestReplay(3).state).state, 2, 6000);
    const taken = structuredClone(state);
    taken.equipment!.generals[3] = { horse: HORSE };
    const waiting = advanceContests(taken, END + 1);
    expect(waiting.state.contest!.auction.unique).toMatchObject([{ closesTick: END + M, hostId: 1 }]);
    expect(waiting.effects.logs).toEqual([{ generalId: 2, text: '그 유니크는 이미 모두 주인이 있습니다.' }]);

    const full = structuredClone(state);
    full.equipment!.generals[2] = { weapon: WEAPON };
    const held = advanceContests(full, END + 1);
    expect(held.state.contest!.auction.unique).toMatchObject([
      { closesTick: END + UNIQUE_OPEN_TICKS, hostId: null, bids: [{ generalId: 1 }, { generalId: 2 }] },
    ]);
    expect(held.effects.news.map((row) => row.text)).toEqual(['유니크 경매 1번이 전체 보유 제한으로 연장되었습니다.']);
    // 3년째부터는 한 장수가 둘까지 든다.
    expect([0, 2, 3, 9, 10, 20].map(uniqueLimit)).toEqual([1, 1, 2, 2, 3, 4]);
    const row = full.contest!.auction.unique[0]!;
    Object.assign(row, { closesTick: 36 * M, latestClosesTick: 36 * M });
    const second = advanceContests(full, 36 * M + 1).state;
    expect(second.equipment!.generals[2]).toEqual({ weapon: WEAPON, horse: HORSE });
    expect(() => readEquipmentState(second.equipment, second)).not.toThrow();
  });

  it('1순위가 떠났거나 월드가 끝나면 포인트를 돌려주고 취소한다', () => {
    const { state } = bid(open(contestReplay(3).state).state, 2, 6000);
    const left = structuredClone(state);
    exit(left, 2, null);
    const cancelled = advanceContests(left, END + 1);
    expect(cancelled.state.contest!.auction.unique).toEqual([]);
    expect(cancelled.effects.heritage).toMatchObject([{ userId: 'user-2', kind: 'AUCTION_REFUND', delta: 6000 }]);
    expect(cancelled.effects.records).toMatchObject([{ kind: 'unique', outcome: 'cancelled', winner: null }]);

    const closed = closeContests(state, T + M)!;
    expect(closed.state.contest).toMatchObject({ closed: true, auction: { unique: [] } });
    expect(closed.effects.heritage).toMatchObject([{ userId: 'user-2', delta: 6000 }]);
    expect(closed.state.equipment!.generals[2]).toBeUndefined();
  });

  it('새 월드의 명품 110종과 명품 도구를 모두 구할 수 있다', () => {
    const items = uniqueItems(contestReplay(3).state);
    expect(items.filter((item) => item.slot !== 'tool')).toHaveLength(110);
    expect(items.filter((item) => item.slot === 'tool')).toHaveLength(2);
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });
});
