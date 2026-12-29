import { z } from 'zod';
import { adminProcedure } from '../admin/role';
import { resourceEditorAccess } from '../resourceAdmin/access';
import { router } from '../trpc';
import { notifySessionClosed } from '@opensamguk/db';
import { createAdminSanction, createSanctionInput, liftAdminSanction, liftSanctionInput } from '../admin/sanctionStore';
import { auditListInput, getUser, getUserInput, listAudit, searchUsers, searchUsersInput } from '../admin/read';
import { issuePasswordResetLink, passwordResetLinkInput } from '../admin/passwordReset';
import { listAdminWorlds } from '../admin/worlds';
import { investigateShared, investigateSharedInput } from '../admin/investigation';
import { requestWorldCreateInput, worldCreateStatusInput } from '@opensamguk/rules';
import { requestWorldCreate, getWorldCreateRequest } from '../admin/worldCreate';
import { creationOptionsInput, getWorldCreationOptions } from '../admin/worldCreateOptions';
import { creationVersionsInput, getWorldCreationVersions } from '../admin/worldCreationVersions';
import { requestWorldReset, getWorldResetRequest } from '../admin/worldReset';
import { requestWorldResetInput, worldResetRequestInput } from '@opensamguk/rules';

import { requestWorldEnd, requestWorldEndInput, getWorldEndRequest, worldEndRequestInput } from '../admin/worldEnd';
import {
  requestSettingInput,
  settingRequestInput,
  worldSettingsInput,
  settingRequestProcedure,
  requestWorldSetting,
  getWorldSettingRequest,
  getWorldSettings,
} from '../admin/settings';
import {
  adminEditorInput,
  adminGeneralInput,
  adminGeneralRecordsInput,
  adminNationRecordsInput,
  adminBattlesInput,
  readAdminGeneral,
  readAdminGeneralLogs,
  readAdminGeneralInputs,
  readAdminNationLogs,
  readAdminBattles,
  readAdminEditor,
} from '../admin/gameRead';
import {
  requestAdminGame,
  getAdminGameRequest,
  adminGameRequestInput,
  adminGameRequestStatusInput,
  adminGameRequestProcedure,
} from '../admin/game';
import {
  requestWorldClock,
  requestWorldClockInput,
  getWorldClockRequest,
  worldClockRequestInput,
} from '../admin/worldActions';
import {
  listAdminNotices,
  changeAdminNotice,
  noticeListInput,
  noticeCreateInput,
  noticeUpdateInput,
  noticeHideInput,
} from '../admin/notices';

import { adminPortraitInput, adminPortraitListInput, listPortraits, managePortrait } from '../auth/profileStore';
import { decideProposal, proposalDecideInput, proposalPolicyInput, setProposalPolicy } from '../admin/worldProposals';
import { getReleaseStatus, releaseRequestInput, releaseStatusInput, requestRelease } from '../admin/releases';

