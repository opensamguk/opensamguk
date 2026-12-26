import { describe, expect, it } from 'vitest';
import { TICKS_PER_MONTH as M } from '../clock/constants';
import {
  auctionAlias,
  auctionAliasPool,
  delayUniqueClose,
  extendAuctionClose,
  uniqueBidDenied,
  uniqueNextBid,
  uniqueSchedule,
} from './unique';

describe('INT-32 유니크 경매의 순수 규칙', () => {
  it('같은 시드와 장수 번호면 늘 같은 가명이다', () => {
    const pool = auctionAliasPool('seed');
    expect(auctionAliasPool('seed')).toEqual(pool);
    expect(auctionAliasPool('other')).not.toEqual(pool);
    expect(auctionAlias(17, pool)).toBe(auctionAlias(17, pool));
    expect(auctionAlias(17, pool).length).toBeGreaterThan(1);
  });

  it('목록을 한 바퀴 돌면 숫자를 붙인다', () => {
    const pool = auctionAliasPool('seed', ['청'], ['운객', '운상']);
    expect([...pool].sort()).toEqual(['청운객', '청운상']);
    expect(auctionAlias(2, pool)).toBe(`${pool[0]}1`);
    expect(auctionAlias(5, pool)).toBe(`${pool[1]}2`);
  });

  it('다음 입찰은 앞 입찰보다 1%와 10을 모두 넘는다', () => {
    expect(uniqueNextBid(500)).toBe(510);
    expect(uniqueNextBid(5000)).toBe(5050);
    expect(uniqueNextBid(5001)).toBe(5052);
  });

  it('24턴 열리고 입찰로 밀려도 반 턴을 넘지 않는다', () => {
    const { closesTick, latestClosesTick, extensions } = uniqueSchedule(M);
    expect([closesTick, latestClosesTick, extensions]).toEqual([25 * M, 25 * M + M / 2, 1]);
    expect(extendAuctionClose(2 * M, closesTick, latestClosesTick)).toBe(closesTick);
    expect(extendAuctionClose(closesTick - 100, closesTick, latestClosesTick)).toBe(closesTick - 100 + 1667);
    expect(extendAuctionClose(latestClosesTick - 1, latestClosesTick - 1, latestClosesTick)).toBe(latestClosesTick);
    // 자원 경매는 최대 지연이 없다.
    expect(extendAuctionClose(9 * M, 9 * M, null)).toBe(9 * M + 1667);
  });

  it('넘기지 못하면 까닭에 따라 한 턴, 반 턴, 24턴 미룬다', () => {
    expect(delayUniqueClose(M, 'request')).toEqual({ closesTick: 2 * M, latestClosesTick: 2 * M + 1667 });
    expect(delayUniqueClose(M, 'slot').closesTick).toBe(1.5 * M);
    expect(delayUniqueClose(M, 'limit').closesTick).toBe(25 * M);
  });

  it('같은 부위에 유니크가 있거나 최고 입찰 중이면 막는다', () => {
    expect(uniqueBidDenied({ itemKey: 'a', equipped: 'a', leadingSameSlot: false })).toBe('이미 그 유니크가 있습니다.');
    expect(uniqueBidDenied({ itemKey: 'a', equipped: 'b', leadingSameSlot: false })).toBe(
      '같은 부위에 이미 다른 유니크가 있습니다.',
    );
    expect(uniqueBidDenied({ itemKey: 'a', equipped: null, leadingSameSlot: true })).toBe(
      '같은 부위의 다른 경매에서 이미 1순위입니다.',
    );
    expect(uniqueBidDenied({ itemKey: 'a', equipped: null, leadingSameSlot: false })).toBeNull();
  });
});
