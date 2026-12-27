// core2026 81e101f app/game-engine/src/turn/worldCommandHandler.ts의 handleKick을 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { rngFor } from '@opensamguk/shared';
import { basicEnabled, basicNation, startJoinWait } from '../basicCommands/state';
import { allegianceFailure, followAllegiance } from '../campaign/allegiance';
import { toGameDate } from '../clock/clock';
import { TICKS_PER_MONTH } from '../clock/constants';
import { cleanTroops } from '../commands/ext/troop/state';
import { battleBusy } from '../tactical/world';
import { DEPARTURE, leaveNation } from './departure';
import { canUseNationTurns, officerTitle } from './permissions';
import { clonePersonnel, personnelFailure } from './types';
import type { AppointResult, PersonnelFailure, PersonnelResult, PersonnelView } from './types';

export const EXPULSION = {
  /** 시작 뒤 이 햇수까지는 분기 횟수 제한이 없고, 추방할 때마다 군주가 조금 다친다. */
  openingYears: 3,
  maxRulerInjury: 80,
  /** 쫓겨난 NPC가 월드에 한마디 남길 확률. */
  lineChance: 0.01,
} as const;

const quarterOf = (tick: number) => Math.floor(tick / TICKS_PER_MONTH / 3);

/** 외교권자 여부는 월드 상태에 없어 서버 접수와 엔진 적용이 따로 막는다. */
export function expelFailure(
  view: PersonnelView,
  actorId: number,
  generalId: number,
  tick: number,
): PersonnelFailure | null {
  const actor = view.generals[actorId];
  if (!actor) return personnelFailure('NO_ACTOR', '장수가 없습니다.');
  if (actor.nationId === null || !view.nations[actor.nationId])
    return personnelFailure('NOT_NATION', '국가에 소속되어야 합니다.');
  if (!canUseNationTurns(actor.officerLevel)) return personnelFailure('NOT_RULER', '군주와 수뇌만 추방할 수 있습니다.');
  const used = view.nationStrategy?.basic?.nations[String(actor.nationId)]?.expelled;
  if (used?.quarter === quarterOf(tick) && used.levels.includes(actor.officerLevel))
    return personnelFailure('BAD_STATE', '이번 분기에 이미 추방했습니다.');
  const target = view.generals[generalId];
  if (!target || target.nationId !== actor.nationId || target.removedAt !== undefined)
    return personnelFailure('BAD_TARGET', '자국 장수만 고를 수 있습니다.');
  if (generalId === actorId) return personnelFailure('BAD_TARGET', '본인은 추방할 수 없습니다.');
  if (canUseNationTurns(target.officerLevel))
    return personnelFailure('BAD_TARGET', '군주와 수뇌는 추방할 수 없습니다. 먼저 해임하세요.');
  if (battleBusy(view, { generalIds: [generalId] })) return personnelFailure('BAD_STATE', '전투 중인 장수입니다.');
  return allegianceFailure(view, generalId)
    ? personnelFailure('BAD_STATE', '다른 장수와 맺은 휘하 관계를 먼저 풀어야 합니다.')
    : null;
}

export function expelGeneral(
  view: PersonnelView,
  actorId: number,
  generalId: number,
  tick: number,
): PersonnelResult<AppointResult> {
  const failure = expelFailure(view, actorId, generalId, tick);
  if (failure) return failure;
  const state = clonePersonnel(view);
  const actor = state.generals[actorId]!,
    target = state.generals[generalId]!,
    nation = state.nations[actor.nationId!]!;
  const { year } = toGameDate(state.startYear, tick);
  const punished = year > state.startYear || target.userId === null;
  leaveNation(state, generalId, punished ? DEPARTURE.expelPenalty : null);
  if (punished) startJoinWait(state, generalId, tick);
  followAllegiance(view, state, generalId);
  if (year < state.startYear + EXPULSION.openingYears) {
    const ruler = Object.values(state.generals).find((row) => row.nationId === nation.id && row.officerLevel === 12);
    if (ruler) ruler.injury = Math.max(ruler.injury, Math.min(EXPULSION.maxRulerInjury, ruler.injury + 1));
  } else if (basicEnabled(state)) {
    const entry = basicNation(state, nation.id),
      quarter = quarterOf(tick);
    const levels = entry.expelled?.quarter === quarter ? entry.expelled.levels : [];
    entry.expelled = { quarter, levels: [...levels, actor.officerLevel].sort((a, b) => a - b) };
  }
  cleanTroops(state);
  return {
    ok: true,
    state,
    result: { generalId, officerLevel: 0, title: officerTitle(0)! },
    closedOffers: [],
    logs: [
      { generalId: actorId, commandKey: 'personnel.expel', kind: 'success', text: `${target.name} 추방` },
      { generalId, commandKey: 'personnel.expel', kind: 'success', text: `${nation.name}에서 추방당했습니다.` },
    ],
  };
}

const EXPELLED_LINES = [
  '저를 내치셨으니 다음에는 전장에서 뵙겠습니다.',
  '제가 무엇을 잘못했는지 아직도 모르겠습니다.',
  '오늘 일은 오래 잊지 않을 것입니다.',
  '사람을 이리 대하시니 곁에 누가 남겠습니까.',
  '받아 줄 주군이 어디 한 분은 계실 것입니다. 이만 떠나겠습니다.',
] as const;
/** 쫓겨난 NPC가 드물게 남기는 말. 월드 상태를 바꾸지 않는다. */
export function expelledLine(seed: string, tick: number, generalId: number): string | null {
  const rng = rngFor(seed, 'expelled-line', tick, generalId);
  return rng.next() < EXPULSION.lineChance ? rng.pick(EXPELLED_LINES) : null;
}
