import { protectedProcedure, router } from '../trpc';
import { entityKey, worldInput } from '../queries';
import { inspectMemberRecords, inspectMembers } from '../game/operation';

export const inspectionRouter = router({
  members: protectedProcedure.input(worldInput).query(({ ctx, input }) => inspectMembers(ctx, input.worldId)),
  memberRecords: protectedProcedure
    .input(worldInput.extend({ generalId: entityKey }))
    .query(({ ctx, input }) => inspectMemberRecords(ctx, input.worldId, input.generalId)),
});
