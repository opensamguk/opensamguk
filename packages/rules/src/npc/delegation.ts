// core2026 81e101f app/game-engine/src/turn/ai/policies.ts의 사용자 군주 자동 업무를 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { z } from 'zod';
import { BALANCE } from '../balance';
import { basicGeneral, nationDelegationSchema, type NationDelegation } from '../basicCommands/state';
import type { WorldView } from '../model/world';
import type { RecordedInput, ReplayState } from '../replay';

export const NATION_DELEGATION_KIND = 'nation.setDelegation';
export const DEFAULT_NATION_DELEGATION: NationDelegation = {
  nation: true,
  war: false,
  promotion: false,
  finance: false,
  capital: false,
};
export const nationDelegationInput = z.strictObject({
  nationId: z.number().int().positive().max(2_147_483_647),
  delegation: nationDelegationSchema,
});

/** 정하지 않은 장수는 기본값이다. 기본 명령 원장이 없는 옛 월드에서는 아무것도 맡기지 않는다. */
export function nationDelegation(view: WorldView, generalId: number): NationDelegation | null {
  const ledger = view.nationStrategy?.basic;
  return ledger ? (ledger.generals[String(generalId)]?.delegation ?? DEFAULT_NATION_DELEGATION) : null;
}

/** 군주가 자리를 비웠을 때 대신 고를 수 있는 국가 명령. 포상과 발령은 전체 스위치만 켜져 있으면 한다. */
export function delegatedNationCommands(delegation: NationDelegation): readonly string[] {
  if (!delegation.nation) return [];
  return [
    'nation_reward',
    'nation_assign',
    ...(delegation.war ? ['nation_declare'] : []),
    ...(delegation.capital ? ['nation_capital'] : []),
  ];
}

export function applyNationDelegation(replay: ReplayState, input: RecordedInput): ReplayState {
  const { nationId, delegation } = nationDelegationInput.parse(input.payload);
  const result = nationDelegationInput.parse(input.result);
  const actor = input.generalId === null ? undefined : replay.state.generals[input.generalId];
  if (
    !actor ||
    actor.userId === null ||
    actor.removedAt !== undefined ||
    actor.nationId !== nationId ||
    actor.officerLevel !== BALANCE.RULER_LEVEL ||
    result.nationId !== nationId ||
    JSON.stringify(delegation) !== JSON.stringify(result.delegation)
  )
    throw new Error('군주 업무 위임 기록이 올바르지 않습니다.');
  const next = structuredClone(replay);
  basicGeneral(next.state, actor.id).delegation = delegation;
  return next;
}
