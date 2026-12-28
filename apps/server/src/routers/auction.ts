import type { ContestDisabled, UniqueAuctionDetail } from '@opensamguk/shared';
import { TRPCError } from '@trpc/server';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';
import { readContest, readContestRecords, readContestRequest, submitContestInput } from '../contest/access';
import { auctionBoard, auctionHistory, uniqueAuctionDetail } from '../contest/auctionViews';
import {
  auctionBidInput,
  auctionOpenInput,
  contestHistoryInput,
  contestRequestInput,
  contestWorldInput,
  uniqueAuctionDetailInput,
  uniqueAuctionOpenInput,
} from '../contest/schemas';

const KINDS = ['auction.open', 'auction.bid', 'auction.unique'] as const;

export const auctionRouter = router({
  list: protectedProcedure
    .input(contestWorldInput)
    .query(({ ctx, input }) => readContest(ctx, input.worldId, KINDS, auctionBoard)),
  uniqueDetail: protectedProcedure
    .input(uniqueAuctionDetailInput)
    .query(async ({ ctx, input }): Promise<UniqueAuctionDetail> => {
      const detail: UniqueAuctionDetail | ContestDisabled = await readContest(ctx, input.worldId, KINDS, (snapshot) =>
        uniqueAuctionDetail(snapshot, input.auctionId),
      );
      if ('enabled' in detail) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: detail.reason });
      return detail;
    }),
  history: protectedProcedure
    .input(contestHistoryInput)
    .query(({ ctx, input }) =>
      readContestRecords(ctx, input.worldId, (tx, world) => auctionHistory(tx, world, input.before)),
    ),
  open: worldVerifiedProcedure.input(auctionOpenInput).mutation(({ ctx, input }) =>
    submitContestInput(ctx, input, 'auction.open', {
      kind: input.kind,
      amount: input.amount,
      turns: input.turns,
      startBid: input.startBid,
      finishBid: input.finishBid,
    }),
  ),
  bid: worldVerifiedProcedure.input(auctionBidInput).mutation(({ ctx, input }) =>
    submitContestInput(ctx, input, 'auction.bid', {
      auctionId: input.auctionId,
      amount: input.amount,
      ...(input.extend === undefined ? {} : { extend: input.extend }),
    }),
  ),
  openUnique: worldVerifiedProcedure
    .input(uniqueAuctionOpenInput)
    .mutation(({ ctx, input }) =>
      submitContestInput(ctx, input, 'auction.unique', { itemKey: input.itemKey, amount: input.amount }),
    ),
  request: protectedProcedure
    .input(contestRequestInput)
    .query(({ ctx, input }) => readContestRequest(ctx, input.worldId, input.requestId, KINDS)),
});
