import type { Prisma } from '@opensamguk/db';
import type { ContestPerson } from '@opensamguk/shared';

export type Tx = Prisma.TransactionClient;
export const PAGE = 20;

/** 경기 합별 기록은 크다. 목록에서는 DB가 빼고 보낸다. */
export async function recordRows(
  tx: Tx,
  worldId: string,
  kind: 'tournament' | 'betting' | 'auction' | 'unique',
  limit: number,
  before?: number,
) {
  const rows = await tx.$queryRaw<{ id: number; data: unknown }[]>`
    SELECT id, data - ARRAY['matches', 'preliminaryFights', 'finalFights'] AS data FROM "ContestRecord"
    WHERE "worldId" = ${worldId} AND kind = ${kind} AND id < ${before ?? 2_147_483_647}
    ORDER BY id DESC LIMIT ${limit + 1}`;
  return { rows: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1]!.id : null };
}

export type PersonView = (row: { id: number; name: string }) => ContestPerson;
/** 이름은 그때 적은 이름을 쓰고 초상만 지금 장수에서 읽는다. 무명장수와 지워진 장수는 실루엣이다. */
export async function personViews(tx: Tx, worldId: string, ids: readonly (number | null | undefined)[]) {
  const known = [...new Set(ids)].filter((id): id is number => typeof id === 'number' && id > 0);
  const rows = known.length
    ? await tx.general.findMany({ where: { worldId, id: { in: known } }, select: { id: true, portraitId: true } })
    : [];
  const portraits = new Map(rows.map((row) => [row.id, row.portraitId]));
  const view: PersonView = ({ id, name }) => ({ id, name, portraitId: portraits.get(id) ?? null });
  return view;
}
export const twoPlaces = (value: number): number => Math.round(value * 100) / 100;
