// core2026 81e101f packages/logic/src/actions/turn/general/che_하야.ts, che_등용수락.ts와
// app/game-engine/src/turn/worldCommandHandler.ts handleKick의 소속 이탈 처리를 옮겼다.
// MIT (c) 2025 devsam. resources/NOTICE.md.
import { basicEnabled, basicGeneral } from '../basicCommands/state';
import type { WorldState, WorldView } from '../model/world';

export const DEPARTURE = {
  /** 나라를 떠날 때 지닐 수 있는 금과 쌀. 넘는 몫은 있던 나라로 돌아간다. */
  keep: 1000,
  /** 나라를 옮긴 횟수마다 줄어드는 경험과 공헌의 비율. */
  penalty: 0.1,
  expelPenalty: 0.15,
  maxBetrayals: 9,
} as const;

/** 스스로 나라를 떠났거나 쫓겨난 횟수. 원장이 없는 월드에서는 언제나 0이다. */
export const betrayals = (view: WorldView, generalId: number): number =>
  view.nationStrategy?.basic?.generals[String(generalId)]?.betrayals ?? 0;
/** 전에 떠난 나라. 무작위 임관이 피한다. */
export const formerNations = (view: WorldView, generalId: number): readonly number[] =>
  view.nationStrategy?.basic?.generals[String(generalId)]?.formerNations ?? [];

/**
 * 소속국을 떠나는 장수의 재산과 경력을 정리하고 재야로 만든다. 대기 기간과 도시 이동은 부르는 쪽이 정한다.
 * 원작은 등용 수락만 내림으로 셈한다. penalty가 null이면 경력을 깎지 않고 이탈 횟수도 세지 않는다.
 */
export function leaveNation(
  state: WorldState,
  generalId: number,
  penalty: number | null,
  round: (value: number) => number = Math.round,
): void {
  const general = state.generals[generalId]!;
  const nation = state.nations[general.nationId!]!;
  for (const resource of ['gold', 'rice'] as const) {
    const excess = Math.max(0, general[resource] - DEPARTURE.keep);
    general[resource] -= excess;
    nation[resource] += excess;
  }
  if (basicEnabled(state)) {
    const entry = basicGeneral(state, generalId);
    if (penalty !== null) {
      const count = entry.betrayals ?? 0,
        kept = Math.max(0, 1 - penalty * count);
      general.experience = round(general.experience * kept);
      general.dedication = round(general.dedication * kept);
      entry.betrayals = Math.min(DEPARTURE.maxBetrayals, count + 1);
    }
    entry.formerNations = [...new Set([...(entry.formerNations ?? []), nation.id])].sort((a, b) => a - b);
  }
  general.nationId = null;
  general.officerLevel = 0;
  delete general.officerCityKey;
}
