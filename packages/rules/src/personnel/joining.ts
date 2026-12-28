// core2026 c81d304 packages/logic/src/constraints/nation.ts의 allowJoinDestNation과 임관 경험을 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { toGameDate } from '../clock/clock';
import type { Rng } from '@opensamguk/shared';
import { fail } from '../commands/support';
import type { Failure } from '../commands/types';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import { formerNations } from './departure';
import { joinTieWeight } from '../relations/ties';
import { nationRestrictions } from './nationRestrictions';

export const JOIN_OPENING = { years: 3, members: 10 } as const;

export const joinOpening = (view: WorldView, tick: number): boolean =>
  toGameDate(view.startYear, tick).year < view.startYear + JOIN_OPENING.years;

/** 국가에 지금 있는 장수 수. peopleOnly면 사람이 맡은 장수만 센다. */
export function presentMembers(view: WorldView, nationId: number, tick: number, peopleOnly = false): number {
  const { year } = toGameDate(view.startYear, tick);
  return Object.values(view.generals).filter(
    (row) =>
      row.nationId === nationId &&
      row.removedAt === undefined &&
      row.activeFromYear <= year &&
      (!peopleOnly || row.userId !== null),
  ).length;
}

/**
 * 임관, 무작위 임관, 장수 따라 임관, 등용 수락이 함께 쓰는 국가 쪽 제한.
 * 사람이 임관할 때는 사람이 맡은 장수만 센다(D-125). NPC가 임관할 때는 원작대로 모든 장수를 센다.
 */
export function nationJoinFailure(view: WorldView, nationId: number, tick: number, generalId: number): Failure | null {
  if (
    view.commandMeta?.lastNationRecruitmentLock?.blockedNationId === nationId ||
    nationRestrictions(view.nations[nationId]).recruitmentBlocked
  )
    return fail('PROTECTED', '이 국가에는 임관할 수 없습니다.');
  const person = view.generals[generalId]!.userId !== null;
  return joinOpening(view, tick) && presentMembers(view, nationId, tick, person) >= JOIN_OPENING.members
    ? fail(
        'PROTECTED',
        `초반 ${JOIN_OPENING.years}년에는 ${person ? '사람이 맡은 ' : ''}장수가 ${JOIN_OPENING.members}명 이상인 국가에 임관할 수 없습니다.`,
      )
    : null;
}

/** 장수가 적은 국가에 스스로 들어가면 경험을 더 얻는다. */
export const joinExperience = (view: WorldView, nationId: number, tick: number) =>
  presentMembers(view, nationId, tick) < JOIN_OPENING.members ? 700 : 100;

/** 원작 무작위 임관의 국력. 원작의 사살과 피살 비율은 우리 월드 상태에 없어 1로 둔다. */
function joinPower(view: WorldView, nationId: number): number {
  let power = 0;
  for (const row of Object.values(view.generals)) {
    if (row.nationId !== nationId || row.removedAt !== undefined) continue;
    if (row.leadership >= 40) power += row.leadership * (row.userId === null ? 1 : 1.15);
    power += (Math.sqrt(row.intel * row.strength) * 2 + row.leadership / 2) / 5;
  }
  return power;
}

/** 약한 나라와 가까운 사람이 있는 나라일수록 잘 뽑힌다. 전에 떠난 나라는 피하고, 다른 나라가 없을 때만 다시 고른다. */
export function randomJoinNation(
  view: WorldView,
  generalId: number,
  nations: readonly DeepReadonly<WorldState['nations'][number]>[],
  rng: Rng,
): number {
  const left = new Set(formerNations(view, generalId));
  const fresh = nations.filter((nation) => !left.has(nation.id));
  const rows = (fresh.length ? fresh : [...nations])
    .sort((a, b) => a.id - b.id)
    .map((nation) => ({
      id: nation.id,
      weight: (1 / (joinPower(view, nation.id) || 1)) ** 3 * joinTieWeight(view, generalId, nation.id),
    }));
  if (!rows.length) throw new Error('임관할 국가가 없습니다.');
  let cursor = rng.next() * rows.reduce((sum, row) => sum + row.weight, 0);
  return (rows.find((row) => (cursor -= row.weight) <= 0) ?? rows.at(-1)!).id;
}
