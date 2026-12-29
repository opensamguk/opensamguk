import { TICKS_PER_MONTH } from '../clock/constants';
import { cancelAuction, finalizeAuction, openNeutralAuctions } from '../auction/resource';
import { cancelUniqueAuction, closeUniqueAuction } from '../auction/uniqueSale';
import { openNationBettings, settleNationBettings } from '../betting/nation';
import { cloneWorld } from '../model/clone';
import type { WorldState, WorldView } from '../model/world';
import { advanceTournament, cancelTournament, startMonthlyTournament } from '../tournament/season';
import { contestEffects, type ContestEffects } from './effects';
import { contestDueTick, readContestState, type ContestState } from './state';

export type ContestSettlement = { state: WorldState; effects: ContestEffects };

/** tick까지 때가 된 경기와 마감을 이른 것부터 모두 처리한다. */
function advance(state: WorldState, contest: ContestState, tick: number, effects: ContestEffects): void {
  settleNationBettings(state, contest, tick, effects);
  for (;;) {
    const due = contestDueTick(contest);
    if (due === null || due > tick) return;
    const closing = contest.auction.open.filter((row) => row.closesTick < due);
    const sales = contest.auction.unique.filter((row) => row.closesTick < due);
    if (closing.length || sales.length) {
      contest.auction.open = contest.auction.open.filter((row) => row.closesTick >= due);
      for (const row of closing) finalizeAuction(state, row, effects);
      // 아직 넘길 수 없는 경매는 마감을 미루고 남는다.
      const closed = new Set(sales.filter((row) => !closeUniqueAuction(state, row, effects)));
      contest.auction.unique = contest.auction.unique.filter((row) => !closed.has(row));
    } else advanceTournament(state, contest, effects);
  }
}

/** 엔진이 다음 장수 턴이나 월 정산 앞에서 부르는 한 걸음이다. 받은 상태는 바꾸지 않는다. */
export function advanceContests(world: WorldView, tick: number): ContestSettlement {
  const state = cloneWorld(world);
  const effects = contestEffects();
  const { contest } = state;
  if (!contest || contest.closed) return { state, effects };
  advance(state, contest, tick, effects);
  state.contest = readContestState(contest);
  return { state, effects };
}

/**
 * 달이 바뀔 때 새 대회, 국가 베팅, 상인의 매물을 연다. 앞 달에 남은 걸음이 있으면 먼저 마친다.
 * 달이 바뀌는 바로 그때 마감되는 것도 여기서 끝내, 월 해시가 그때의 상태와 같게 한다.
 */
export function settleContests(world: WorldView, tick: number): ContestSettlement {
  const state = cloneWorld(world);
  const { contest } = state;
  const effects = contestEffects();
  if (!contest) return { state, effects };
  if (tick !== contest.monthlyTick + TICKS_PER_MONTH)
    throw new Error('토너먼트와 경매의 월 정산이 겹치거나 달을 건너뛰었습니다.');
  contest.monthlyTick = tick;
  if (contest.closed) return { state, effects };
  advance(state, contest, tick - 1, effects);
  startMonthlyTournament(state, contest, tick, effects);
  openNationBettings(state, contest, tick, effects);
  openNeutralAuctions(state, contest, tick);
  advance(state, contest, tick, effects);
  state.contest = readContestState(contest);
  return { state, effects };
}

/**
 * 월드가 끝날 때 맡아 둔 돈과 물건을 모두 돌려준다. 결과가 나온 국가 베팅은 정산하고 나머지는 환불한다.
 * 엔진의 종료 저장과 순수 재생이 같은 함수를 부른다. 이미 정리했으면 null이다.
 */
export function closeContests(world: WorldView, tick: number): ContestSettlement | null {
  if (!world.contest || world.contest.closed) return null;
  const state = cloneWorld(world);
  const contest = state.contest!;
  const effects = contestEffects();
  if (contest.tournament.open) cancelTournament(state, contest, tick, effects);
  settleNationBettings(state, contest, tick, effects, true);
  for (const row of contest.auction.open) cancelAuction(state, row, tick, effects);
  for (const row of contest.auction.unique) cancelUniqueAuction(state, row, tick, effects);
  contest.auction.open = [];
  contest.auction.unique = [];
  contest.closed = true;
  state.contest = readContestState(contest);
  return { state, effects };
}
