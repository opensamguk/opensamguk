import { z } from 'zod';
import {
  actOnProposal,
  createProposal,
  listProposals,
  proposalActInput,
  proposalCreateInput,
  proposalOptions,
} from '../admin/worldProposals';
import { protectedProcedure, router, verifiedProcedure } from '../trpc';

export const worldProposalRouter = router({
  list: protectedProcedure.input(z.void()).query(({ ctx }) => listProposals(ctx)),
  options: protectedProcedure.input(z.void()).query(({ ctx }) => proposalOptions(ctx)),
  create: verifiedProcedure.input(proposalCreateInput).mutation(({ ctx, input }) => createProposal(ctx, input)),
  act: verifiedProcedure.input(proposalActInput).mutation(({ ctx, input }) => actOnProposal(ctx, input)),
});
