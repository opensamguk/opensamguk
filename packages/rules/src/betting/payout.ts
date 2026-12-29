// 국가 베팅 배당의 출처: core2026 81e101ff, app/game-engine/src/betting/nationBettingSettlement.ts (MIT, resources/NOTICE.md).
/**
 * total을 weights의 비율로 나눈다. 나눈 값의 합은 언제나 total과 같다.
 * 원작은 사람마다 반올림해 합이 어긋날 수 있다. 여기서는 내림한 뒤 나머지가 큰 쪽부터 1씩 더 준다.
 */
export function apportion(total: number, weights: readonly number[]): number[] {
  if (![total, ...weights].every((value) => Number.isSafeInteger(value) && value >= 0))
    throw new Error('나눌 금액은 0 이상의 정수여야 합니다.');
  const sum = weights.reduce((acc, value) => acc + value, 0);
  if (sum === 0) return weights.map(() => 0);
  const shares = weights.map((weight, index) => {
    const product = BigInt(total) * BigInt(weight);
    return { index, share: Number(product / BigInt(sum)), rest: Number(product % BigInt(sum)) };
  });
  let left = total - shares.reduce((acc, row) => acc + row.share, 0);
  for (const row of [...shares].sort((a, b) => b.rest - a.rest || a.index - b.index)) {
    if (left <= 0) break;
    row.share++;
    left--;
  }
  return shares.map((row) => row.share);
}

export type NationStake = { selection: readonly number[]; amount: number };
export const matchedCount = (selection: readonly number[], winners: readonly number[]): number =>
  selection.filter((index) => winners.includes(index)).length;

/**
 * 한 나라를 고르는 내기는 맞힌 사람이 모두 나눈다. 여럿이면 다 맞힌 쪽부터 절반씩 떼고,
 * 맞힌 사람이 없는 몫은 아래로 내리고 남은 것은 가장 많이 맞힌 쪽에 더한다. 보너스도 total에 든다.
 * 맞힌 사람이 아무도 없으면 원작처럼 아무도 받지 않는다.
 */
export function nationBettingPayouts(input: {
  selectCount: number;
  winners: readonly number[];
  total: number;
  stakes: readonly NationStake[];
}): { matched: number; payout: number }[] {
  const { selectCount, winners, total, stakes } = input;
  const result = stakes.map((row) => ({ matched: matchedCount(row.selection, winners), payout: 0 }));
  const lowest = selectCount === 1 ? selectCount : 1;
  const tiers: { indexes: number[]; reward: number }[] = [];
  let given = total;
  let carried = 0;
  for (let matched = selectCount; matched >= lowest; matched--) {
    given /= 2;
    carried += given;
    const indexes = result.flatMap((row, index) => (row.matched === matched ? [index] : []));
    if (!indexes.length) continue;
    tiers.push({ indexes, reward: Math.floor(carried) });
    carried = 0;
  }
  if (!tiers.length) return result;
  tiers[0]!.reward += total - tiers.reduce((sum, tier) => sum + tier.reward, 0);
  for (const tier of tiers) {
    const shares = apportion(
      tier.reward,
      tier.indexes.map((index) => stakes[index]!.amount),
    );
    tier.indexes.forEach((index, at) => {
      result[index]!.payout = shares[at]!;
    });
  }
  return result;
}
