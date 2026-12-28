import type { Failure } from '../commands/types';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import { missingGoodsGold } from './costs';
import { assertLogisticsConserved, type LogisticsMovement } from './ledger';
import {
  LOGISTICS_GOODS,
  logisticsQuantity,
  readLogisticsState,
  type LogisticsGoods,
  type LogisticsState,
} from './state';

export { missingGoodsGold, recruitGoods } from './costs';

function current(view: WorldView): LogisticsState {
  return readLogisticsState(view.logistics, view);
}

// 물자를 사는 데 쓸 수 있는 금. 따로 주지 않으면 도시 금 전부다.
const marketFunds = (view: WorldView, cityKey: number) => view.cityResources?.cities[String(cityKey)]?.gold ?? 0;

function costFailure(
  state: DeepReadonly<LogisticsState>,
  cityKey: number,
  cost: Readonly<LogisticsGoods>,
  funds: number,
): Failure | null {
  if (LOGISTICS_GOODS.some((good) => !Number.isSafeInteger(cost[good]) || cost[good] < 0))
    throw new Error('물류 소비 비용은 음수가 아닌 안전 정수여야 합니다.');
  const stock = state.cities[String(cityKey)];
  if (!stock) throw new Error('물류 소비 거점이 없습니다.');
  const gold = missingGoodsGold(state.config.trade, stock, cost);
  if (gold > funds)
    return {
      code: 'NO_GOODS',
      message: `철, 목재, 말을 사들일 금 ${gold.toLocaleString('ko-KR')}이 모자랍니다.`,
    };
  if (
    LOGISTICS_GOODS.some((good) => Math.min(stock[good], cost[good]) > 0) &&
    !logisticsQuantity.safeParse(state.revision + 1).success
  )
    return { code: 'BAD_STATE', message: '물류 변경 횟수의 한도에 도달했습니다.' };
  return null;
}

export function checkCityGoods(view: WorldView, cityKey: number, cost: Readonly<LogisticsGoods>): Failure | null {
  return cityGoodsChecker(view, cityKey)(cost);
}

/** 같은 월드에서 여러 비용을 물을 때 쓴다. 물류 전체 검사는 처음 물을 때 한 번만 한다. */
export function cityGoodsChecker(view: WorldView, cityKey: number) {
  let state: LogisticsState | undefined;
  return (cost: Readonly<LogisticsGoods>) =>
    costFailure((state ??= current(view)), cityKey, cost, marketFunds(view, cityKey));
}

/** 창고 재고를 먼저 쓰고 모자란 만큼은 도시 금으로 산다. 부른 쪽은 payCityGoods로 재고와 금을 함께 반영한다. */
export function consumeCityGoods(
  view: WorldView,
  cityKey: number,
  cost: Readonly<LogisticsGoods>,
  funds = marketFunds(view, cityKey),
) {
  const logistics = current(view);
  const failure = costFailure(logistics, cityKey, cost, funds);
  if (failure) return { ok: false as const, ...failure };
  const stock = logistics.cities[String(cityKey)]!;
  const gold = missingGoodsGold(logistics.config.trade, stock, cost);
  let used = false;
  for (const good of LOGISTICS_GOODS) {
    const amount = Math.min(stock[good], cost[good]);
    if (amount === 0) continue;
    stock[good] -= amount;
    used = true;
  }
  if (used) logistics.revision++;
  return { ok: true as const, logistics, gold, cityKey };
}

export function payCityGoods(state: WorldState, spent: Extract<ReturnType<typeof consumeCityGoods>, { ok: true }>) {
  state.logistics = spent.logistics;
  if (spent.gold > 0) state.cityResources!.cities[String(spent.cityKey)]!.gold -= spent.gold;
}

// 한 차례의 개인·국가 명령을 모두 반영한 뒤 한 번 기록한다. 이동·교역은 별도 입력 경로다.
export function logisticsCommandMovements(before: WorldView, after: WorldView): LogisticsMovement[] {
  if (!before.logistics && !after.logistics) {
    throw new Error('물류 판의 재고가 없습니다.');
    return [];
  }
  const prior = current(before),
    next = current(after);
  const metadata = (state: LogisticsState) => ({
    ...state,
    revision: 0,
    cities: Object.fromEntries(Object.entries(state.cities).map(([key, city]) => [key, { level: city.level }])),
  });
  if (JSON.stringify(metadata(prior)) !== JSON.stringify(metadata(next)))
    throw new Error('일반 명령이 물류 소비 밖의 상태를 바꿨습니다.');
  const rows: LogisticsMovement[] = [];
  for (const key of Object.keys(prior.cities).sort((a, b) => Number(a) - Number(b))) {
    for (const good of LOGISTICS_GOODS) {
      const delta = next.cities[key]![good] - prior.cities[key]![good];
      if (delta > 0) throw new Error('일반 명령은 원자재를 생산할 수 없습니다.');
      if (delta < 0) rows.push({ holder: 'city', id: Number(key), good, delta, reason: 'CONSUME' });
    }
  }
  if (rows.length ? next.revision <= prior.revision : next.revision !== prior.revision)
    throw new Error('물류 소비와 변경 횟수가 다릅니다.');
  assertLogisticsConserved(prior, next, rows);
  return rows;
}
