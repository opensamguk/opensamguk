import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@opensamguk/db';
import type { InitialGeneral, WorldInit } from '../packages/rules/src/world/bootstrap';
import { POSSESSION_KIND } from '../packages/rules/src/entry/possess';

/**
 * 건국을 마친 군주를 시작 자료에 NPC로 넣는다. 월드를 시작한 뒤 `takeFoundedNation`으로 사람이 맡는다.
 * 거병, 임관, 건국을 거치는 흐름은 scenarios와 war 통합 시험이 따로 확인한다.
 * 국고는 비어 있고 장수 금은 다 쓴 상태다.
 */
export function seatFoundedNation(
  initial: WorldInit,
  general: InitialGeneral,
  nation: { name: string; color: string },
): number {
  const id = Math.max(0, ...initial.nations.map((row) => row.id)) + 1;
  const city = initial.cities.find((row) => row.cityKey === general.cityKey);
  if (!city || city.nationId !== null) throw new Error('나라를 세울 빈 도시가 아닙니다.');
  city.nationId = id;
  initial.nations.push({
    ...nation,
    id,
    gold: 0,
    rice: 0,
    description: '',
    tech: 0,
    philosophy: '',
    level: 0,
    capitalCityKey: city.cityKey,
    isNpc: true,
  });
  const { sex, ...rest } = general;
  // 시나리오 장수의 성별은 모두 적거나 모두 비워야 한다.
  const sexed = sex !== undefined && initial.generals.every((row) => row.sex !== undefined);
  initial.generals.push({ ...rest, ...(sexed ? { sex } : {}), userId: null, gold: 0, nationId: id, officerLevel: 12 });
  return id;
}

/** NPC 장수 맡기를 켜고 그 군주를 사람이 맡는 요청을 넣는다. 다음 엔진 처리에서 적용된다. */
export async function takeFoundedNation(db: PrismaClient, worldId: string, userId: string, generalId: number) {
  await db.world.update({ where: { id: worldId }, data: { runtimeOptions: { entry: { npcPlay: 'on' } } } });
  await db.inputEvent.create({
    data: {
      worldId,
      userId,
      kind: POSSESSION_KIND,
      idempotencyKey: `${POSSESSION_KIND}:${randomUUID()}`,
      payload: { generalId, userId },
    },
  });
}
