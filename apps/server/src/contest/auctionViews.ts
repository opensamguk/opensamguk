import { TRPCError } from '@trpc/server';
import {
  auctionLot,
  auctionPay,
  auctionRecordSchema,
  auctionAlias,
  auctionAliasPool,
  auctionRecordText,
  checkAuctionBid,
  checkAuctionOpen,
  checkUniqueOpen,
  isPayee,
  leadingBid,
  nextAuctionBid,
  UNIQUE_MIN_POINTS,
  uniqueAuctionRecordSchema,
  uniqueItem,
  uniqueItems,
  uniqueNextBid,
  uniqueTitle,
  type AuctionRecord,
  type DeepReadonly,
  type UniqueAuction,
  type UniqueAuctionRecord,
  type UniqueBid,
} from '@opensamguk/rules';
import type {
  AuctionBoard,
  AuctionClosed,
  AuctionHistory,
  AuctionRow,
  ContestAllowed,
  UniqueAuctionBoard,
  UniqueAuctionDetail,
  UniqueAuctionRow,
} from '@opensamguk/shared';
import { heritageBalance } from '../heritage/pgStore';
import { timeOf, type ContestSnapshot, type TimeWorld } from './access';
import { PAGE, personViews, recordRows, twoPlaces, type PersonView, type Tx } from './records';

const UNIQUE_AUCTION_BLOCKED = '이 월드에는 유니크 장비가 없습니다.';
/** 가명이 없는 상인의 이름이다. */
const MERCHANT = '(상인)';

function closedView(world: TimeWorld, record: AuctionRecord, person: PersonView): AuctionClosed {
  return {
    id: record.number,
    kind: record.auction,
    host: record.host && person(record.host),
    lot: { resource: auctionLot(record.auction), amount: record.amount },
    pay: auctionPay(record.auction),
    closed: timeOf(world, record.closedTick),
    outcome: record.outcome,
    winner: record.winner && person(record.winner),
    price: record.price,
    text: auctionRecordText(record),
  };
}
export async function auctionHistory(
  tx: Tx,
  world: TimeWorld & { id: string },
  before?: number,
): Promise<AuctionHistory> {
  const { rows, next } = await recordRows(tx, world.id, 'auction', PAGE, before);
  const records = rows.map((row) => auctionRecordSchema.parse(row.data));
  const person = await personViews(
    tx,
    world.id,
    records.flatMap((row) => [row.host?.id, row.winner?.id]),
  );
  return { rows: records.map((record) => closedView(world, record, person)), next };
}

/** 진행 중인 경매와 끝난 경매를 같은 모양으로 적는다. 장수 이름과 번호는 내보내지 않는다. */
function uniqueViews(snapshot: ContestSnapshot, points: number) {
  const { world, state, contest, userId, me, allow } = snapshot;
  const pool = auctionAliasPool(contest.seed);
  const alias = (generalId: number) => auctionAlias(generalId, pool);
  // 낙찰 규칙과 같다. 계승했으면 후계자의 입찰이고, 포인트는 계정에서 나가므로 장수를 넘겨받은 계정의 입찰은 아니다.
  const mine = (bid: DeepReadonly<UniqueBid>) =>
    me !== null && isPayee(state, bid.generalId, me) && bid.userId === userId;
  const row = (
    auction: DeepReadonly<UniqueAuction>,
    item: UniqueAuctionRow['item'],
    phase: UniqueAuctionRow['phase'],
    canBid: ContestAllowed,
  ): UniqueAuctionRow => {
    const top = leadingBid(auction);
    const { generalId, amount } = top;
    return {
      id: auction.id,
      title: uniqueTitle(item.name),
      item,
      hostAlias: auction.hostId === null ? MERCHANT : alias(auction.hostId),
      hostedByMe: me !== null && isPayee(state, auction.hostId, me),
      phase,
      opened: timeOf(world, auction.openedTick),
      closes: timeOf(world, auction.closesTick),
      latestCloses: timeOf(world, auction.latestClosesTick),
      extendable: phase === 'open' && auction.extensions > 0,
      startBid: auction.startBid,
      highest: { alias: alias(generalId), amount, mine: mine(top) },
      nextBid: uniqueNextBid(amount),
      canBid,
    };
  };
  const open = (auction: DeepReadonly<UniqueAuction>) => {
    const { key, name, slot } = uniqueItem(state, auction.itemKey)!;
    const canBid = allow((id, tick) => checkAuctionBid(state, id, { auctionId: auction.id }, tick, points));
    return row(auction, { key, name, slot }, 'open', canBid);
  };
  const finished = (record: UniqueAuctionRecord) =>
    row(record.auction, record.item, 'finished', {
      ok: false,
      code: 'AUCTION_CLOSED',
      reason: '경매가 끝났습니다.',
    });
  const bids = (auction: DeepReadonly<UniqueAuction>): UniqueAuctionDetail['bids'] =>
    [...auction.bids].reverse().map((bid) => ({
      alias: alias(bid.generalId),
      amount: bid.amount,
      mine: mine(bid),
      at: timeOf(world, bid.tick),
    }));
  return { alias, open, finished, bids };
}

