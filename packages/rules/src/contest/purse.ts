import type { WorldState, WorldView } from '../model/world';
import { lineageAlive } from '../lineage/eligibility';

export type Purse = { gold?: number; rice?: number };

/** 받을 사람을 찾는다. 세상을 떠났으면 후계자를 따라가고 아무도 없으면 null이다. */
export function payeeOf(world: WorldView, generalId: number): number | null {
  const seen = new Set<number>();
  let id: number | null = generalId;
  while (id !== null && !seen.has(id)) {
    if (lineageAlive(world, id)) return id;
    seen.add(id);
    id = world.lineage?.persons[String(id)]?.successorId ?? null;
  }
  return null;
}

/** 적힌 장수의 몫을 지금 이 장수가 받는지 본다. 떠난 장수의 경매와 입찰은 후계자의 것이다. */
export const isPayee = (world: WorldView, fromId: number | null | undefined, generalId: number): boolean =>
  fromId != null && payeeOf(world, fromId) === generalId;

/** 돌려주거나 나눠 줄 자원을 더하고 실제로 받은 장수를 돌려준다. 받을 사람이 없으면 자원은 사라지고 null이다. */
export function credit(state: WorldState, generalId: number, purse: Purse): number | null {
  const id = payeeOf(state, generalId);
  if (id === null) return null;
  const general = state.generals[id]!;
  general.gold += purse.gold ?? 0;
  general.rice += purse.rice ?? 0;
  if (general.gold > 2_147_483_647 || general.rice > 2_147_483_647)
    throw new Error('장수 자원이 저장 범위를 넘습니다.');
  return id;
}