export const adminRouter = router({
  worldProposal: router({
    decide: adminProcedure.input(proposalDecideInput).mutation(({ ctx, input }) => decideProposal(ctx, input)),
    setPolicy: adminProcedure.input(proposalPolicyInput).mutation(({ ctx, input }) => setProposalPolicy(ctx, input)),
  }),
  portrait: router({
    list: adminProcedure.input(adminPortraitListInput).query(({ ctx, input }) => listPortraits(ctx, input)),
    manage: adminProcedure.input(adminPortraitInput).mutation(({ ctx, input }) => managePortrait(ctx, input)),
  }),
  release: router({
    status: adminProcedure
      .input(releaseStatusInput)
      .query(({ ctx, input }) => getReleaseStatus(ctx, input.expectedUserId)),
    request: adminProcedure.input(releaseRequestInput).mutation(({ ctx, input }) => requestRelease(ctx, input)),
  }),
  game: router({
    editor: adminProcedure.input(adminEditorInput).query(({ ctx, input }) => readAdminEditor(ctx, input)),
    general: adminProcedure.input(adminGeneralInput).query(({ ctx, input }) => readAdminGeneral(ctx, input)),
    generalLogs: adminProcedure
      .input(adminGeneralRecordsInput)
      .query(({ ctx, input }) => readAdminGeneralLogs(ctx, input)),
    generalInputs: adminProcedure
      .input(adminGeneralRecordsInput)
      .query(({ ctx, input }) => readAdminGeneralInputs(ctx, input)),
    nationLogs: adminProcedure
      .input(adminNationRecordsInput)
      .query(({ ctx, input }) => readAdminNationLogs(ctx, input)),
    battles: adminProcedure.input(adminBattlesInput).query(({ ctx, input }) => readAdminBattles(ctx, input)),
    request: adminGameRequestProcedure
      .input(adminGameRequestInput)
      .mutation(({ ctx, input }) => requestAdminGame(ctx, input)),
    requestStatus: adminProcedure
      .input(adminGameRequestStatusInput)
      .query(({ ctx, input }) => getAdminGameRequest(ctx, input)),
  }),
  whoami: adminProcedure.input(z.void()).query(({ ctx }) =>
    ctx.db.$transaction(async (tx) => {
      const { resourceEditor } = await resourceEditorAccess(tx, ctx, false);
      return { admin: true as const, resourceEditor };
    }),
  ),
  investigate: router({
    shared: adminProcedure.input(investigateSharedInput).query(({ ctx, input }) => investigateShared(ctx, input)),
  }),
  world: router({
    settings: adminProcedure.input(worldSettingsInput).query(({ ctx, input }) => getWorldSettings(ctx, input)),
    requestSetting: settingRequestProcedure
      .input(requestSettingInput)
      .mutation(({ ctx, input }) => requestWorldSetting(ctx, input)),
    settingRequest: adminProcedure
      .input(settingRequestInput)
      .query(({ ctx, input }) => getWorldSettingRequest(ctx, input)),
    creationOptions: adminProcedure
      .input(creationOptionsInput)
      .query(({ ctx, input }) => getWorldCreationOptions(ctx, input)),
    creationVersions: adminProcedure
      .input(creationVersionsInput)
      .query(({ ctx, input }) => getWorldCreationVersions(ctx, input)),
    create: adminProcedure.input(requestWorldCreateInput).mutation(({ ctx, input }) => requestWorldCreate(ctx, input)),
    createStatus: adminProcedure
      .input(worldCreateStatusInput)
      .query(({ ctx, input }) => getWorldCreateRequest(ctx, input)),
    list: adminProcedure.input(z.void()).query(({ ctx }) => listAdminWorlds(ctx)),
    requestEnd: adminProcedure.input(requestWorldEndInput).mutation(({ ctx, input }) => requestWorldEnd(ctx, input)),
    endRequest: adminProcedure.input(worldEndRequestInput).query(({ ctx, input }) => getWorldEndRequest(ctx, input)),
    requestReset: adminProcedure
      .input(requestWorldResetInput)
      .mutation(({ ctx, input }) => requestWorldReset(ctx, input)),
    resetRequest: adminProcedure
      .input(worldResetRequestInput)
      .query(({ ctx, input }) => getWorldResetRequest(ctx, input)),
    requestClock: adminProcedure
      .input(requestWorldClockInput)
      .mutation(({ ctx, input }) => requestWorldClock(ctx, input)),
    clockRequest: adminProcedure
      .input(worldClockRequestInput)
      .query(({ ctx, input }) => getWorldClockRequest(ctx, input)),
  }),
  notice: router({
    list: adminProcedure.input(noticeListInput).query(({ ctx, input }) => listAdminNotices(ctx, input)),
    create: adminProcedure
      .input(noticeCreateInput)
      .mutation(({ ctx, input }) => changeAdminNotice(ctx, { kind: 'create', input })),
    update: adminProcedure
      .input(noticeUpdateInput)
      .mutation(({ ctx, input }) => changeAdminNotice(ctx, { kind: 'update', input })),
    hide: adminProcedure
      .input(noticeHideInput)
      .mutation(({ ctx, input }) => changeAdminNotice(ctx, { kind: 'hide', input })),
  }),
  user: router({
    get: adminProcedure.input(getUserInput).query(({ ctx, input }) => getUser(ctx, input)),
    search: adminProcedure
      .input(searchUsersInput)
      .query(({ ctx, input }) => searchUsers(ctx.db, ctx.user.id, input, ctx.now)),
    issuePasswordResetLink: adminProcedure
      .input(passwordResetLinkInput)
      .mutation(({ ctx, input }) => issuePasswordResetLink(ctx, input)),
  }),
  audit: router({
    list: adminProcedure.input(auditListInput).query(({ ctx, input }) => listAudit(ctx.db, ctx.user.id, input)),
  }),
  sanction: router({
    create: adminProcedure.input(createSanctionInput).mutation(async ({ ctx, input }) => {
      const result = await createAdminSanction(ctx, input);
      for (const sessionId of result.closedSessionIds) {
        ctx.closeSession?.(sessionId);
        await notifySessionClosed(ctx.db, sessionId, () => ctx.reply.log.warn('실시간 알림 전송 실패'));
      }
      return { sanctionId: result.sanctionId };
    }),
    lift: adminProcedure.input(liftSanctionInput).mutation(({ ctx, input }) => liftAdminSanction(ctx, input)),
  }),
});
