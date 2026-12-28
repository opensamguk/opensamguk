import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@opensamguk/db';
import { AFFAIR_KINDS, developmentCost, SURVEY_OPTION_LIMIT, type WorldView } from '@opensamguk/rules';
import type { AffairRequestState, SurveyBoard, SurveyComment, SurveyItem } from '@opensamguk/shared';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { requireCurrentAdmin } from '../admin/access';
import type { Context } from '../context';
import { requireGeneral, requireWorld } from '../game/queries';
import { databaseTime } from '../messaging';
import { entityKey, worldInput } from '../queries';
import { readTransactionOptions } from '../readTransaction';
import { isSanctioned, requireSession, submitAffair } from './access';

type Ctx = Context & { user: { id: string } };
type Tx = Prisma.TransactionClient;
const line = (max: number) => z.string().trim().min(1).max(max);
export const surveyFields = {
  title: line(200),
  body: z.string().trim().max(5000),
  options: z
    .array(line(200))
    .min(2)
    .max(SURVEY_OPTION_LIMIT)
    .refine((rows) => new Set(rows).size === rows.length, '같은 항목이 두 번 있습니다.'),
  /** 고를 수 있는 수다. 0이면 제한이 없다. */
  multiple: z.number().int().min(0).max(SURVEY_OPTION_LIMIT),
  reveal: z.enum(['after_vote', 'after_end']),
  endsAt: z.iso.datetime().nullable(),
};
export const surveyCreateInput = worldInput.extend({ ...surveyFields, closePrevious: z.boolean() }).strict();
export const surveyUpdateInput = worldInput
  .extend({
    ...surveyFields,
    surveyId: entityKey,
    /** 고치기 시작할 때 본 설문의 판이다. 그사이 다른 관리자가 고쳤으면 덮어쓰지 않는다. */
    revision: entityKey,
  })
  .strict();
export const surveyInput = worldInput.extend({ surveyId: entityKey }).strict();
export const surveyVoteInput = surveyInput
  .extend({
    requestId: z.uuid(),
    expectedGeneralId: entityKey,
    /** 화면에서 본 설문의 판이다. 그사이 내용이 바뀌었으면 받지 않는다. */
    revision: entityKey,
    choices: z
      .array(
        z
          .number()
          .int()
          .min(0)
          .max(SURVEY_OPTION_LIMIT - 1),
      )
      .min(1)
      .max(SURVEY_OPTION_LIMIT)
      .refine((rows) => new Set(rows).size === rows.length),
  })
  .strict();
export const surveyCommentInput = surveyInput.extend({ text: line(200) }).strict();

type Survey = Prisma.SurveyGetPayload<Record<string, never>>;
const isOpen = (survey: Pick<Survey, 'closedAt' | 'endsAt'>, now: Date) =>
  survey.closedAt === null && (survey.endsAt === null || survey.endsAt > now);
async function requireSurvey(tx: Tx, worldId: string, id: number, lock = false): Promise<Survey> {
  if (lock) await tx.$queryRaw`SELECT id FROM "Survey" WHERE id=${id} FOR UPDATE`;
  const survey = await tx.survey.findUnique({ where: { id } });
  if (!survey || survey.worldId !== worldId) throw new TRPCError({ code: 'NOT_FOUND', message: '설문이 없습니다.' });
  return survey;
}

export function listSurveys(ctx: Ctx, worldId: string): Promise<SurveyBoard> {
  return ctx.db.$transaction(
    async (tx) => {
      const world = await requireWorld(tx, worldId);
      const [general, user] = await Promise.all([
        tx.general.findFirst({
          where: { worldId, userId: ctx.user.id, removedAt: null },
          select: { id: true, name: true },
        }),
        tx.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: { role: true } }),
      ]);
      const admin = user.role === 'ADMIN';
      const now = await databaseTime(tx);
      const surveys = await tx.survey.findMany({
        where: { worldId },
        orderBy: { id: 'desc' },
        take: 30,
        include: {
          ballots: { select: { generalId: true, userId: true, choices: true } },
          _count: { select: { comments: true } },
        },
      });
      return {
        worldId,
        admin,
        me: general ? { generalId: general.id, name: general.name } : null,
        gold:
          world.status === 'RUNNING' && world.eventState !== null
            ? developmentCost({ startYear: world.startYear } as WorldView, world.clockTick) * 5
            : null,
        rows: surveys.map((survey): SurveyItem => {
          const options = survey.options as string[];
          const ballot = survey.ballots.find((row) => row.generalId === general?.id);
          const own = ballot?.userId === ctx.user.id;
          // 장수를 넘겨받았으면 앞 주인이 고른 답은 보이지 않는다. 표는 장수마다 하나라 다시 투표할 수도 없다.
          const mine = ballot ? (own ? (ballot.choices as number[]) : []) : null;
          const open = isOpen(survey, now);
          const shown = !open || admin || (survey.reveal === 'after_vote' && own);
          return {
            id: survey.id,
            revision: survey.revision,
            title: survey.title,
            body: survey.body,
            options,
            multiple: survey.multiple,
            reveal: survey.reveal as SurveyItem['reveal'],
            createdAt: survey.createdAt.toISOString(),
            endsAt: survey.endsAt?.toISOString() ?? null,
            open,
            mine,
            voters: survey.ballots.length,
            counts: shown
              ? options.map(
                  (_, index) => survey.ballots.filter((row) => (row.choices as number[]).includes(index)).length,
                )
              : null,
            comments: survey._count.comments,
          };
        }),
      };
    },
    { ...readTransactionOptions },
  );
}

