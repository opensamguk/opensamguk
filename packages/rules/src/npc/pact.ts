// core2026 81e101f app/game-engine/src/turn/ai/generalAi/nation/diplomacy.ts(불가침 제의)와
// packages/logic/src/diplomacy/instantResponse.ts(받은 원조 정산)를 옮겼다. MIT (c) 2025 devsam. resources/NOTICE.md.
import { actPart, logSentence, nationPart, textPart } from '../commands/logging';
import { basicEnabled, basicNation } from '../basicCommands/state';
import { TICKS_PER_MONTH } from '../clock/constants';
import { relation, success } from '../commands/support';
import type { CommandResult } from '../commands/types';
import { TREATY_RESPONSE_MONTHS } from '../diplomacy/responseMonths';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';

/** 조약 불가침 조항의 상한과 같다. */
const MAX_MONTHS = 120;
export interface PactOffer {
  toNationId: number;
  months: number;
}

/** 원조를 받은 나라가 준 나라마다 받은 양을 적는다. */
export function recordAid(state: WorldState, toNationId: number, fromNationId: number, amount: number): void {
  if (!basicEnabled(state)) return;
  const aid = (basicNation(state, toNationId).aid ??= {});
  const entry = (aid[String(fromNationId)] ??= { received: 0 });
  entry.received = Math.min(2_147_483_647, entry.received + amount);
}

/** 제의한 나라의 장부를 닫는다. 받아들이면 갚은 것으로 치고, 거절하면 그 나라에는 다시 제의하지 않는다. */
export function answerPact(state: WorldState, fromNationId: number, toNationId: number, accepted: boolean): void {
  const entry = state.nationStrategy?.basic?.nations[String(fromNationId)]?.aid?.[String(toNationId)];
  if (!entry) return;
  if (accepted) entry.repaid = entry.received;
  else entry.declined = true;
}

/** 원조를 많이 준 나라에 불가침으로 갚는다. 한 달 세입의 4분의 1이 안 되는 원조에는 나서지 않는다. */
export function choosePact(view: WorldView, nationId: number, tick: number): PactOffer | null {
  const aid = view.nationStrategy?.basic?.nations[String(nationId)]?.aid;
  if (!aid) return null;
  const best = Object.entries(aid)
    .map(([key, entry]) => ({ toNationId: Number(key), entry, owed: entry.received - (entry.repaid ?? 0) }))
    .filter(
      ({ toNationId, entry, owed }) =>
        owed > 0 &&
        !entry.declined &&
        tick >= (entry.triedUntil ?? 0) &&
        view.nations[toNationId] !== undefined &&
        !relation(view, nationId, toNationId),
    )
    .sort((a, b) => b.owed - a.owed || a.toNationId - b.toNationId)[0];
  if (!best) return null;
  const income = Object.values(view.cities)
    .filter((city) => city.nationId === nationId && city.supplied)
    .reduce((sum, city) => sum + (city.population + city.agriculture + city.commerce) / 100, 0);
  if (income <= 0 || best.owed * 4 < income) return null;
  return { toNationId: best.toNationId, months: Math.min(MAX_MONTHS, Math.floor((24 * best.owed) / income)) };
}

/** 제의한 사실만 적는다. 조약은 엔진이 이어서 넣는 조약 입력이 만든다. */
export function offerPact(view: WorldView, nationId: number, tick: number, offer: PactOffer): CommandResult {
  const state = cloneWorld(view);
  basicNation(state, nationId).aid![String(offer.toNationId)]!.triedUntil =
    tick + TREATY_RESPONSE_MONTHS * TICKS_PER_MONTH;
  const sentence = logSentence([
    nationPart(state.nations[nationId]!),
    textPart(' → '),
    nationPart(state.nations[offer.toNationId]!),
    textPart(' '),
    actPart('nation_pact', '불가침 제의'),
    textPart(`: ${offer.months}개월`),
  ]);
  return {
    ...success(sentence.parts),
    effects: [{ kind: 'world', state }],
    history: [
      { nationId, ...sentence },
      { nationId: offer.toNationId, ...sentence },
    ],
    pactOffer: offer,
  };
}
