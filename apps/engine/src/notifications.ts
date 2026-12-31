import { enqueueNotifications, notificationSubscribers, type NotificationEntry, type Prisma } from '@opensamguk/db';
import {
  canExecuteNationCommand,
  TICKS_PER_MONTH,
  toGameDate,
  type WorldState,
  type runGeneralTurn,
} from '@opensamguk/rules';

type Tx = Prisma.TransactionClient;
type World = Pick<Prisma.WorldGetPayload<Record<string, never>>, 'id' | 'name' | 'startYear'>;
type Actor = Pick<Prisma.GeneralGetPayload<Record<string, never>>, 'id' | 'userId' | 'turnRevision'>;
type Outcome = ReturnType<typeof runGeneralTurn>['result'];
function displayText(value: string, limit: number) {
  if (value.length <= limit) return value;
  let result = '';
  for (const character of value) {
    if (result.length + character.length >= limit) break;
    result += character;
  }
  return result + '…';
}
function entry(
  world: World,
  userId: string,
  event: NotificationEntry['event'],
  tick: number,
  key: string,
  text: string,
): NotificationEntry {
  const date = toGameDate(world.startYear, tick);
  return {
    worldId: world.id,
    userId,
    event,
    dedupeKey: key,
    payload: {
      worldId: world.id,
      worldName: displayText(world.name, 200),
      year: date.year,
      month: date.month,
      text: displayText(text, 600),
    },
  };
}

// 점령·멸망 후 소속을 잃기 전에 수신자를 고른다. 저장은 호출한 턴의 CAS 뒤 같은 tx에서 한다.
export function commandNotifications(
  world: World,
  context: {
    actor: Actor;
    tick: number;
    before: WorldState;
    next: WorldState;
    result: Outcome;
    national?: Outcome;
    modern: boolean;
    slots: readonly { slot: number; explicit: boolean }[];
  },
): NotificationEntry[] {
  const { actor, tick, result, national, before, next, slots, modern } = context;
  const entries: NotificationEntry[] = [];
  if (actor.userId) {
    if ('code' in result || (national && 'code' in national))
      entries.push(
        entry(
          world,
          actor.userId,
          'turn.failed',
          tick,
          `turn-failed:${world.id}:${actor.id}:${tick}`,
          '예약한 명령을 실행하지 못했습니다.',
        ),
      );
    const count = slots.filter((slot) => slot.explicit).length;
    const remaining = slots.filter((slot) => slot.slot > 0 && slot.explicit).length;
    if (modern && count >= 4 && remaining <= 3)
      entries.push(
        entry(
          world,
          actor.userId,
          'turns.low',
          tick,
          `turns-low:${world.id}:${actor.id}:${actor.turnRevision + 1}`,
          `직접 예약한 예턴이 ${remaining}칸 남았습니다.`,
        ),
      );
    if (modern && count >= 1 && remaining === 0)
      entries.push(
        entry(
          world,
          actor.userId,
          'turns.ended',
          tick,
          `turns-ended:${world.id}:${actor.id}:${actor.turnRevision + 1}`,
          '직접 예약한 예턴을 모두 실행했습니다.',
        ),
      );
  }
  const target = 'code' in result ? undefined : result.attackTarget;
  if (target) {
    const city = before.cities[target.cityKey];
    if (!city || city.nationId !== target.defendingNationId) throw Error('공격 전 대상 도시와 국가를 확인하세요.');
    if (target.defendingNationId !== null) {
      const members = Object.values(before.generals)
        .filter((member) => member.nationId === target.defendingNationId && member.userId !== null)
        .sort((a, b) => a.id - b.id);
      for (const member of members)
        if (member.userId)
          entries.push(
            entry(
              world,
              member.userId,
              'attacked',
              tick,
              `attacked:${world.id}:${member.userId}:${tick}:${actor.id}`,
              `${displayText(city.name, 200)}에서 공격을 받았습니다.`,
            ),
          );
    }
  }
  return [...entries, ...warNotifications(world, actor.id, before, next, tick)];
}

/**
 * 선전포고를 받았거나 급습으로 전쟁이 앞당겨진 나라의 사용자 장수에게 알린다. 명령 이름이 아니라 외교 상태의 변화를 본다.
 * 이호경식은 전쟁을 선포로 되돌리거나 늦추므로 알리지 않는다.
 */
