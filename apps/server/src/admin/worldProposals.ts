import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { TRPCError } from '@trpc/server';
import type { Prisma } from '@opensamguk/db';
import { requestWorldCreateInput } from '@opensamguk/rules';
import { z } from 'zod';
import { lockActiveUser } from '../auth/profileStore';
import type { Context } from '../context';
import { databaseTime } from '../messaging';
import { requireCurrentAdmin } from './access';
import { createWorldRequest } from './worldCreate';
import { loadCreationProfiles, type AvailableCreationProfile } from './worldCreateOptions';

// 사용자의 새 월드 신청(INT-32). 신청은 표에만 쌓이고, 받아들일 때 관리자 이름의 월드 생성 요청이 된다.
type Ctx = Context & { user: { id: string } };
type Tx = Prisma.TransactionClient;
const DAY = 86_400_000;
const MAX_PENDING = 100;
const conflict = (message: string) => new TRPCError({ code: 'CONFLICT', message });

export const proposalCreateInput = z.strictObject({
  profileId: z.string().min(1).max(100),
  presetKey: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(40),
  turnTermMinutes: z.number().int().min(1).max(1440),
  endYear: z.number().int().min(1).max(10_000).nullable(),
});
export const proposalActInput = z.strictObject({ id: z.uuid(), action: z.enum(['endorse', 'withdraw']) });
export const proposalDecideInput = z.strictObject({
  id: z.uuid(),
  action: z.enum(['accept', 'reject']),
  reason: z.string().trim().max(200),
});
export const proposalPolicyInput = z.strictObject({
  enabled: z.boolean(),
  lifetimeDays: z.number().int().min(1).max(365),
  /** null이면 관리자만 받아들인다. 수를 정하면 그만큼 추천이 모일 때 저절로 받아들인다. */
  endorsementThreshold: z.number().int().min(1).max(10_000).nullable(),
});

const storedInput = z.strictObject({
  name: z.string(),
  presetKey: z.string(),
  turnTermMinutes: z.number(),
  endYear: z.number().nullable(),
  scenarioKey: z.string(),
  mapKey: z.string(),
  unitSetKey: z.string(),
  statRulesKey: z.string(),
  portraitMapKey: z.string(),
  featureProfileKey: z.string().optional(),
});

async function lockPolicy(tx: Tx) {
  // 신청, 추천, 결정을 한 줄로 세워 같은 신청을 두 번 받아들이지 않는다. 교착을 막으려고 계정보다 먼저 잠근다.
  await tx.$queryRaw`SELECT id FROM "WorldProposalPolicy" WHERE id = 'default' FOR UPDATE`;
  const policy = await tx.worldProposalPolicy.findUniqueOrThrow({ where: { id: 'default' } });
  const now = await databaseTime(tx);
  // 처리된 때는 만료 시각이다. 목록은 아직 여기를 거치지 않은 신청도 같은 시각으로 보인다.
  await tx.$executeRaw`
    UPDATE "WorldProposal" SET status = 'EXPIRED', "decidedAt" = "expiresAt"
    WHERE status = 'PENDING' AND "expiresAt" <= ${now}`;
  return { policy, now };
}

/** 받아들인다. 월드 생성 요청은 결정한 관리자 이름으로 남는다. */
async function reserve(tx: Tx, proposal: { id: string; input: unknown }, adminId: string, now: Date) {
  const request = await createWorldRequest(
    tx,
    adminId,
    requestWorldCreateInput.parse({
      ...storedInput.parse(proposal.input),
      expectedUserId: adminId,
      idempotencyKey: randomUUID(),
    }),
  );
  await tx.worldProposal.update({
    where: { id: proposal.id },
    data: { status: 'RESERVED', createRequestId: request.requestId, decidedBy: adminId, decidedAt: now },
  });
}

