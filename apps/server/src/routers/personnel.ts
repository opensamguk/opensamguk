import { TRPCError } from '@trpc/server';
import {
  cityOfficeVolunteerAction,
  cityOfficeVolunteerEligibility,
  cityOfficeVolunteerInfo,
  isLocalOffice,
  localOfficeTitle,
  nowTick,
} from '@opensamguk/rules';
import { z } from 'zod';
import { protectedProcedure, router, worldVerifiedProcedure } from '../trpc';
import { requireGeneral, readView, worldInput } from '../game/queries';
import { readPersonnelBoard } from '../game/personnelQueries';
import { readPersonnelRecent, readPersonnelRequest } from '../game/personnelRequests';
import { submitAndWaitPersonnel, withPersonnel } from '../game/personnelApi';
import { worldClock } from '../queries';

const requestInput = worldInput.extend({ requestId: z.uuid() });
const generalId = z.number().int().positive().max(2_147_483_647);
export const personnelRouter = router({
  officers: protectedProcedure.input(worldInput).query(({ ctx, input }) =>
    withPersonnel(ctx, input.worldId, async (tx, ready, world) => ({
      ...(await readPersonnelBoard(
        tx,
        { worldId: input.worldId, userId: ctx.user.id, tick: nowTick(worldClock(world), ctx.now) },
        true,
        true,
        ready.localOfficeMinimum,
        true,
      )),
    })),
  ),
  volunteers: protectedProcedure.input(worldInput).query(({ ctx, input }) =>
    withPersonnel(ctx, input.worldId, async (tx, _ready, world) => {
      const actor = await requireGeneral(tx, world.id, ctx.user.id);
      if (actor.nationId === null || actor.removedAt !== null)
        throw new TRPCError({ code: 'FORBIDDEN', message: '국가에 소속되어야 합니다.' });
      const state = await readView(tx, world.id);
      const tick = nowTick(worldClock(world), ctx.now);
      const requests = Object.values(state.cityOfficeVolunteers!.requests);
      const canDecide = actor.officerLevel >= 5;
      return {
        actorId: actor.id,
        tick,
        canDecide,
        requests: requests
          .filter((request) => request.nationId === actor.nationId && (canDecide || request.userId === ctx.user.id))
          .map((request) => cityOfficeVolunteerInfo(state, request)),
        choices: ([4, 3, 2] as const).map((officerLevel) => ({
          officerLevel,
          title: localOfficeTitle(officerLevel, state.cities[actor.cityKey], state.nations[actor.nationId!]),
          ...cityOfficeVolunteerEligibility(state, actor.id, officerLevel, tick),
        })),
      };
    }),
  ),
  volunteer: worldVerifiedProcedure
    .input(requestInput.extend({ action: cityOfficeVolunteerAction }).strict())
    .mutation(({ ctx, input }) =>
      submitAndWaitPersonnel(ctx, {
        worldId: input.worldId,
        requestId: input.requestId,
        kind: 'personnel.volunteer',
        payload: input.action,
      }),
    ),
  appoint: worldVerifiedProcedure
    .input(
      requestInput
        .extend({
          generalId,
          officerLevel: z.number().int().min(2).max(11),
          cityKey: generalId.optional(),
          expectedHolderId: generalId.nullable().optional(),
        })
        .refine((input) =>
          isLocalOffice(input.officerLevel)
            ? input.cityKey !== undefined
            : input.cityKey === undefined && input.expectedHolderId === undefined,
        ),
    )
    .mutation(({ ctx, input }) =>
      submitAndWaitPersonnel(ctx, {
        worldId: input.worldId,
        requestId: input.requestId,
        kind: 'personnel.appoint',
        payload: {
          generalId: input.generalId,
          officerLevel: input.officerLevel,
          ...(input.cityKey === undefined ? {} : { cityKey: input.cityKey }),
          ...(input.expectedHolderId === undefined ? {} : { expectedHolderId: input.expectedHolderId }),
        },
      }),
    ),
  dismiss: worldVerifiedProcedure.input(requestInput.extend({ generalId })).mutation(({ ctx, input }) =>
    submitAndWaitPersonnel(ctx, {
      worldId: input.worldId,
      requestId: input.requestId,
      kind: 'personnel.dismiss',
      payload: { generalId: input.generalId },
    }),
  ),
  expel: worldVerifiedProcedure.input(requestInput.extend({ generalId })).mutation(({ ctx, input }) =>
    submitAndWaitPersonnel(ctx, {
      worldId: input.worldId,
      requestId: input.requestId,
      kind: 'personnel.expel',
      payload: { generalId: input.generalId },
    }),
  ),
  request: protectedProcedure
    .input(requestInput)
    .query(({ ctx, input }) =>
      withPersonnel(ctx, input.worldId, (tx, ready) =>
        readPersonnelRequest(tx, ready, { ...input, userId: ctx.user.id }),
      ),
    ),
  recent: protectedProcedure
    .input(worldInput)
    .query(({ ctx, input }) =>
      withPersonnel(ctx, input.worldId, (tx, ready) =>
        readPersonnelRecent(tx, ready, { worldId: input.worldId, userId: ctx.user.id, now: ctx.now }),
      ),
    ),
});
