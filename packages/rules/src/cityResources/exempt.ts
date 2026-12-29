import type { WorldState } from '../model/world';

/** 인구에서 빼지 않고 모은 병사 수(exempt)를 함께 세는 수비병 행이나 부곡이다. */
type Force = { troops: number; exempt?: number };

/** 병력이 줄어든 자리에서는 이 값을 고치지 않는다. 인구에서 온 병사부터 줄어든 것으로 읽어 인구가 새로 생기지 않는다. */
export const exemptTroops = (force: Force) => Math.min(force.exempt ?? 0, force.troops);

/** 해산할 때 인구로 돌아가는 병사 수다. */
export const populationTroops = (force: Force) => force.troops - exemptTroops(force);

/** 병력을 더한다. 그 가운데 인구에서 빼지 않은 수를 함께 적는다. */
export function addForce(force: Force, amount: number, exempt = 0): void {
  const total = exemptTroops(force) + exempt;
  force.troops += amount;
  if (total > 0) force.exempt = total;
  else delete force.exempt;
}

/** 병력을 덜고, 옮겨 간 병사 가운데 인구에서 빼지 않은 수를 돌려준다. 비율대로 나누고 끝수는 옮기는 쪽에 둔다. */
export function takeForce(force: Force, amount: number): number {
  const exempt = exemptTroops(force);
  const moved = force.troops > 0 ? Math.min(exempt, amount, Math.ceil((exempt * amount) / force.troops)) : 0;
  force.troops -= amount;
  if (exempt > moved) force.exempt = exempt - moved;
  else delete force.exempt;
  return moved;
}

/** 해산한 병사를 도시 인구로 돌려준다. 상한을 넘는 만큼은 버리고, 이미 상한을 넘은 인구는 줄이지 않는다. */
export function returnToPopulation(city: WorldState['cities'][number], troops: number): number {
  const returned = Math.min(troops, Math.max(0, city.populationMax - city.population));
  city.population += returned;
  return returned;
}
