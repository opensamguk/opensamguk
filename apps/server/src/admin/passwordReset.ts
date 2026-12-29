import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { issueAccountTokenIn } from '../auth/accountTokenStore';
import type { Context } from '../context';
import { accountLink } from '../mail/templates';
import { requireCurrentAdmin } from './access';

export const passwordResetLinkInput = z.strictObject({
  expectedUserId: z.uuid(),
  userId: z.uuid(),
  reason: z.string().trim().min(1).max(200),
});

/**
 * 메일을 보내지 않는 서버에서 비밀번호를 잊은 사람에게 전할 링크를 만든다 (D-130).
 * 링크는 이 응답에서 한 번만 보이고 감사 기록에는 만든 사실만 남는다.
 */
export function issuePasswordResetLink(
  ctx: Context & { user: { id: string } },
  input: z.infer<typeof passwordResetLinkInput>,
) {
  if (ctx.user.id !== input.expectedUserId)
    throw new TRPCError({ code: 'UNAUTHORIZED', message: '지금 로그인한 계정이 맞는지 봐 주세요.' });
  const { userId, reason } = input;
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${ctx.user.id}, ${userId}) ORDER BY id FOR UPDATE`;
    await requireCurrentAdmin(tx, ctx, true);
    if (!(await tx.user.findUnique({ where: { id: userId }, select: { id: true } })))
      throw new TRPCError({ code: 'NOT_FOUND', message: '계정을 찾을 수 없습니다.' });
    const issued = await issueAccountTokenIn(tx, userId, 'RESET_PASSWORD', ctx.now);
    if (!issued) throw new TRPCError({ code: 'CONFLICT', message: '지금 쓸 수 있는 계정이 아닙니다.' });
    await tx.auditLog.create({
      data: {
        actorKind: 'ADMIN',
        actorUserId: ctx.user.id,
        action: 'user.passwordResetLink',
        targetType: 'User',
        targetId: userId,
        reason,
        payload: { expiresAt: issued.expiresAt.toISOString() },
      },
    });
    return {
      link: accountLink('RESET_PASSWORD', ctx.publicOrigin, issued.token),
      expiresAt: issued.expiresAt.toISOString(),
    };
  });
}