const active = { user: { status: 'ACTIVE' as const } };
/** 추천이 정한 수에 닿은 신청을 오래된 것부터 받아들인다. 기준을 정한 관리자가 물러났으면 기다린다. */
async function reserveEndorsed(
  tx: Tx,
  policy: { enabled: boolean; endorsementThreshold: number | null; updatedBy: string | null },
  now: Date,
) {
  if (!policy.enabled || policy.endorsementThreshold === null || !policy.updatedBy) return;
  const admin = await tx.user.findFirst({
    where: { id: policy.updatedBy, role: 'ADMIN', status: 'ACTIVE' },
    select: { id: true },
  });
  if (!admin) return;
  const pending = await tx.worldProposal.findMany({
    where: { status: 'PENDING', requester: { status: 'ACTIVE' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, input: true, _count: { select: { endorsements: { where: active } } } },
  });
  for (const row of pending)
    if (row._count.endorsements >= policy.endorsementThreshold) await reserve(tx, row, admin.id, now);
}

const RESULTS = 20;
/** 앞쪽 응답의 nextResult를 before에 넣으면 그보다 오래된 결과를 준다. */
export const proposalListInput = z.strictObject({
  before: z.strictObject({ at: z.iso.datetime(), id: z.uuid() }).nullable(),
});

/** 기다리는 신청은 모두 준다(접수가 MAX_PENDING에서 멈춘다). 처리된 것은 쪽으로 나눠 따로 준다. */
export const listProposals = (ctx: Ctx, { before }: z.infer<typeof proposalListInput>) =>
  ctx.db.$transaction(
    async (tx) => {
      const { enabled, lifetimeDays, endorsementThreshold } = await tx.worldProposalPolicy.findUniqueOrThrow({
        where: { id: 'default' },
      });
      const now = await databaseTime(tx);
      const include = {
        requester: { select: { nickname: true } },
        createRequest: { select: { status: true, worldId: true } },
        endorsements: { where: { userId: ctx.user.id }, select: { userId: true } },
        _count: { select: { endorsements: { where: active } } },
      } satisfies Prisma.WorldProposalInclude;
      const pending = await tx.worldProposal.findMany({
        where: { status: 'PENDING', expiresAt: { gt: now } },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        include,
      });
      const at = before && new Date(before.at);
      // 받아들인 것과 내 신청의 결과는 보름 동안 보인다.
      const since = new Date(now.getTime() - 15 * DAY);
      const decided = await tx.worldProposal.findMany({
        where: {
          decidedAt: { gt: since },
          AND: [
            { OR: [{ status: 'RESERVED' }, { status: { in: ['REJECTED', 'EXPIRED'] }, requestedBy: ctx.user.id }] },
            at ? { OR: [{ decidedAt: { lt: at } }, { decidedAt: at, id: { gt: before.id } }] } : {},
          ],
        },
        orderBy: [{ decidedAt: 'desc' }, { id: 'asc' }],
        take: RESULTS + 1,
        include,
      });
      // 기한이 지난 신청은 다음 신청이나 추천이 와야 EXPIRED로 바뀐다. 그 전에도 만료로 보인다.
      const overdue = await tx.worldProposal.findMany({
        where: {
          status: 'PENDING',
          requestedBy: ctx.user.id,
          expiresAt: { gt: since, lte: now },
          ...(at ? { OR: [{ expiresAt: { lt: at } }, { expiresAt: at, id: { gt: before.id } }] } : {}),
        },
        include,
      });
      const settled = [
        ...decided,
        ...overdue.map((row) => ({ ...row, status: 'EXPIRED' as const, decidedAt: row.expiresAt })),
      ].sort((a, b) => b.decidedAt!.getTime() - a.decidedAt!.getTime() || (a.id < b.id ? -1 : 1));
      const view = (row: (typeof pending)[number]) => {
        const { name, presetKey, turnTermMinutes, endYear } = storedInput.parse(row.input);
        return {
          id: row.id,
          status: row.status,
          requester: row.requester.nickname,
          mine: row.requestedBy === ctx.user.id,
          scenarioTitle: row.scenarioTitle,
          name,
          presetKey,
          turnTermMinutes,
          endYear,
          createdAt: row.createdAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
          endorsements: row._count.endorsements,
          endorsed: row.endorsements.length > 0,
          reason: row.requestedBy === ctx.user.id ? row.reason : null,
          creation: row.createRequest,
        };
      };
      const results = settled
        .slice(0, RESULTS)
        .map((row) => ({ ...view(row), decidedAt: row.decidedAt!.toISOString() }));
      const last = results.at(-1);
      return {
        policy: { enabled, lifetimeDays, endorsementThreshold },
        rows: pending.map(view),
        results,
        nextResult: settled.length > RESULTS && last ? { at: last.decidedAt, id: last.id } : null,
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );

const available = async (tx: Tx) =>
  (await loadCreationProfiles(tx, true, () => {})).filter(
    (profile): profile is AvailableCreationProfile => profile.available,
  );

/** 고를 수 있는 시나리오다. 규칙은 모두 켜지므로 시나리오, 진행 방식, 턴 간격, 끝나는 해만 고른다. */
export const proposalOptions = (ctx: Ctx) =>
  ctx.db.$transaction(
    async (tx) =>
      (await available(tx)).map((profile) => ({
        id: profile.id,
        title: profile.label,
        startYear: profile.startYear,
        nations: profile.counts.nations,
        generals: profile.counts.generals,
        suggestedEndYear: profile.suggestedEndYear,
        presets: profile.presets.map(({ key, label, turnTermMinutes }) => ({ key, label, turnTermMinutes })),
      })),
    { isolationLevel: 'RepeatableRead' },
  );

export function createProposal(ctx: Ctx, input: z.infer<typeof proposalCreateInput>) {
  const decision = ctx.rateLimiter.consume([
    { namespace: 'worldProposal.create.user', key: ctx.user.id, limit: 10, windowMs: 3_600_000 },
  ]);
  if (!decision.allowed) {
    ctx.reply.header('Retry-After', String(decision.retryAfterSeconds));
    throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '잠시 뒤 다시 요청하세요.' });
  }
  return ctx.db.$transaction(async (tx) => {
    const { policy, now } = await lockPolicy(tx);
    await lockActiveUser(tx, ctx.user.id);
    if (!policy.enabled) throw conflict('지금은 월드 신청을 받지 않습니다.');
    const profile = (await available(tx)).find((row) => row.id === input.profileId);
    if (!profile?.presets.some((preset) => preset.key === input.presetKey))
      throw new TRPCError({ code: 'BAD_REQUEST', message: '시나리오와 진행 방식을 다시 고르세요.' });
    if (input.endYear !== null && input.endYear <= profile.startYear)
      throw new TRPCError({ code: 'BAD_REQUEST', message: '끝나는 해는 시작하는 해보다 뒤여야 합니다.' });
    const { profileId, ...chosen } = input;
    const stored = storedInput.parse({
      ...chosen,
      ...profile.selection,
      ...(profile.featureProfileKey === undefined ? {} : { featureProfileKey: profile.featureProfileKey }),
    });
    const previous = await tx.worldProposal.findFirst({ where: { requestedBy: ctx.user.id, status: 'PENDING' } });
    if (previous) {
      if (isDeepStrictEqual(storedInput.parse(previous.input), stored)) return { id: previous.id };
      throw conflict('먼저 낸 신청이 아직 남아 있습니다. 거둔 뒤에 새로 신청하세요.');
    }
    if ((await tx.worldProposal.count({ where: { status: 'PENDING' } })) >= MAX_PENDING)
      throw conflict('밀린 신청이 너무 많아 지금은 더 받지 못합니다.');
    return tx.worldProposal.create({
      data: {
        requestedBy: ctx.user.id,
        profileId,
        scenarioTitle: profile.label,
        input: stored,
        createdAt: now,
        expiresAt: new Date(now.getTime() + policy.lifetimeDays * DAY),
      },
      select: { id: true },
    });
  });
}

async function pendingProposal(tx: Tx, id: string) {
  const proposal = await tx.worldProposal.findUnique({ where: { id } });
  if (!proposal) throw new TRPCError({ code: 'NOT_FOUND', message: '월드 신청을 찾을 수 없습니다.' });
  return proposal;
}
const settled = () => conflict('기한이 지났거나 이미 처리한 신청입니다.');

export function actOnProposal(ctx: Ctx, { id, action }: z.infer<typeof proposalActInput>) {
  return ctx.db.$transaction(async (tx) => {
    const { policy, now } = await lockPolicy(tx);
    await lockActiveUser(tx, ctx.user.id);
    const proposal = await pendingProposal(tx, id);
    const mine = proposal.requestedBy === ctx.user.id;
    if (action === 'withdraw') {
      if (!mine) throw new TRPCError({ code: 'FORBIDDEN', message: '내 신청만 거둘 수 있습니다.' });
      if (proposal.status === 'WITHDRAWN') return { ok: true as const };
      if (proposal.status !== 'PENDING') throw settled();
      await tx.worldProposal.update({ where: { id }, data: { status: 'WITHDRAWN', decidedAt: now } });
      return { ok: true as const };
    }
    if (mine) throw new TRPCError({ code: 'BAD_REQUEST', message: '내 신청은 추천할 수 없습니다.' });
    if (proposal.status !== 'PENDING') throw settled();
    if (!policy.enabled) throw conflict('지금은 월드 신청을 받지 않습니다.');
    await tx.worldProposalEndorsement.createMany({
      data: [{ proposalId: id, userId: ctx.user.id }],
      skipDuplicates: true,
    });
    await reserveEndorsed(tx, policy, now);
    return { ok: true as const };
  });
}

const audit = (tx: Tx, adminId: string, action: string, targetId: string, payload: Prisma.InputJsonObject) =>
  tx.auditLog.create({
    data: { actorKind: 'ADMIN', actorUserId: adminId, action, targetType: 'WorldProposal', targetId, payload },
  });

export function decideProposal(ctx: Ctx, { id, action, reason }: z.infer<typeof proposalDecideInput>) {
  if (action === 'reject' && !reason)
    throw new TRPCError({ code: 'BAD_REQUEST', message: '거절하는 사유를 적으세요.' });
  return ctx.db.$transaction(async (tx) => {
    const { now } = await lockPolicy(tx);
    const adminId = await requireCurrentAdmin(tx, ctx, true);
    const proposal = await pendingProposal(tx, id);
    if (proposal.status !== 'PENDING') throw settled();
    if (action === 'accept') await reserve(tx, proposal, adminId, now);
    else
      await tx.worldProposal.update({
        where: { id },
        data: { status: 'REJECTED', decidedBy: adminId, decidedAt: now, reason },
      });
    await audit(tx, adminId, `world.proposal.${action}`, id, { reason });
    return { ok: true as const };
  });
}

export function setProposalPolicy(ctx: Ctx, input: z.infer<typeof proposalPolicyInput>) {
  return ctx.db.$transaction(async (tx) => {
    const { now } = await lockPolicy(tx);
    const adminId = await requireCurrentAdmin(tx, ctx, true);
    const policy = await tx.worldProposalPolicy.update({
      where: { id: 'default' },
      data: { ...input, updatedBy: adminId },
    });
    await audit(tx, adminId, 'world.proposal.policy', 'default', input);
    // 기준을 낮추면 이미 모인 추천도 바로 센다.
    await reserveEndorsed(tx, policy, now);
    return { ok: true as const };
  });
}
