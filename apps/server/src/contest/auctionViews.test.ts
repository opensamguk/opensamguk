import { decideContestInput, type UniqueAuctionRecord } from '@opensamguk/rules';
import { expect, it } from 'vitest';
// eslint-disable-next-line opensamguk/no-cross-package-relative
import { contestReplay, exit } from '../../../../packages/rules/test/contestFixture';
import { auctionBoard, uniqueAuctionDetail } from './auctionViews';
import type { ContestSnapshot } from './access';

/** 1번이 연 경매에 2번이 입찰한 뒤 1번은 5번에게, 2번은 6번에게 자리를 물려준 월드다. */
function inherited() {
  const { state } = contestReplay(5);
  const act = (world: typeof state, id: number, kind: 'auction.open' | 'auction.bid', payload: unknown) => {
    const outcome = decideContestInput(world, id, kind, payload, 30_100);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.state;
  };
  const opened = act(state, 1, 'auction.open', {
    kind: 'sellRice',
    amount: 1000,
    turns: 2,
    startBid: 900,
    finishBid: 1500,
  });
  const world = structuredClone(act(opened, 2, 'auction.bid', { auctionId: 1, amount: 900 }));
  exit(world, 1, 5);
  exit(world, 2, 6);
  const record: UniqueAuctionRecord = {
    kind: 'unique',
    number: 1,
    item: { key: 'horse_15', name: '적토마', slot: 'horse' },
    closedTick: 200,
    outcome: 'cancelled',
    winner: null,
    auction: {
      id: 1,
      itemKey: 'horse_15',
      hostId: 1,
      startBid: 5000,
      openedTick: 100,
      closesTick: 200,
      latestClosesTick: 200,
      extensions: 0,
      bids: [
        { generalId: 1, userId: 'user-1', amount: 5000, tick: 100, extend: false },
        { generalId: 2, userId: 'user-2', amount: 6000, tick: 150, extend: false },
      ],
    },
  };
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    general: { findMany: () => Promise.resolve([]) },
    heritageAccount: { findUnique: () => Promise.resolve(null) },
    contestRecord: { findUnique: () => Promise.resolve({ data: record }) },
  };
  return (me: number, userId: string) =>
    ({
      tx,
      world: { id: 'world', startYear: 190, clockTick: 300, status: 'PAUSED' },
      state: world,
      contest: world.contest!,
      userId,
      me,
      allow: () => ({ ok: true }),
      allowAdmin: () => ({ ok: true }),
      base: { enabled: true },
    }) as unknown as ContestSnapshot;
}

it('AC-INT-32-6 후계자에게는 앞 세대가 연 경매와 입찰을 내 것으로 보인다', async () => {
  const seen = inherited();
  const row = async (me: number, userId: string) => {
    const board = await auctionBoard(seen(me, userId));
    if (!board.enabled) throw new Error('경매가 꺼져 있습니다.');
    return board.sellRice[0]!;
  };
  expect(await row(5, 'user-1')).toMatchObject({ hostedByMe: true, highest: { mine: false } });
  expect(await row(6, 'user-2')).toMatchObject({ hostedByMe: false, highest: { mine: true } });
  expect(await row(3, 'user-3')).toMatchObject({ hostedByMe: false, highest: { mine: false } });
});

it('AC-INT-32-6 유니크 경매의 입찰은 후계자이면서 포인트를 낸 계정에게만 내 입찰이다', async () => {
  const seen = inherited();
  const detail = (me: number, userId: string) => uniqueAuctionDetail(seen(me, userId), 1);
  const mine = async (me: number, userId: string) => (await detail(me, userId)).highest?.mine;
  expect(await detail(5, 'user-1')).toMatchObject({
    hostedByMe: true,
    highest: { mine: false },
    bids: [{ mine: false }, { mine: true }],
  });
  expect(await mine(6, 'user-2')).toBe(true);
  // 후계자를 넘겨받은 다른 계정은 그 포인트를 내지 않았다.
  expect(await mine(6, 'user-9')).toBe(false);
});
