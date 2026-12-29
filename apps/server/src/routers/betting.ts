import { TRPCError } from '@trpc/server';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';
import { readContest, readContestRequest, submitContestInput } from '../contest/access';
import { nationBettingBoard, nationBettingDetail } from '../contest/bettingViews';
import { contestRequestInput, contestWorldInput, nationBetInput, nationBettingDetailInput } from '../contest/schemas';

export const bettingRouter = router({
  list: protectedProcedure
    .input(contestWorldInput)
    .query(({ ctx, input }) => readContest(ctx, input.worldId, ['betting.place'], nationBettingBoard)),
  detail: protectedProcedure.input(nationBettingDetailInput).query(({ ctx, input }) =>
    readContest(ctx, input.worldId, ['betting.place'], async (snapshot) => {
      const detail = await nationBettingDetail(snapshot, input.bettingId);
      if (!detail) throw new TRPCError({ code: 'NOT_FOUND', message: '없는 베팅입니다' });
      return detail;
    }),
  ),
  place: worldVerifiedProcedure.input(nationBetInput).mutation(({ ctx, input }) =>
    submitContestInput(ctx, input, 'betting.place', {
      bettingId: input.bettingId,
      selection: input.selection,
      amount: input.amount,
    }),
  ),
  request: protectedProcedure
    .input(contestRequestInput)
    .query(({ ctx, input }) => readContestRequest(ctx, input.worldId, input.requestId, ['betting.place'])),
});
