import { clonePlain } from '../plainClone';

export const sharedLedgers = new WeakSet<object>();

/** 휘하 상태를 복사한다. 얼린 행군 원장은 복사하지 않고 함께 쓴다. */
export function cloneCampaign<T extends { supplyLedger?: unknown }>(campaign: T): T {
  const { supplyLedger, ...rest } = campaign;
  if (!supplyLedger || typeof supplyLedger !== 'object' || !sharedLedgers.has(supplyLedger))
    return clonePlain(campaign);
  // 칸 순서까지 원래대로 둔다. 상태를 글자로 비교하는 곳이 있다.
  const copy = clonePlain(rest) as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(campaign).map((key) => [key, key === 'supplyLedger' ? supplyLedger : copy[key]]),
  ) as T;
}

/** 월드 상태를 통째로 복사한다. 얼린 행군 원장만 함께 쓰고 나머지는 structuredClone과 같다. */
export function cloneState<T extends object>(state: T): T {
  const campaign = (state as { campaign?: { supplyLedger?: unknown } }).campaign;
  if (!campaign?.supplyLedger) return clonePlain(state);
  const copy = clonePlain({ ...state, campaign: undefined }) as Record<string, unknown>;
  copy.campaign = cloneCampaign(campaign);
  return copy as T;
}
