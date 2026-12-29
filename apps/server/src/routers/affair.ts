import { AFFAIR_KINDS, affairPayloads, INVASION_KIND, invasionPayloadSchema } from '@opensamguk/rules';
import { SIMPLE_AFFAIRS } from '@opensamguk/shared';
import { z } from 'zod';
import { readAffairRequest, readAffairs, readCandidates, submitAffair } from '../affairs/access';
import { entityKey, worldInput } from '../queries';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';

const action = z.discriminatedUnion('type', [
  z.strictObject({ type: z.enum(SIMPLE_AFFAIRS) }),
  affairPayloads[AFFAIR_KINDS.dropItem].extend({ type: z.literal('dropItem') }),
  affairPayloads[AFFAIR_KINDS.checkOwner].extend({ type: z.literal('checkOwner') }),
  affairPayloads[AFFAIR_KINDS.repick].extend({ type: z.literal('repick') }),
  affairPayloads[AFFAIR_KINDS.portrait].extend({ type: z.literal('portrait') }),
  invasionPayloadSchema.extend({ type: z.literal('invade') }),
]);
export const affairRouter = router({
  status: protectedProcedure.input(worldInput).query(({ ctx, input }) => readAffairs(ctx, input.worldId)),
  candidates: protectedProcedure.input(worldInput).query(({ ctx, input }) => readCandidates(ctx, input.worldId)),
  submit: worldVerifiedProcedure
    .input(worldInput.extend({ requestId: z.uuid(), expectedGeneralId: entityKey, action }).strict())
    .mutation(({ ctx, input }) => {
      const { type, ...payload } = input.action;
      return submitAffair(ctx, input, type === 'invade' ? INVASION_KIND : AFFAIR_KINDS[type], payload);
    }),
  request: protectedProcedure
    .input(worldInput.extend({ requestId: z.uuid() }).strict())
    .query(({ ctx, input }) => readAffairRequest(ctx, input.worldId, input.requestId)),
});
