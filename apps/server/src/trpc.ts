import { initTRPC, TRPCError } from '@trpc/server';
import type { Context } from './context';
import type { Prisma } from '@opensamguk/db';
import { missingConsents } from './legal/policy';
import { activeSanctionWhere } from './auth/sanction';
import { RESOURCE_HTTP_LIMITS } from './resourceAdmin/httpLimits';
import { isRetryableTransaction } from './readTransaction';
export const PUBLIC_ERROR_REASONS = ['EMAIL_NOT_VERIFIED', 'CONSENT_REQUIRED', 'TOKEN_INVALID'] as const;
export type PublicErrorReason = (typeof PUBLIC_ERROR_REASONS)[number];
export class PublicReasonError extends Error {
  constructor(readonly reason: PublicErrorReason) {
    super(reason);
  }
}
export interface ProcedureMeta {
  accountAccess?: 'verified' | 'recovery';
  worldSanction?: true;
}
const t = initTRPC
  .context<Context>()
  .meta<ProcedureMeta>()
  .create({
    errorFormatter({ shape, error }) {
      const { stack, ...data } = shape.data;
      void stack;
      const reason: PublicErrorReason | null =
        error.cause instanceof PublicReasonError && PUBLIC_ERROR_REASONS.includes(error.cause.reason)
          ? error.cause.reason
          : null;
      const resourceMessageTooLarge =
        shape.data.path?.startsWith('resourceAdmin.') &&
        Buffer.byteLength(shape.message) > RESOURCE_HTTP_LIMITS.errorMessageMax;
      return {
        ...shape,
        data: { ...data, reason },
        message:
          error.code === 'INTERNAL_SERVER_ERROR'
            ? '요청을 처리하지 못했습니다.'
            : resourceMessageTooLarge
              ? '입력한 값을 다시 봐 주세요.'
              : shape.message,
      };
    },
  });
export const router = t.router;
// 긴 턴을 기다리다 끝난 요청은 서버 고장이 아니다. 원인은 그대로 넘겨 로그의 분류를 유지한다.
export const publicProcedure = t.procedure.use(async ({ ctx, next }) => {
  const result = await next();
  if (result.ok || result.error.code !== 'INTERNAL_SERVER_ERROR' || !isRetryableTransaction(result.error.cause))
    return result;
  ctx.reply.header('Retry-After', '5');
  throw new TRPCError({
    code: 'SERVICE_UNAVAILABLE',
    message: '월드가 바빠 요청을 끝내지 못했습니다. 잠시 뒤 다시 시도하세요.',
    cause: result.error.cause,
  });
});
export const protectedProcedure = publicProcedure.use(({ ctx, next, type }) => {
  if (!ctx.user) throw new TRPCError({ code: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
  if (type === 'mutation') {
    const decision = ctx.rateLimiter.consume([
      { namespace: 'mutation.user', key: ctx.user.id, limit: 120, windowMs: 60_000 },
    ]);
    if (!decision.allowed) {
      ctx.reply.header('Retry-After', String(decision.retryAfterSeconds));
      throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: '잠시 뒤 다시 요청하세요.' });
    }
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});

export async function requireVerifiedAccount(
  db: Pick<Prisma.TransactionClient, 'user'>,
  ctx: Pick<Context, 'legalPolicyRequired' | 'legalPolicy' | 'emailVerificationRequired'> & { user: { id: string } },
) {
  if (ctx.legalPolicyRequired && !ctx.legalPolicy)
    throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: '약관을 준비하고 있습니다.' });
  if (ctx.emailVerificationRequired || ctx.legalPolicy) {
    const user = await db.user.findUnique({
      where: { id: ctx.user.id },
      select: { status: true, emailVerifiedAt: true, consents: { select: { docType: true, version: true } } },
    });
    if (!user || user.status !== 'ACTIVE')
      throw new TRPCError({ code: 'UNAUTHORIZED', message: '로그인이 필요합니다.' });
    if (ctx.emailVerificationRequired && user.emailVerifiedAt === null)
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: '이메일 인증이 필요합니다.',
        cause: new PublicReasonError('EMAIL_NOT_VERIFIED'),
      });
    if (missingConsents(ctx.legalPolicy, user.consents).length > 0)
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: '약관 동의가 필요합니다.',
        cause: new PublicReasonError('CONSENT_REQUIRED'),
      });
  }
}

export const verifiedProcedure = protectedProcedure.meta({ accountAccess: 'verified' }).use(async ({ ctx, next }) => {
  await requireVerifiedAccount(ctx.db, ctx);
  return next();
});

export const worldVerifiedProcedure = verifiedProcedure
  .meta({ worldSanction: true })
  .use(async ({ ctx, next, getRawInput }) => {
    const input: unknown = await getRawInput();
    const worldId = input && typeof input === 'object' && 'worldId' in input ? input.worldId : undefined;
    // 각 경로의 엄격 입력 검사를 유지하며 ID를 다른 형식에서 변환하지 않는다.
    if (typeof worldId === 'string') {
      const sanction = await ctx.db.sanction.findFirst({
        where: { userId: ctx.user.id, worldId, ...activeSanctionWhere(ctx.now) },
        select: { id: true },
      });
      if (sanction) throw new TRPCError({ code: 'FORBIDDEN', message: '이 월드의 이용이 제한됐습니다.' });
    }
    return next();
  });
