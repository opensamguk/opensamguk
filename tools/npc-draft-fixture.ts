import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@opensamguk/db';

/**
 * 입장 후보를 이미 뽑아 둔 것으로 적는다. 정해진 장수를 맡아야 하는 시험이 쓴다.
 * 추첨과 보관, 만료는 t3-07-npc-entry가 실제 요청으로 시험한다.
 */
export async function holdNpcDraft(db: PrismaClient, worldId: string, userId: string, generalIds: readonly number[]) {
  const validUntil = new Date('2100-01-01T00:00:00Z');
  const row = {
    nonce: randomUUID(),
    validUntil,
    redrawAt: validUntil,
    cards: generalIds.map((generalId) => ({ generalId, keepCount: 0 })),
  };
  await db.npcEntryDraft.upsert({
    where: { worldId_userId: { worldId, userId } },
    create: { worldId, userId, ...row },
    update: row,
  });
}