export function warNotifications(
  world: World,
  actorId: number,
  before: WorldState,
  next: WorldState,
  tick: number,
): NotificationEntry[] {
  const nationId = before.generals[actorId]?.nationId ?? null;
  if (nationId === null) return [];
  return next.diplomacies.flatMap((row) => {
    if (row.state !== 'DECLARED' || (row.nationA !== nationId && row.nationB !== nationId)) return [];
    const targetId = row.nationA === nationId ? row.nationB : row.nationA;
    const old = before.diplomacies.find((prev) => prev.nationA === row.nationA && prev.nationB === row.nationB);
    const raided = old?.state === 'DECLARED' && row.untilTick < old.untilTick;
    if (old && !raided) return [];
    const name = displayText(before.nations[nationId]!.name, 200);
    // 전쟁은 선포 기간이 끝난 뒤 첫 월간 정산에서 시작한다. 정산과 턴의 시각이 같으면 정산이 먼저 끝나 있다.
    const month = Math.max(Math.ceil(row.untilTick / TICKS_PER_MONTH), Math.floor(tick / TICKS_PER_MONTH) + 1);
    const start = toGameDate(world.startYear, month * TICKS_PER_MONTH);
    const text = `${name}의 ${raided ? '급습으로 전쟁이 앞당겨졌습니다.' : '선전포고를 받았습니다.'} ${start.year}년 ${start.month}월에 전쟁이 시작됩니다.`;
    return Object.values(before.generals)
      .filter((member) => member.nationId === targetId && member.userId !== null)
      .sort((a, b) => a.id - b.id)
      .map((member) =>
        entry(
          world,
          member.userId!,
          'war.declared',
          tick,
          `war-declared:${world.id}:${member.userId}:${tick}:${actorId}:${targetId}`,
          text,
        ),
      );
  });
}

export async function enqueueTreatyOffer(tx: Tx, world: World, toNationId: number, treatyId: number, tick: number) {
  const members = await tx.general.findMany({
    where: { worldId: world.id, nationId: toNationId, userId: { not: null } },
    select: { userId: true, officerLevel: true },
    orderBy: { id: 'asc' },
  });
  return enqueueNotifications(
    tx,
    members.flatMap((member) =>
      member.userId && canExecuteNationCommand(member.officerLevel, 'nation_pact')
        ? [
            entry(
              world,
              member.userId,
              'diplomacy.offer',
              tick,
              `diplomacy-offer:${world.id}:${member.userId}:${treatyId}`,
              '새 외교 제안이 도착했습니다.',
            ),
          ]
        : [],
    ),
  );
}

const troopsOf = (state: WorldState, id: number) =>
  (state.generals[id]?.crew ?? 0) +
  (state.campaign?.units.reduce((sum, unit) => sum + (unit.ownerId === id ? unit.troops : 0), 0) ?? 0);

/**
 * 싸움에서 병력을 모두 잃은 사용자 장수에게 알린다. 스스로 군대를 해산한 때는 알리지 않는다.
 * lossOwnerIds는 싸움에서 병력을 잃은 부대의 주인들이다. 같은 장수가 여러 번 들어 있어도 한 번만 알린다.
 */
export function troopLossNotifications(
  world: World,
  before: WorldState,
  next: WorldState,
  lossOwnerIds: readonly number[],
  tick: number,
): NotificationEntry[] {
  return [...new Set(lossOwnerIds)].flatMap((id) => {
    const general = before.generals[id];
    if (!general?.userId || troopsOf(before, id) <= 0 || troopsOf(next, id) > 0) return [];
    const key = `troops-lost:${world.id}:${id}:${tick}`;
    return [entry(world, general.userId, 'troops.lost', tick, key, '싸움에서 병력을 모두 잃었습니다.')];
  });
}

/** 사라진 나라에 있던 사용자 장수에게 알린다. */
export async function enqueueNationFalls(
  tx: Tx,
  worldId: string,
  before: WorldState,
  next: WorldState,
  tick: number,
): Promise<void> {
  const fallen = Object.values(before.nations).filter((nation) => !next.nations[nation.id]);
  const members = Object.values(before.generals).filter(
    (general) => general.userId !== null && fallen.some((nation) => nation.id === general.nationId),
  );
  if (!members.length) return;
  const world = await tx.world.findUniqueOrThrow({
    where: { id: worldId },
    select: { id: true, name: true, startYear: true },
  });
  await enqueueNotifications(
    tx,
    members.map((general) => {
      const nation = before.nations[general.nationId!]!;
      const key = `nation-destroyed:${worldId}:${nation.id}:${general.userId}`;
      const text = `${displayText(nation.name, 200)} 나라가 멸망했습니다.`;
      return entry(world, general.userId!, 'nation.destroyed', tick, key, text);
    }),
  );
}

/** 사용자가 정한 연월에 닿았으면 한 번 알리고 그 약속을 지운다. */
export async function enqueueReachedDates(tx: Tx, world: World, tick: number): Promise<void> {
  const { year, month } = toGameDate(world.startYear, tick);
  const reached = {
    worldId: world.id,
    OR: [{ year: { lt: year } }, { year, month: { lte: month } }],
  };
  const rows = await tx.notificationDate.findMany({ where: reached, orderBy: { userId: 'asc' } });
  if (!rows.length) return;
  await enqueueNotifications(
    tx,
    rows.map((row) => {
      const key = `date-reached:${world.id}:${row.userId}:${row.year}:${row.month}`;
      return entry(world, row.userId, 'date.reached', tick, key, `${row.year}년 ${row.month}월이 되었습니다.`);
    }),
  );
  await tx.notificationDate.deleteMany({ where: reached });
}

/** 새 월드가 열렸다고 받기로 한 모든 계정에 알린다. */
export async function enqueueWorldOpened(tx: Tx, world: World): Promise<void> {
  const users = await notificationSubscribers(tx, 'world.opened');
  await enqueueNotifications(
    tx,
    users.map((userId) =>
      entry(world, userId, 'world.opened', 0, `world-opened:${world.id}:${userId}`, '새 월드가 열렸습니다.'),
    ),
  );
}
