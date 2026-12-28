import { TRPCError } from '@trpc/server';
import { adminProcedure } from '../admin/role';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';
import { readContest, readContestRecords, readContestRequest, submitContestInput } from '../contest/access';
import {
  contestHistoryInput,
  contestRequestInput,
  contestWorldInput,
  tournamentAutoInput,
  tournamentBetInput,
  tournamentCancelInput,
  tournamentDetailInput,
  tournamentJoinInput,
} from '../contest/schemas';
import {
  tournamentBetting,
  tournamentBoard,
  tournamentDetail,
  tournamentHistory,
  tournamentRankings,
} from '../contest/tournamentViews';

const BOARD_KINDS = ['tournament.join', 'tournament.auto', 'tournament.start', 'tournament.cancel'] as const;

export const tournamentRouter = router({
  current: protectedProcedure
    .input(contestWorldInput)
    .query(({ ctx, input }) => readContest(ctx, input.worldId, BOARD_KINDS, tournamentBoard)),
  betting: protectedProcedure
    .input(contestWorldInput)
    .query(({ ctx, input }) => readContest(ctx, input.worldId, ['tournament.bet'], tournamentBetting)),
  rankings: protectedProcedure
    .input(contestWorldInput)
    .query(({ ctx, input }) => readContestRecords(ctx, input.worldId, tournamentRankings)),
  history: protectedProcedure
    .input(contestHistoryInput)
    .query(({ ctx, input }) =>
      readContestRecords(ctx, input.worldId, (tx, world) => tournamentHistory(tx, world, input.before)),
    ),
  detail: protectedProcedure.input(tournamentDetailInput).query(({ ctx, input }) =>
    readContestRecords(ctx, input.worldId, async (tx, world) => {
      const detail = await tournamentDetail(tx, world, input.seq);
      if (!detail) throw new TRPCError({ code: 'NOT_FOUND', message: '끝난 대회의 기록이 없습니다.' });
      return detail;
    }),
  ),
  join: worldVerifiedProcedure
    .input(tournamentJoinInput)
    .mutation(({ ctx, input }) => submitContestInput(ctx, input, 'tournament.join', { seq: input.seq })),
  setAuto: worldVerifiedProcedure
    .input(tournamentAutoInput)
    .mutation(({ ctx, input }) => submitContestInput(ctx, input, 'tournament.auto', { enabled: input.enabled })),
  placeBet: worldVerifiedProcedure.input(tournamentBetInput).mutation(({ ctx, input }) =>
    submitContestInput(ctx, input, 'tournament.bet', {
      seq: input.seq,
      targetId: input.targetId,
      amount: input.amount,
    }),
  ),
  start: adminProcedure
    .input(contestRequestInput)
    .mutation(({ ctx, input }) => submitContestInput(ctx, input, 'tournament.start', {})),
  cancel: adminProcedure
    .input(tournamentCancelInput)
    .mutation(({ ctx, input }) => submitContestInput(ctx, input, 'tournament.cancel', { seq: input.seq })),
  request: protectedProcedure
    .input(contestRequestInput)
    .query(({ ctx, input }) =>
      readContestRequest(ctx, input.worldId, input.requestId, [...BOARD_KINDS, 'tournament.bet']),
    ),
});
