import { z } from 'zod';
import {
  actOnProposal,
  createProposal,
  listProposals,
  proposalActInput,
  proposalCreateInput,
  proposalListInput,
  proposalOptions,
} from '../admin/worldProposals';
import { protectedProcedure, router, verifiedProcedure } from '../trpc';

export const worldProposalRouter = router({
  list: protectedProcedure.input(proposalListInput).query(({ ctx, input }) => listProposals(ctx, input)),
  options: protectedProcedure.input(z.void()).query(({ ctx }) => proposalOptions(ctx)),
  create: verifiedProcedure.input(proposalCreateInput).mutation(({ ctx, input }) => createProposal(ctx, input)),
  act: verifiedProcedure.input(proposalActInput).mutation(({ ctx, input }) => actOnProposal(ctx, input)),
});
