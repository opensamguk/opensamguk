import type { PrismaClient } from '@opensamguk/db';

/**
 * 시험이 만든 계정을 지운다. 토너먼트 상처럼 저절로 쌓이는 유산 포인트가 있으면 계정을 바로 지울 수 없다.
 * 유산 원장은 고치거나 지우지 못하게 막혀 있어, 이 계정의 줄을 지우는 트랜잭션에서만 그 trigger를 끈다.
 */
export async function deleteTestUsers(db: PrismaClient, ids: readonly string[]) {
  if (!ids.length) return;
  const userId = { in: [...ids] };
  if (await db.heritageEntry.count({ where: { userId } }))
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`ALTER TABLE "HeritageEntry" DISABLE TRIGGER "HeritageEntry_immutable"`;
      await tx.heritageEntry.deleteMany({ where: { userId } });
      await tx.$executeRaw`ALTER TABLE "HeritageEntry" ENABLE TRIGGER "HeritageEntry_immutable"`;
    });
  await db.heritageAccount.deleteMany({ where: { userId } });
  await db.user.deleteMany({ where: { id: { in: [...ids] } } });
}

/** 한 DB를 이어 쓰는 시험이 시작하고 끝날 때 남은 계정을 모두 지운다. 앞 시험이 남긴 유산 장부도 함께 지운다. */
export async function deleteAllTestUsers(db: PrismaClient) {
  const users = await db.user.findMany({ select: { id: true } });
  await deleteTestUsers(
    db,
    users.map((user) => user.id),
  );
}
