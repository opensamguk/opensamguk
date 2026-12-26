// 컴퓨터 상대. 지금 상태만 보고 고르며 사람이 이번 국면에 고른 전법을 인자로 받지 않는다.
import { rngFor } from '@opensamguk/shared';
import {
  choiceAt,
  contextOf,
  gaugeOf,
  NO_SIGNATURES,
  outcome,
  settle,
  type ClashContext,
  type ClashGauge,
} from './core';
import { legalMoves, openMoves } from './hints';
import { CLASH_MOVES, CLASH_ROUNDS } from './tables';
import type { ChooseComputerMove, ClashMode, ClashMove, ClashSide, ClashState, ClashView } from './types';

/** 0합 표(행은 공격, 값이 클수록 공격에게 좋다)를 가상 경기로 풀어 두 쪽이 전법을 섞는 횟수를 구한다. */
export function mixMoves(table: readonly (readonly number[])[], times: number) {
  const rows = table.length;
  const columns = table[0]!.length;
  const attack = Array<number>(rows).fill(0);
  const defend = Array<number>(columns).fill(0);
  const rowSum = Array<number>(rows).fill(0);
  const columnSum = Array<number>(columns).fill(0);
  let a = 0;
  let d = 0;
  let value = 0;
  for (let n = 0; n < times; n++) {
    attack[a]!++;
    defend[d]!++;
    for (let i = 0; i < rows; i++) rowSum[i]! += table[i]![d]!;
    for (let j = 0; j < columns; j++) columnSum[j]! += table[a]![j]!;
    a = 0;
    d = 0;
    for (let i = 1; i < rows; i++) if (rowSum[i]! > rowSum[a]!) a = i;
    for (let j = 1; j < columns; j++) if (columnSum[j]! < columnSum[d]!) d = j;
  }
  for (let i = 0; i < rows; i++) for (let j = 0; j < columns; j++) value += attack[i]! * defend[j]! * table[i]![j]!;
  return { attack, defend, value: value / (times * times) };
}

const WIN = 10_000;
/** 아직 쓰지 않은 고유 전법 하나의 값. 급하지 않은 국면에 버리지 않게 한다. */
const KEEP = { field: 260, siege: 260 } as const;
const CARDS = [0, 1, 1, 2];
/** 공격이 얼마나 유리한지 어림한다. 이기면 10000, 지면 -10000 */
export function estimate(mode: ClashMode, g: ClashGauge): number {
  const end = outcome(mode, g);
  if (end) return end.winner === 'attack' ? WIN : -WIN;
  const morale = g.attackMorale - g.defendMorale;
  const kept = (CARDS[g.defendSpent]! - CARDS[g.attackSpent]!) * KEEP[mode];
  if (mode === 'field')
    return Math.round((g.frontBp - 5_000) * 0.8 + (g.attackBp - g.defendBp) * 0.8 + morale * 40) + kept;
  // 공성은 남은 국면 안에 성벽을 다 허물 수 있는지가 승패를 가른다.
  const left = CLASH_ROUNDS - g.done;
  return Math.round((left * 1_900 - g.wallBp) * 0.9 + (g.attackBp - g.defendBp) * 0.4 + morale * 30) + kept;
}

/** 앞 국면에 쓴 전법의 차례(없으면 -1)와 쓸 수 없는 고유 전법마다 지금 쓸 수 있는 전법의 차례 */
export function openTable(state: ClashView, side: ClashSide): (last: number, spent: number) => readonly number[] {
  const all: readonly ClashMove[] = CLASH_MOVES[state.mode][side];
  const at = (last: ClashMove | null) => openMoves(state, side, last).map((move) => all.indexOf(move));
  const rows = [null, ...all].map((last) => {
    const basic = at(last);
    return [0, 1, 2, NO_SIGNATURES].map((spent) => [...basic, ...[5, 6].filter((_, i) => !(spent & (1 << i)))]);
  });
  return (last, spent) => rows[last + 1]![spent]!;
}
type Open = Record<ClashSide, ReturnType<typeof openTable>>;

function lookAhead(c: ClashContext, g: ClashGauge, open: Open, depth: number): number[][] {
  return open.attack(g.attackLast, g.attackSpent).map((a) =>
    open.defend(g.defendLast, g.defendSpent).map((d) => {
      const next = settle(c, g, a, d, 1_000);
      if (depth <= 1 || outcome(c.mode, next)) return estimate(c.mode, next);
      return Math.round(mixMoves(lookAhead(c, next, open, depth - 1), 60).value);
    }),
  );
}

const LEVELS = {
  /** 한 국면 앞만 보고 열 번에 네 번은 아무 전법이나 쓴다. */
  easy: { depth: 1, carelessPercent: 40 },
  normal: { depth: 2, carelessPercent: 0 },
} as const;

/** 두 쪽이 서로 최선으로 섞을 때 이쪽이 각 전법을 쓰는 횟수. choiceAt의 차례이고 쓸 수 없는 전법은 0이다. */
export function computerPlan(state: ClashState, side: ClashSide, depth: number): number[] {
  const open = { attack: openTable(state, 'attack'), defend: openTable(state, 'defend') };
  const gauge = gaugeOf(state);
  const mix = mixMoves(lookAhead(contextOf(state), gauge, open, depth), 400)[side];
  const own =
    side === 'attack'
      ? open.attack(gauge.attackLast, gauge.attackSpent)
      : open.defend(gauge.defendLast, gauge.defendSpent);
  return Array.from({ length: 7 }, (_, i) => mix[own.indexOf(i)] ?? 0);
}

export const chooseComputerMove: ChooseComputerMove = (state, side, level) => {
  const legal = legalMoves(state, side);
  if (legal.length === 0) throw new Error('이미 끝난 싸움이라 쓸 수 있는 전법이 없다.');
  const { depth, carelessPercent } = LEVELS[level];
  const rng = rngFor(state.seed, 'clash-computer', side, state.round);
  if (rng.int(1, 100) <= carelessPercent) return rng.pick(legal);
  const plan = computerPlan(state, side, depth);
  let left = rng.int(
    1,
    plan.reduce((sum, n) => sum + n, 0),
  );
  return choiceAt(
    state.mode,
    side,
    plan.findIndex((n) => (left -= n) <= 0),
  );
};