async function uniqueBoard(snapshot: ContestSnapshot): Promise<UniqueAuctionBoard> {
  const { tx, world, state, contest, userId, me, allow } = snapshot;
  if (!uniqueItems(state).length) return { available: false, reason: UNIQUE_AUCTION_BLOCKED };
  const points = await heritageBalance(tx, userId);
  const views = uniqueViews(snapshot, points);
  const { rows } = await recordRows(tx, world.id, 'unique', PAGE);
  return {
    available: true,
    alias: me === null ? '—' : views.alias(me),
    points,
    open: [...contest.auction.unique].sort((a, b) => a.closesTick - b.closesTick || a.id - b.id).map(views.open),
    finished: rows.map((record) => views.finished(uniqueAuctionRecordSchema.parse(record.data))),
    items: uniqueItems(state).map(({ key, name, slot, description }) => ({
      key,
      name,
      slot,
      description,
      canOpen: allow((id, tick) =>
        checkUniqueOpen(state, id, tick, { itemKey: key, amount: UNIQUE_MIN_POINTS }, points),
      ),
    })),
    minBid: UNIQUE_MIN_POINTS,
    canOpen: allow((id, tick) => checkUniqueOpen(state, id, tick, undefined, points)),
  };
}

export async function uniqueAuctionDetail(snapshot: ContestSnapshot, auctionId: number): Promise<UniqueAuctionDetail> {
  const { tx, world, contest, userId } = snapshot;
  const points = await heritageBalance(tx, userId);
  const views = uniqueViews(snapshot, points);
  const live = contest.auction.unique.find((row) => row.id === auctionId);
  if (live) {
    // 내가 최고 입찰자면 앞서 낸 값을 돌려받으므로 그만큼 더 부를 수 있다.
    const { userId: leader, amount } = leadingBid(live);
    return {
      ...views.open(live),
      bids: views.bids(live),
      points,
      maxBid: points + (leader === userId ? amount : 0),
    };
  }
  const stored = await tx.contestRecord.findUnique({
    where: { worldId_kind_number: { worldId: world.id, kind: 'unique', number: auctionId } },
    select: { data: true },
  });
  if (!stored) throw new TRPCError({ code: 'NOT_FOUND', message: '없는 경매입니다.' });
  const record = uniqueAuctionRecordSchema.parse(stored.data);
  return { ...views.finished(record), bids: views.bids(record.auction), points, maxBid: points };
}

export async function auctionBoard(snapshot: ContestSnapshot): Promise<AuctionBoard> {
  const { tx, world, state, contest, me, allow, base } = snapshot;
  const { amount, startBidPercent, finishBidPercent, finishOverStartPercent, turns, keep, bidKeep } =
    contest.config.auction;
  const person = await personViews(
    tx,
    world.id,
    contest.auction.open.flatMap((row) => [row.host?.id, row.highest?.generalId]),
  );
  const open = [...contest.auction.open]
    .sort((a, b) => a.closesTick - b.closesTick || a.id - b.id)
    .map((row): AuctionRow => {
      const { highest } = row;
      return {
        id: row.id,
        kind: row.kind,
        host: row.host && person(row.host),
        lot: { resource: auctionLot(row.kind), amount: row.amount },
        pay: auctionPay(row.kind),
        startBid: row.startBid,
        finishBid: row.finishBid,
        highest: highest && {
          person: person({ id: highest.generalId, name: highest.name }),
          amount: highest.amount,
          mine: me !== null && isPayee(state, highest.generalId, me),
          at: timeOf(world, highest.tick),
        },
        unitPrice: highest && twoPlaces(highest.amount / row.amount),
        opened: timeOf(world, row.openedTick),
        closes: timeOf(world, row.closesTick),
        nextBid: nextAuctionBid(row),
        hostedByMe: me !== null && isPayee(state, row.host?.id, me),
        canBid: allow((id, tick) => checkAuctionBid(state, id, { auctionId: row.id }, tick)),
      };
    });
  return {
    ...base,
    rules: {
      amount: { ...amount },
      startBidPercent: { ...startBidPercent },
      finishBidPercent: { ...finishBidPercent },
      finishOverStartPercent,
      turns: { ...turns },
      keep: { ...keep },
      bidKeep,
    },
    canOpen: allow((id, tick) => checkAuctionOpen(state, id, tick)),
    buyRice: open.filter((row) => row.kind === 'buyRice'),
    sellRice: open.filter((row) => row.kind === 'sellRice'),
    recent: (await auctionHistory(tx, world)).rows,
    unique: await uniqueBoard(snapshot),
  };
}