export function listComments(ctx: Ctx, input: z.infer<typeof surveyInput>): Promise<{ rows: SurveyComment[] }> {
  return ctx.db.$transaction(async (tx) => {
    await requireSurvey(tx, input.worldId, input.surveyId);
    const rows = await tx.surveyComment.findMany({
      where: { surveyId: input.surveyId },
      orderBy: { id: 'desc' },
      take: 100,
    });
    return {
      rows: rows.reverse().map((row) => ({
        id: row.id,
        name: row.authorName,
        nation: row.nationName,
        text: row.text,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });
}

/** 도는 월드의 투표는 엔진이 보상과 함께 적는다. 끝난 월드에는 엔진이 없어 보상 없이 바로 적는다. */
export async function voteSurvey(ctx: Ctx, input: z.infer<typeof surveyVoteInput>): Promise<AffairRequestState> {
  const { worldId, surveyId, revision, requestId, expectedGeneralId } = input;
  const choices = [...input.choices].sort((a, b) => a - b);
  const kind = AFFAIR_KINDS.vote;
  const saved = await ctx.db.$transaction(async (tx) => {
    const world = await requireWorld(tx, worldId);
    const survey = await requireSurvey(tx, worldId, surveyId, true);
    const previous = await tx.surveyBallot.findUnique({
      where: { userId_requestId: { userId: ctx.user.id, requestId } },
    });
    // 응답을 잃고 다시 온 요청이다. 그사이 설문이 끝났어도 저장한 결과를 그대로 답한다.
    if (previous) {
      await requireSession(tx, ctx);
      if (
        previous.surveyId !== surveyId ||
        previous.generalId !== expectedGeneralId ||
        !isDeepStrictEqual(previous.choices, choices)
      )
        throw new TRPCError({ code: 'CONFLICT', message: '이미 다른 내용으로 보낸 요청입니다.' });
      return true;
    }
    if (survey.revision !== revision)
      throw new TRPCError({ code: 'CONFLICT', message: '그사이 설문 내용이 바뀌었습니다. 다시 읽고 골라 주세요.' });
    if (survey.multiple > 0 && choices.length > survey.multiple)
      throw new TRPCError({ code: 'BAD_REQUEST', message: `${survey.multiple}개까지 고를 수 있습니다.` });
    if (choices.some((choice) => choice >= (survey.options as string[]).length))
      throw new TRPCError({ code: 'BAD_REQUEST', message: '없는 항목입니다.' });
    if (world.status !== 'ENDED') return false;
    await requireSession(tx, ctx);
    if (await isSanctioned(tx, ctx, worldId))
      throw new TRPCError({ code: 'FORBIDDEN', message: '이 월드의 이용이 제한됐습니다.' });
    const general = await requireGeneral(tx, worldId, ctx.user.id);
    if (general.id !== expectedGeneralId)
      throw new TRPCError({ code: 'CONFLICT', message: '맡은 장수가 바뀌었습니다. 화면을 새로 고쳐 주세요.' });
    if (!isOpen(survey, await databaseTime(tx)))
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message: '설문이 끝났습니다.' });
    const made = await tx.surveyBallot.createMany({
      data: [{ surveyId, generalId: general.id, userId: ctx.user.id, choices, rewarded: false, requestId }],
      skipDuplicates: true,
    });
    if (made.count !== 1) throw new TRPCError({ code: 'CONFLICT', message: '이미 투표했습니다.' });
    return true;
  });
  if (saved) return { status: 'applied', requestId, kind, text: null };
  return submitAffair(ctx, input, kind, { surveyId, revision, choices });
}

export function commentSurvey(ctx: Ctx, input: z.infer<typeof surveyCommentInput>): Promise<{ id: number }> {
  return ctx.db.$transaction(async (tx) => {
    await requireSession(tx, ctx);
    const general = await requireGeneral(tx, input.worldId, ctx.user.id);
    const survey = await requireSurvey(tx, input.worldId, input.surveyId);
    if (general.removedAt !== null)
      throw new TRPCError({ code: 'FORBIDDEN', message: '떠난 장수는 글을 쓸 수 없습니다.' });
    const nation =
      general.nationId === null
        ? null
        : await tx.nation.findUnique({
            where: { worldId_id: { worldId: input.worldId, id: general.nationId } },
            select: { name: true },
          });
    return tx.surveyComment.create({
      data: {
        surveyId: survey.id,
        generalId: general.id,
        authorName: general.name,
        nationName: nation?.name ?? null,
        text: input.text,
      },
      select: { id: true },
    });
  });
}

const audit = (tx: Tx, actorUserId: string, action: string, survey: Survey) =>
  tx.auditLog.create({
    data: {
      actorKind: 'ADMIN',
      actorUserId,
      action,
      targetType: 'Survey',
      targetId: String(survey.id),
      worldId: survey.worldId,
      payload: { title: survey.title },
    },
  });
const checkEnd = (endsAt: string | null, now: number) => {
  if (endsAt !== null && Date.parse(endsAt) <= now)
    throw new TRPCError({ code: 'BAD_REQUEST', message: '마감은 지금보다 뒤여야 합니다.' });
  return endsAt === null ? null : new Date(endsAt);
};
const checkMultiple = (input: { multiple: number; options: string[] }) => {
  if (input.multiple > input.options.length)
    throw new TRPCError({ code: 'BAD_REQUEST', message: '고를 수 있는 수가 항목보다 많습니다.' });
};

export function createSurvey(ctx: Ctx, input: z.infer<typeof surveyCreateInput>): Promise<{ id: number }> {
  const { worldId, closePrevious, endsAt, ...fields } = input;
  const end = checkEnd(endsAt, ctx.now);
  checkMultiple(input);
  return ctx.db.$transaction(async (tx) => {
    // 엔진이 월드 다음에 계정을 잠그므로 여기서도 월드를 먼저 잠근다.
    await requireWorld(tx, worldId, true);
    const actor = await requireCurrentAdmin(tx, ctx, true);
    if (closePrevious)
      await tx.survey.updateMany({ where: { worldId, closedAt: null }, data: { closedAt: await databaseTime(tx) } });
    const survey = await tx.survey.create({ data: { ...fields, worldId, endsAt: end } });
    await audit(tx, actor, 'survey.create', survey);
    return { id: survey.id };
  });
}
/** 표가 하나라도 있거나 마감이 지났으면 내용을 바꾸지 않는다. */
export function updateSurvey(ctx: Ctx, input: z.infer<typeof surveyUpdateInput>): Promise<{ id: number }> {
  const { worldId, surveyId, revision, endsAt, ...fields } = input;
  const end = checkEnd(endsAt, ctx.now);
  checkMultiple(input);
  return ctx.db.$transaction(async (tx) => {
    const actor = await requireCurrentAdmin(tx, ctx, true);
    const survey = await requireSurvey(tx, worldId, surveyId, true);
    if (!isOpen(survey, await databaseTime(tx)) || (await tx.surveyBallot.count({ where: { surveyId } })) > 0)
      throw new TRPCError({ code: 'CONFLICT', message: '투표가 시작됐거나 끝난 설문은 고칠 수 없습니다.' });
    if (survey.revision !== revision)
      throw new TRPCError({ code: 'CONFLICT', message: '그사이 설문 내용이 바뀌었습니다. 다시 읽고 고쳐 주세요.' });
    const saved = await tx.survey.update({
      where: { id: surveyId },
      data: { ...fields, endsAt: end, revision: { increment: 1 } },
    });
    await audit(tx, actor, 'survey.update', saved);
    return { id: saved.id };
  });
}
export function closeSurvey(ctx: Ctx, input: z.infer<typeof surveyInput>): Promise<{ id: number }> {
  return ctx.db.$transaction(async (tx) => {
    const actor = await requireCurrentAdmin(tx, ctx, true);
    const survey = await requireSurvey(tx, input.worldId, input.surveyId, true);
    if (survey.closedAt) return { id: survey.id };
    await tx.survey.update({ where: { id: survey.id }, data: { closedAt: await databaseTime(tx) } });
    await audit(tx, actor, 'survey.close', survey);
    return { id: survey.id };
  });
}
