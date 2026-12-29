import { storedLog } from './logParts';
import { logPartsToText, type LogPart } from '@opensamguk/shared';
import { notifyActivityOnCommit, type Prisma } from '@opensamguk/db';
import { nationRank, toGameDate, type CommandResult, type WorldState } from '@opensamguk/rules';

import { enqueueNationFalls } from './notifications';
import { finalNationSummaries } from './seasonArchive';

export type ActionAt = { sequence: number; tick: number };

export async function persistPublicNationEvents(
  tx: Prisma.TransactionClient,
  worldId: string,
  before: WorldState,
  next: WorldState,
  at: ActionAt,
  transfer?: CommandResult['cityTransfer'],
) {
  type EventNation = { id: number; name: string; color: string };
  const data: {
    kind: string;
    text: string;
    parts?: Prisma.InputJsonValue;
    partsVersion?: number;
    nations: EventNation[];
  }[] = [];
  const identity = ({ id, name, color }: EventNation) => ({ id, name, color });
  const nationPart = ({ id, name, color }: EventNation): LogPart => ({ t: 'nation', id, name, color });
  const cityPart = ({ cityKey, name }: { cityKey: number; name: string }): LogPart => ({
    t: 'city',
    key: cityKey,
    name,
  });
  const text = (v: string): LogPart => ({ t: 'text', v });
  // 기록 문장은 조각에서 만들어 둘이 어긋나지 않게 한다. 관련 국가는 nations 한 열에만 둔다.
  const push = (kind: string, parts: LogPart[], nations: (EventNation | undefined)[]) =>
    data.push({
      kind,
      ...storedLog(logPartsToText(parts), parts),
      nations: [
        ...new Map(nations.flatMap((nation) => (nation ? [[nation.id, identity(nation)] as const] : []))).values(),
      ],
    });
  for (const nation of Object.values(next.nations)) {
    const prior = before.nations[nation.id];
    if (!prior) {
      // 거병한 방랑군은 도시가 없다. 건국은 뒤에 수도를 정할 때 따로 남긴다.
      push('found', [nationPart(nation), text(nation.capitalCityKey === null ? ' 거병' : ' 건국')], [nation]);
      continue;
    }
    if (before.nationLifecycle?.nations[String(nation.id)]?.uprising && nation.capitalCityKey !== null) {
      push('found', [nationPart(nation), text(' 건국')], [nation]);
      continue;
    }
    if (prior.level < nation.level) {
      const title = nationRank(nation.level)?.title;
      if (title) push('promotion', [nationPart(nation), text(` 작위 승급: ${title}`)], [nation]);
    }
    if (nation.capitalCityKey !== null && prior.capitalCityKey !== nation.capitalCityKey) {
      const capital = next.cities[nation.capitalCityKey];
      if (capital) push('capital', [nationPart(nation), text(' '), cityPart(capital), text(' 천도')], [nation]);
    }
  }
  for (const nation of Object.values(before.nations)) {
    if (!next.nations[nation.id])
      push('fall', [nationPart(nation), text(nation.capitalCityKey === null ? ' 해산' : ' 멸망')], [nation]);
  }
  for (const general of Object.values(next.generals)) {
    const prior = before.generals[general.id];
    if (!prior || general.nationId === null || prior.nationId === general.nationId) continue;
    const nation = before.nations[general.nationId];
    if (nation && next.nations[nation.id])
      push(
        'enlist',
        [{ t: 'general', id: general.id, name: general.name }, text(' '), nationPart(nation), text(' 임관')],
        [nation],
      );
  }
  for (const city of Object.values(next.cities)) {
    const previous = before.cities[city.cityKey]?.nationId;
    const owner = city.nationId === null ? undefined : next.nations[city.nationId];
    if (previous === undefined || previous === city.nationId || !owner || !before.nations[owner.id]) continue;
    const loser = previous === null ? undefined : before.nations[previous];
    const attacker =
      transfer?.cityKey === city.cityKey && transfer.toNationId === owner.id
        ? before.nations[transfer.fromNationId]
        : undefined;
    if (attacker)
      push(
        'transfer',
        [cityPart(city), text(' 공략 후 '), nationPart(attacker), text('에서 '), nationPart(owner), text('에 양도')],
        [owner, attacker, loser],
      );
    else push('capture', [nationPart(owner), text('의 '), cityPart(city), text(' 점령')], [owner, loser]);
  }
  if (before.diplomacies !== next.diplomacies) {
    const prior = new Set(
      before.diplomacies
        .filter(({ state }) => state === 'DECLARED')
        .map(({ nationA, nationB }) => `${nationA}:${nationB}`),
    );
    for (const { nationA, nationB, state } of next.diplomacies) {
      if (state !== 'DECLARED' || prior.has(`${nationA}:${nationB}`)) continue;
      const a = next.nations[nationA],
        b = next.nations[nationB];
      if (a && b)
        push(
          'declare',
          [
            nationPart(a),
            text(', '),
            nationPart(b),
            text(' 두 나라 사이 '),
            { t: 'act', key: 'declare', name: '선전포고' },
          ],
          [a, b],
        );
    }
  }
  await enqueueNationFalls(tx, worldId, before, next, at.tick);
  if (data.length) {
    await tx.publicNationEvent.createMany({ data: data.map((event) => ({ ...event, worldId, ...at })) });
    await notifyActivityOnCommit(tx, worldId);
  }
}

export async function persistYearbookNations(
  tx: Prisma.TransactionClient,
  worldId: string,
  tick: number,
  nations: readonly { id: number; name: string; color: string; power: number }[],
  troopTotals: ReadonlyMap<number, number>,
) {
  const data = nations.map(({ id, name, color, power }) => ({
    worldId,
    tick,
    nationId: id,
    name,
    color,
    power,
    troops: troopTotals.get(id) ?? 0,
  }));
  if (data.length) await tx.yearbookNation.createMany({ data });
}

// 직책·장수 등 후속 상태를 저장한 뒤 같은 잠긴 트랜잭션에서 호출한다.
export async function persistRemovedNations(
  tx: Prisma.TransactionClient,
  worldId: string,
  before: WorldState,
  next: WorldState,
  at: ActionAt,
) {
  const ids = Object.values(before.nations)
    .filter(({ id }) => !next.nations[id])
    .map(({ id }) => id);
  if (!ids.length) return;
  const year = toGameDate(before.startYear, at.tick).year;
  for (const nation of finalNationSummaries(before, year, ids)) {
    const where = { worldId_id: { worldId, id: nation.nationId } };
    await tx.removedNation.create({
      data: {
        worldId,
        nationId: nation.nationId,
        name: nation.name,
        color: nation.color,
        removedSequence: at.sequence,
        removedTick: at.tick,
        finalSummary: nation,
      },
    });
    await tx.nation.update({ where, data: { capitalCityKey: null } });
    await tx.nation.delete({ where });
  }
}
