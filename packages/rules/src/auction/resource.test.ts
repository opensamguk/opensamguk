import { createRng, type Rng } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { contestReplay, exit, wealth } from '../../test/contestFixture';
import { TICKS_PER_MONTH as M } from '../clock/constants';
import { checkAuctionBid, decideContestInput, type ContestInputKindKey } from '../contest/actions';
import { DEFAULT_CONTEST_CONFIG } from '../contest/config';
import { advanceContests, closeContests } from '../contest/settle';
import type { WorldState } from '../model/world';
import { auctionRecordText, planNeutralAuctions } from './resource';

const T = 3 * M;
function act(state: WorldState, actor: number, kind: ContestInputKindKey, payload: unknown, tick = T) {
  const outcome = decideContestInput(state, actor, kind, payload, tick);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome;
}
const denied = (state: WorldState, actor: number, kind: ContestInputKindKey, payload: unknown, tick = T) => {
  const outcome = decideContestInput(state, actor, kind, payload, tick);
  return outcome.ok ? null : outcome.message;
};
const terms = { kind: 'buyRice', amount: 1000, turns: 3, startBid: 800, finishBid: 1500 };
const opened = () => act(contestReplay(3).state, 1, 'auction.open', terms).state;

describe('INT-32 자원 경매', () => {
  it('원작의 매물 조건과 거절 글을 지킨다', () => {
    const { state } = contestReplay(3);
    const open = (change: object, tick = T) => denied(state, 1, 'auction.open', { ...terms, ...change }, tick);
    expect(open({}, T - 1)).toBe('시작하고 3개월이 지나야 경매를 열 수 있습니다.');
    expect(open({ turns: 25 })).toBe('종료 기한은 1~24턴이어야 합니다.');
    expect(open({ amount: 99 })).toBe('거래량은 100~10000 사이여야 합니다.');
    expect(open({ startBid: 499 })).toBe('시작 거래가는 50%~200% 사이여야 합니다.');
    expect(open({ finishBid: 1099 })).toBe('즉시 거래가는 110%~200% 사이여야 합니다.');
    expect(open({ startBid: 1400, finishBid: 1539 })).toBe('즉시 거래가는 시작 거래가의 110% 이상이어야 합니다.');
    expect(open({ amount: 2501, startBid: 2501, finishBid: 3000 })).toBe('쌀 500은 남겨 두어야 합니다.');
    expect(open({ kind: 'sellRice', amount: 3000, startBid: 3000, finishBid: 3300 })).toBeNull();
    expect(open({})).toBeNull();
    expect(denied(opened(), 1, 'auction.open', terms)).toBe('먼저 연 경매가 아직 끝나지 않았습니다.');
  });

  it('매물과 입찰금을 맡아 두고 앞선 입찰자에게 바로 돌려준다', () => {
    let state = opened();
    expect(state.generals[1]!.rice).toBe(2000);
    const total = wealth(state);
    const bid = (actor: number, amount: number) => denied(state, actor, 'auction.bid', { auctionId: 1, amount });
    expect(bid(2, 799)).toBe('시작가보다 낮습니다.');
    expect(bid(2, 1501)).toBe('즉시 거래가보다 높게 부를 수 없습니다.');
    expect(bid(1, 900)).toBe('자신이 연 경매에는 입찰할 수 없습니다.');
    state.generals[3]!.gold = 1799;
    expect(bid(3, 800)).toBe('금이 부족합니다. 입찰한 뒤에도 1,000을 남겨야 합니다.');
    state.generals[3]!.gold = 3000;
    state = act(state, 2, 'auction.bid', { auctionId: 1, amount: 800 }).state;
    expect(state.generals[2]!.gold).toBe(2200);
    expect(bid(3, 800)).toBe('지금 입찰가보다 높게 불러야 합니다.');
    // 스스로 값을 올리면 차액만 나간다.
    state = act(state, 2, 'auction.bid', { auctionId: 1, amount: 900 }).state;
    expect(state.generals[2]!.gold).toBe(2100);
    const over = act(state, 3, 'auction.bid', { auctionId: 1, amount: 901 });
    expect(over.state.generals[2]!.gold).toBe(3000);
    expect(over.effects.logs).toEqual([{ generalId: 2, text: '1번 쌀 1,000 경매에 더 높은 값이 나왔습니다.' }]);
    expect(wealth(over.state)).toEqual(total);
  });

  it('마감 tick까지 받고 그다음 tick에 닫아 매물과 대금을 바꾼다', () => {
    let state = opened();
    const total = wealth(state);
    const closes = T + 3 * M;
    expect(checkAuctionBid(state, 2, { auctionId: 1 }, closes)).toEqual({ ok: true });
    expect(checkAuctionBid(state, 2, { auctionId: 1 }, closes + 1)).toMatchObject({ code: 'AUCTION_CLOSED' });
    state = act(state, 2, 'auction.bid', { auctionId: 1, amount: 1000 }).state;
    expect(advanceContests(state, closes).effects.records).toEqual([]);
    const done = advanceContests(state, closes + 1);
    expect(done.state.contest!.auction.open).toEqual([]);
    expect([done.state.generals[1]!.gold, done.state.generals[1]!.rice]).toEqual([4000, 2000]);
    expect([done.state.generals[2]!.gold, done.state.generals[2]!.rice]).toEqual([2000, 4000]);
    expect(wealth(done.state)).toEqual(total);
    expect(done.effects.records).toMatchObject([{ outcome: 'sold', price: 1000, lotTo: 2, payTo: 1 }]);
    expect(done.effects.logs.map((row) => row.text)).toEqual([
      '1번 경매가 성사되어 장수1가 쌀 1,000을 팔았습니다.',
      '1번 경매에서 쌀 1,000을 낙찰받았습니다.',
    ]);
    expect(done.effects.news).toEqual([{ kind: 'auction', text: '경매 1번 거래가 성사되었습니다.' }]);
    // 늦게 처리해도 결과가 같다.
    expect(advanceContests(state, closes + 999)).toEqual(done);
  });

  it('끝나기 직전의 입찰은 한 턴의 6분의 1을 밀고 즉시가는 한 턴 뒤에 닫는다', () => {
    const state = opened();
    const closes = T + 3 * M;
    const late = act(state, 2, 'auction.bid', { auctionId: 1, amount: 800 }, closes - 10).state;
    expect(late.contest!.auction.open[0]!.closesTick).toBe(closes - 10 + 1667);
    const early = act(state, 2, 'auction.bid', { auctionId: 1, amount: 800 }, T + 5).state;
    expect(early.contest!.auction.open[0]!.closesTick).toBe(closes);
    const finish = act(state, 2, 'auction.bid', { auctionId: 1, amount: 1500 }, T + 5).state;
    expect(finish.contest!.auction.open[0]!.closesTick).toBe(T + 5 + M);
  });

  it('입찰이 없으면 매물을 돌려준다', () => {
    const state = opened();
    const done = advanceContests(state, T + 3 * M + 1);
    expect(done.state.generals[1]!.rice).toBe(3000);
    expect(done.effects.logs).toEqual([{ generalId: 1, text: '경매에 입찰이 없어 쌀 1,000을 돌려받았습니다.' }]);
    expect(done.effects.news).toEqual([{ kind: 'auction', text: '경매 1번이 유찰되었습니다.' }]);
  });

  it('주최자가 떠나면 후계자가 받고 후계자도 없으면 입찰금을 돌려준다', () => {
    const state = act(opened(), 2, 'auction.bid', { auctionId: 1, amount: 1000 }).state;
    const heir = structuredClone(state);
    exit(heir, 1, 4);
    const before = heir.generals[4]!.gold;
    expect(advanceContests(heir, T + 3 * M + 1).state.generals[4]!.gold).toBe(before + 1000);
    exit(state, 1, null);
    const gone = advanceContests(state, T + 3 * M + 1);
    expect(gone.state.generals[2]!.gold).toBe(3000);
    expect(gone.effects.records).toMatchObject([{ outcome: 'cancelled', lotTo: null, payTo: 2 }]);
  });

  it('AC-INT-32-3 계승한 장수는 앞 장수의 매물에 입찰하지 못하고 앞 장수의 입찰은 차액만 더 낸다', () => {
    const state = act(opened(), 2, 'auction.bid', { auctionId: 1, amount: 1000 }).state;
    const host = structuredClone(state);
    exit(host, 1, 4);
    expect(denied(host, 4, 'auction.bid', { auctionId: 1, amount: 1100 })).toBe(
      '자신이 연 경매에는 입찰할 수 없습니다.',
    );
    expect(denied(host, 4, 'auction.open', terms)).toBe('먼저 연 경매가 아직 끝나지 않았습니다.');
    exit(state, 2, 4);
    state.generals[4]!.gold = 1100;
    const raised = act(state, 4, 'auction.bid', { auctionId: 1, amount: 1100 });
    expect(raised.state.generals[4]!.gold).toBe(1000);
    // 자기 값을 올린 것이라 밀려났다고 알리지 않는다.
    expect(raised.effects.logs).toEqual([]);
  });

  it('월드가 끝나면 매물과 입찰금을 모두 돌려준다', () => {
    const state = act(opened(), 2, 'auction.bid', { auctionId: 1, amount: 1000 }).state;
    const total = wealth(state);
    const closed = closeContests(state, T)!;
    expect(wealth(closed.state)).toEqual(total);
    expect([closed.state.generals[1]!.rice, closed.state.generals[2]!.gold]).toEqual([3000, 3000]);
    expect(denied(closed.state, 1, 'auction.open', terms)).toBe('끝난 월드입니다.');
  });

  it('상인의 매물은 평균 자원으로 정하고 많이 열수록 드물어진다', () => {
    const rules = DEFAULT_CONTEST_CONFIG.auction;
    const fixed = (next: number, int: (min: number, max: number) => number) => ({ next: () => next, int }) as Rng;
    expect(
      planNeutralAuctions(
        rules,
        { gold: 4000, rice: 8000 },
        { buyRice: 0, sellRice: 0 },
        fixed(0, (_, max) => max),
      ),
    ).toEqual([
      { kind: 'buyRice', amount: 2000, startBid: 1600, finishBid: 4000, turns: 12 },
      { kind: 'sellRice', amount: 1000, startBid: 1200, finishBid: 2000, turns: 12 },
    ]);
    // 자원이 적어도 평균 1,000으로 본다. 100보다 적은 매물은 열지 않는다.
    expect(
      planNeutralAuctions(
        rules,
        { gold: 0, rice: 0 },
        { buyRice: 0, sellRice: 0 },
        fixed(0, (min) => min),
      ),
    ).toEqual([]);
    const count = (opened: number) => {
      const rng = createRng('상인');
      let rows = 0;
      for (let index = 0; index < 4000; index++)
        rows += planNeutralAuctions(rules, { gold: 9000, rice: 9000 }, { buyRice: opened, sellRice: 1e9 }, rng).length;
      return rows / 4000;
    };
    expect(count(0)).toBeCloseTo(0.2, 1);
    expect(count(15)).toBeCloseTo(0.05, 1);
  });

  it('지난 경매를 한 줄로 적는다', () => {
    const base = {
      kind: 'auction' as const,
      number: 3,
      auction: 'sellRice' as const,
      openedTick: 0,
      closedTick: 1,
      host: null,
      amount: 500,
      winner: { id: 2, name: '관우' },
      price: 600,
      lotTo: 2,
      payTo: null,
    };
    expect(auctionRecordText({ ...base, outcome: 'sold' })).toBe(
      '3번 경매 성사: 상인이 금 500을 팔고 관우가 쌀 600에 샀습니다.',
    );
    expect(auctionRecordText({ ...base, winner: null, price: null, outcome: 'unsold' })).toBe(
      '3번 경매 유찰: 상인이 내놓은 금 500에 입찰이 없었습니다.',
    );
  });
});
