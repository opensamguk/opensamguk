// 국가 베팅의 출처: core2026 81e101ff(MIT, resources/NOTICE.md)의 app/game-engine/src/turn/monthlyNationBettingAction.ts,
// app/game-engine/src/turn/databaseHooks.ts, resources/scenario/extensions/events/classic.json.
import { TICKS_PER_MONTH } from '../clock/constants';
import type { ContestEffects } from '../contest/effects';
import type { ContestState, NationBettingState } from '../contest/state';
import { number } from '../contest/text';
import { lineageActive, lineageYear } from '../lineage/eligibility';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import { publicNationPower } from '../ranking';
import { isTroopLeader } from '../worldEvents/state';
import { nationBettingPayouts } from './payout';

/** 관문과 야지가 아닌 도시를 가진 나라다. 원작의 "레벨이 0보다 큰 나라"와 같다. */
export function standingNations(world: WorldView): number[] {
  const ids = new Set<number>();
  for (const city of Object.values(world.cities))
    if (city.nationId !== null && city.kind !== 'PASS' && city.kind !== 'FIELD') ids.add(city.nationId);
  return [...ids].filter((id) => world.nations[id]).sort((a, b) => a - b);
}

const nationBettingTotal = (row: DeepReadonly<NationBettingState>): number =>
  row.bonus + row.bets.reduce((sum, bet) => sum + bet.amount, 0);
const bettingName = (nations: number) => (nations === 1 ? '천통국' : `최후 ${nations}국`);
const monthText = (world: WorldView, tick: number) =>
  `${lineageYear(world, tick)}년 ${(Math.floor(tick / TICKS_PER_MONTH) % 12) + 1}월`;

/** 일정에 닿은 내기를 연다. */
export function openNationBettings(
  state: WorldState,
  contest: ContestState,
  tick: number,
  effects: ContestEffects,
): void {
  const { config, nationBetting } = contest;
  const standing = standingNations(state);
  config.nationBetting.schedule.forEach((plan, index) => {
    if (nationBetting.done.includes(index) || tick < plan.afterYears * 12 * TICKS_PER_MONTH) return;
    if (plan.maxNations !== null && standing.length > plan.maxNations) return;
    nationBetting.done.push(index);
    // 남은 나라가 고를 수보다 많지 않으면 이미 결과가 나온 셈이라 열지 않는다.
    if (standing.length <= plan.nations) return;
    const at = { seed: contest.seed, tick, year: lineageYear(state, tick) };
    const generals = Object.values(state.generals).filter((row) => lineageActive(state, row.id, tick));
    const candidates = standing
      .map((id) => ({
        id,
        name: state.nations[id]!.name,
        color: state.nations[id]!.color,
        power: publicNationPower(state, id, at),
        generals: generals.filter((row) => row.nationId === id && !isTroopLeader(state, row.id)).length,
        cities: Object.values(state.cities).filter((row) => row.nationId === id).length,
      }))
      .sort((a, b) => b.power - a.power || a.id - b.id);
    nationBetting.open.push({
      id: nationBetting.nextId++,
      name: `${bettingName(plan.nations)} 예상`,
      selectCount: plan.nations,
      bonus: plan.bonus,
      openedTick: tick,
      closesTick: tick + config.nationBetting.closeTurns * TICKS_PER_MONTH,
      candidates,
      bets: [],
    });
    effects.news.push({
      kind: 'betting',
      text: `【내기】 ${plan.nations > 1 ? '중원의 강자를' : '천하통일 후보를'} 점치는 내기가 열렸습니다! 호사가들을 기다립니다!`,
    });
    for (const general of generals)
      if (general.userId !== null)
        effects.logs.push({
          generalId: general.id,
          text: `새로운 ${bettingName(plan.nations)} 내기가 열렸습니다. 천통국 베팅란에서 걸 수 있습니다.`,
        });
  });
}

/** 결과가 나온 내기가 있는지 본다. 나라 수는 도시를 가진 나라만 센다. */
export const nationBettingDecided = (
  open: readonly Pick<NationBettingState, 'selectCount'>[],
  nations: number,
): boolean => open.some((row) => nations <= row.selectCount);

/**
 * 남은 나라가 고를 수까지 줄어든 내기를 정산한다. 수가 딱 맞으면 배당하고,
 * 한꺼번에 여럿이 망해 건너뛰었으면 당첨을 정할 수 없어 건 포인트를 돌려준다. force면 나머지도 모두 돌려준다.
 */
export function settleNationBettings(
  state: WorldState,
  contest: ContestState,
  tick: number,
  effects: ContestEffects,
  force = false,
): void {
  if (!contest.nationBetting.open.length) return;
  const standing = standingNations(state);
  contest.nationBetting.open = contest.nationBetting.open.filter((row) => {
    if (standing.length > row.selectCount && !force) return true;
    const settled = standing.length === row.selectCount;
    // 내기가 열린 뒤 생긴 나라가 이기면 그 자리를 맞힌 사람은 없다.
    const winners = settled
      ? row.candidates.flatMap((nation, index) => (standing.includes(nation.id) ? [index] : []))
      : [];
    const total = nationBettingTotal(row);
    const rows = settled
      ? nationBettingPayouts({ selectCount: row.selectCount, winners, total, stakes: row.bets })
      : row.bets.map((bet) => ({ matched: 0, payout: bet.amount }));
    const bets = row.bets.map((bet, index) => ({ ...bet, ...rows[index]! }));
    bets.forEach((bet, index) => {
      if (bet.payout === 0) return;
      const label = bet.matched === row.selectCount ? '베팅 당첨' : `베팅 부분 당첨(${bet.matched}/${row.selectCount})`;
      effects.heritage.push({
        userId: bet.userId,
        kind: settled ? 'BET_PAYOUT' : 'BET_REFUND',
        delta: bet.payout,
        key: `nation-bet:${row.id}:${index}`,
        text: settled
          ? `${row.name} ${label} 보상으로 ${number(bet.payout)} 포인트를 받음.`
          : `${row.name} 내기가 무효가 되어 ${number(bet.payout)} 포인트를 돌려받음.`,
      });
    });
    effects.records.push({
      kind: 'betting',
      number: row.id,
      name: row.name,
      selectCount: row.selectCount,
      bonus: row.bonus,
      openedTick: row.openedTick,
      closesTick: row.closesTick,
      closedTick: tick,
      outcome: settled ? 'settled' : 'refunded',
      candidates: row.candidates.map((nation, index) => ({ ...nation, won: winners.includes(index) })),
      winners,
      total,
      paid: rows.reduce((sum, bet) => sum + bet.payout, 0),
      bets,
    });
    effects.news.push({
      kind: 'betting',
      text: `【내기】 ${monthText(state, row.openedTick)}에 열렸던 ${row.name} 내기의 결과가 나왔습니다!`,
    });
    return false;
  });
}
