import { adminProcedure } from '../admin/role';
import {
  closeSurvey,
  commentSurvey,
  createSurvey,
  listComments,
  listSurveys,
  surveyCommentInput,
  surveyCreateInput,
  surveyInput,
  surveyUpdateInput,
  surveyVoteInput,
  updateSurvey,
  voteSurvey,
} from '../affairs/survey';
import { worldInput } from '../queries';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';

export const surveyRouter = router({
  list: protectedProcedure.input(worldInput).query(({ ctx, input }) => listSurveys(ctx, input.worldId)),
  comments: protectedProcedure.input(surveyInput).query(({ ctx, input }) => listComments(ctx, input)),
  vote: worldVerifiedProcedure.input(surveyVoteInput).mutation(({ ctx, input }) => voteSurvey(ctx, input)),
  comment: worldVerifiedProcedure.input(surveyCommentInput).mutation(({ ctx, input }) => commentSurvey(ctx, input)),
  create: adminProcedure.input(surveyCreateInput).mutation(({ ctx, input }) => createSurvey(ctx, input)),
  update: adminProcedure.input(surveyUpdateInput).mutation(({ ctx, input }) => updateSurvey(ctx, input)),
  close: adminProcedure.input(surveyInput).mutation(({ ctx, input }) => closeSurvey(ctx, input)),
});
