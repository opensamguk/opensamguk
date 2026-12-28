// 여섯 국면 전투의 재미 점수 (AC-INT-31-5). 축과 만점 기준은 docs/design/game-plan.md 3절이다.
// 실제 규칙 함수로 뒤에서부터 풀어 두 쪽의 최선을 구하고, 실제 엔진으로 여러 판을 돌려 다섯 축을 잰다.
import { mixMoves, openTable } from '../../packages/rules/src/clash/computer';
import {
  baseIndex,
  choiceAt,
  contextOf,
  gaugeOf,
  outcome,
  settle,
  type ClashContext,
  type ClashGauge,
} from '../../packages/rules/src/clash/core';
import {
  CLASH_MOVES,
  CLASH_ROUNDS,
  adviseMoves,
  createClash,
  legalMoves,
  resolveRound,
  type ClashChoice,
  type ClashMove,
  type ClashSetup,
  type ClashSide,
  type ClashState,
} from '../../packages/rules/src/clash/index';
import { CLASH_RULES } from '../../packages/rules/src/clash/tables';
import { rngFor, type Rng } from '../../packages/shared/src/rng';

export const AXES = ['고를 맛', '실력', '뒤집힘', '변화', '박자'] as const;
export type Axis = (typeof AXES)[number];
export interface ClashMeasure {
  /** 서로 최선으로 둘 때 살아남는 전법의 가짓수 */
  choices: number;
  /** 잘 고른 쪽과 아무렇게나 고른 쪽의 승률 차. 공격과 수비를 따로 잰다. */
  skill: Record<ClashSide, number>;
  /** 세 국면 뒤에 앞서던 쪽이 진 비율 */
  comeback: number;
  /** 나온 전법의 종류가 고른 정도, 0~1 */
  variety: number;
  /** 판세가 움직인 국면의 비율 */
  beat: number;
  /** 두 쪽이 최선일 때 공격이 이긴 비율 */
  attackWins: number;
  /** 한 전법만 고집한 쪽이 최선을 만나 이긴 비율. 가장 높은 전법 */
  oneMove: Record<ClashSide, { move: ClashMove; wins: number }>;
  /** 고유 전법을 쓴 국면의 비율. 없는 싸움은 0 */
  signed: number;
  rounds: number;
}
export type ClashScore = Record<Axis, number> & { 합: number };

const clamp = (value: number) => Math.max(0, Math.min(1, value));
/** low와 high 사이는 만점이고 zeroLow와 zeroHigh에서 0점이다. */
const band = (v: number, zeroLow: number, low: number, high: number, zeroHigh: number) =>
  v <= zeroLow || v >= zeroHigh
    ? 0
    : v < low
      ? (v - zeroLow) / (low - zeroLow)
      : v > high
        ? (zeroHigh - v) / (zeroHigh - high)
        : 1;
const round1 = (value: number) => Math.round(value * 10) / 10;

export function scoreClash(m: Pick<ClashMeasure, 'choices' | 'comeback' | 'variety' | 'beat'> & { skill: number }) {
  const axes: Record<Axis, number> = {
    '고를 맛': 20 * clamp((m.choices - 1) / 2),
    실력: 20 * band(m.skill, 0, 0.15, 0.4, 0.8),
    뒤집힘: 20 * band(m.comeback, 0, 0.15, 0.35, 0.6),
    변화: 20 * clamp(m.variety),
    박자: 20 * clamp(m.beat),
  };
  const total = AXES.reduce((sum, axis) => sum + axes[axis], 0);
  for (const axis of AXES) axes[axis] = round1(axes[axis]);
  return { ...axes, 합: round1(total) } satisfies ClashScore;
}
/** 통과하지 못한 까닭. 빈 목록이면 통과다. */
export function scoreFailures(score: ClashScore): string[] {
  return [
    ...(score.합 < 70 ? [`합 ${score.합}점`] : []),
    ...AXES.filter((axis) => score[axis] < 10).map((axis) => `${axis} ${score[axis]}점`),
  ];
}

/** 전력이 같은 두 쪽의 공격 승률이 머물러야 하는 범위다 (AC-INT-31-7). */
export const EVEN_WINS = { min: 0.4, max: 0.6 } as const;
export function evenFailures(attackWins: number): string[] {
  return attackWins >= EVEN_WINS.min && attackWins <= EVEN_WINS.max
    ? []
    : [`전력이 같은데 공격 승률 ${attackWins.toFixed(3)}`];
}

const GRID = {
  field: { troops: 5, bar: 9, morale: 3 },
  siege: { troops: 5, bar: 11, morale: 3 },
} as const;
/** 고유 전법 예순넷을 훑어 잴 때 쓰는 성긴 눈금 */
const COARSE = {
  field: { troops: 4, bar: 7, morale: 3 },
  siege: { troops: 4, bar: 9, morale: 3 },
} as const;
const MORALE_STEP = 15;
/** 양쪽이 앞 국면에 쓴 전법의 짝 */
const LAST_PAIRS = 25;
interface Policy {
  value: (g: ClashGauge) => number;
  /** 부장이 다쳤으면 다친 대로 이번 국면을 다시 푼다. */
  mix: (g: ClashGauge, now?: ClashContext) => { attack: number[]; defend: number[] };
}

/** 처음 상태에서 고유 전법을 하나씩 써 갈 때 나올 수 있는 '쓸 수 없는 고유 전법'들 */
const spentFrom = (first: number) => [0, 1, 2, 3].filter((mask) => (mask & first) === first);

/** 뒤에서부터 푼다. 병력, 전선이나 성벽, 사기 차이를 눈금으로 나누고 사이는 잇는다. */
export function solveClash(start: ClashState, coarse = false): Policy {
  const { mode } = start;
  const grid = coarse ? COARSE[mode] : GRID[mode];
  const context = contextOf(start);
  const floor = CLASH_RULES.breakBp[mode].attack;
  const barKey = mode === 'field' ? 'frontBp' : 'wallBp';
  const middle = (grid.morale - 1) / 2;
  const first = gaugeOf(start);
  const masks = { attack: spentFrom(first.attackSpent), defend: spentFrom(first.defendSpent) };
  const maskSlot = (a: number, d: number) => masks.attack.indexOf(a) * masks.defend.length + masks.defend.indexOf(d);
  const pairs = masks.attack.flatMap((attackSpent) =>
    masks.defend.map((defendSpent) => ({ attackSpent, defendSpent })),
  );
  const size = pairs.length * grid.troops * grid.troops * grid.bar * grid.morale * LAST_PAIRS;
  const values = Array.from({ length: CLASH_ROUNDS + 1 }, () => new Float64Array(size));
  const open = { attack: openTable(start, 'attack'), defend: openTable(start, 'defend') };
  const lucks = mode === 'field' ? [800, 1_200] : [700, 1_000, 1_300];
  const slot = (a: number, d: number, b: number, k: number, last: number) =>
    // 앞 국면의 전법 짝과 남은 고유 전법은 last에 함께 담는다.
    (((a * grid.troops + d) * grid.bar + b) * grid.morale + k) * LAST_PAIRS * pairs.length + last;

  const value = (g: ClashGauge): number => {
    const end = outcome(mode, g);
    if (end) return end.winner === 'attack' ? 1 : 0;
    const table = values[g.done]!;
    const last =
      (g.attackLast < 0 ? 0 : g.attackLast * 5 + g.defendLast) + maskSlot(g.attackSpent, g.defendSpent) * LAST_PAIRS;
    const a = ((g.attackBp - floor) / (10_000 - floor)) * (grid.troops - 1);
    const d = ((g.defendBp - floor) / (10_000 - floor)) * (grid.troops - 1);
    const b = (g[barKey] / 10_000) * (grid.bar - 1);
    const k = Math.max(0, Math.min(grid.morale - 1, (g.attackMorale - g.defendMorale) / (MORALE_STEP * 2) + middle));
    const a0 = Math.floor(a);
    const d0 = Math.floor(d);
    const b0 = Math.floor(b);
    const k0 = Math.floor(k);
    // 눈금에 딱 맞는 축은 위쪽 눈금을 보지 않는다.
    let sum = 0;
    for (let i = a0; i <= Math.ceil(a); i++) {
      const wa = i === a0 ? 1 - a + a0 : a - a0;
      for (let j = d0; j <= Math.ceil(d); j++) {
        const wd = wa * (j === d0 ? 1 - d + d0 : d - d0);
        for (let m = b0; m <= Math.ceil(b); m++) {
          const wb = wd * (m === b0 ? 1 - b + b0 : b - b0);
          for (let n = k0; n <= Math.ceil(k); n++)
            sum += wb * (n === k0 ? 1 - k + k0 : k - k0) * table[slot(i, j, m, n, last)]!;
        }
      }
    }
    return sum;
  };
  // 앞 국면의 전법은 쉬는 부대인지로만 값에 걸린다. 한 자리에서 (전법, 전법, 쉬는지, 쉬는지)마다 한 번만 셈한다.
  const payoff = (g: ClashGauge, known = new Map<number, number>(), now = context) =>
    open.attack(g.attackLast, g.attackSpent).map((a) =>
      open.defend(g.defendLast, g.defendSpent).map((d) => {
        const key = a * 28 + d * 4 + Number(a === g.attackLast) * 2 + Number(d === g.defendLast);
        let sum = known.get(key);
        if (sum === undefined) {
          sum = 0;
          for (const luck of lucks) sum += value(settle(now, g, a, d, luck)) / lucks.length;
          known.set(key, sum);
        }
        return sum;
      }),
    );
  for (let done = CLASH_ROUNDS - 1; done > 0; done--)
    for (let a = 0; a < grid.troops; a++)
      for (let d = 0; d < grid.troops; d++)
        for (let b = 0; b < grid.bar; b++)
          for (let k = 0; k < grid.morale; k++)
            for (const [m, spent] of pairs.entries()) {
              const known = new Map<number, number>();
              for (let last = 0; last < LAST_PAIRS; last++) {
                const g: ClashGauge = {
                  done,
                  attackBp: Math.round(floor + (a / (grid.troops - 1)) * (10_000 - floor)),
                  defendBp: Math.round(floor + (d / (grid.troops - 1)) * (10_000 - floor)),
                  attackMorale: 70 + (k - middle) * MORALE_STEP,
                  defendMorale: 70 - (k - middle) * MORALE_STEP,
                  frontBp: 5_000,
                  wallBp: 0,
                  attackLast: Math.floor(last / 5),
                  defendLast: last % 5,
                  ...spent,
                };
                g[barKey] = Math.round((b / (grid.bar - 1)) * 10_000);
                const end = outcome(mode, g);
                values[done]![slot(a, d, b, k, last + m * LAST_PAIRS)] = end
                  ? Number(end.winner === 'attack')
                  : tableValue(payoff(g, known));
              }
            }
  const spread = (counts: number[], own: readonly number[]) =>
    Array.from({ length: 7 }, (_, i) => (counts[own.indexOf(i)] ?? 0) / 300);
  return {
    value: (g) => (g.done === 0 ? mixMoves(payoff(g), 300).value : value(g)),
    mix: (g, now = context) => {
      const { attack, defend } = mixMoves(payoff(g, new Map(), now), 300);
      return {
        attack: spread(attack, open.attack(g.attackLast, g.attackSpent)),
        defend: spread(defend, open.defend(g.defendLast, g.defendSpent)),
      };
    },
  };
}

export type Player = (state: ClashState, rng: Rng) => ClashChoice;
export const randomPlayer =
  (side: ClashSide): Player =>
  (state, rng) =>
    rng.pick(legalMoves(state, side));
export function playClash(
  start: ClashState,
  players: Record<ClashSide, Player>,
  rng: Rng,
  seen?: (s: ClashState) => void,
) {
  let state = start;
  while (!state.result) {
    state = resolveRound(state, players.attack(state, rng), players.defend(state, rng)).state;
    seen?.(state);
  }
  return state;
}

/** 부장 셋이 권한 전법 가운데 하나를 그대로 따른다. 권하는 부장이 없으면 fallback이 둔다. */
export const adviceFollower =
  (side: ClashSide, fallback: Player): Player =>
  (state, rng) => {
    const advice = adviseMoves(state, side);
    return advice.length > 0 ? rng.pick(advice).choice : fallback(state, rng);
  };

/** 섞을 것 없이 한 짝이 서로 최선이면 그 값. 아니면 가상 경기로 푼다. */
function tableValue(table: number[][]): number {
  const low = Math.max(...table.map((row) => Math.min(...row)));
  const high = Math.min(...table[0]!.map((_, j) => Math.max(...table.map((row) => row[j]!))));
  return low >= high ? low : mixMoves(table, 100).value;
}

const effective = (mix: number[]) => Math.exp(-mix.reduce((sum, p) => sum + (p > 0 ? p * Math.log(p) : 0), 0));
function draw(mix: number[], rng: Rng): number {
  let left = rng.next();
  const at = mix.findIndex((p) => (left -= p) < 0);
  return at >= 0 ? at : mix.findLastIndex((p) => p > 0);
}

function bestPlayers(start: ClashState, policy: Policy): Record<ClashSide, Player> {
  // 두 쪽이 같은 국면을 풀므로 마지막 답을 함께 쓴다.
  let solved: { state: ClashState; mix: ReturnType<Policy['mix']> } | undefined;
  const best =
    (side: ClashSide): Player =>
    (state, rng) => {
      if (solved?.state !== state) solved = { state, mix: policy.mix(gaugeOf(state), contextOf(state)) };
      return choiceAt(start.mode, side, draw(solved.mix[side], rng));
    };
  return { attack: best('attack'), defend: best('defend') };
}
/** side가 이긴 비율 */
function winRate(start: ClashState, name: string, players: Record<ClashSide, Player>, side: ClashSide, games: number) {
  let wins = 0;
  for (let n = 0; n < games; n++)
    if (playClash({ ...start, seed: `${name}-${n}` }, players, rngFor(name, n)).result!.winner === side) wins++;
  return wins / games;
}

export function measureClash(setup: Omit<ClashSetup, 'seed'>, games: number): ClashMeasure {
  const start = createClash({ ...setup, seed: 'score' });
  const { mode } = start;
  const policy = solveClash(start);
  const both = bestPlayers(start, policy);

  let [choices, wins, back, led, moved, rounds, signed] = [0, 0, 0, 0, 0, 0, 0];
  const used = new Map<string, number>();
  const count = (key: string) => used.set(key, (used.get(key) ?? 0) + 1);
  for (let n = 0; n < games; n++) {
    const rng = rngFor('best', n);
    let state: ClashState = { ...start, seed: `best-${n}` };
    let lead = 0;
    while (!state.result) {
      const before = gaugeOf(state);
      const context = contextOf(state);
      const mix = policy.mix(before, context);
      choices += Math.sqrt(effective(mix.attack) * effective(mix.defend));
      const attack = draw(mix.attack, rng);
      const defend = draw(mix.defend, rng);
      signed += (Number(attack >= 5) + Number(defend >= 5)) / 2;
      count(`attack-${baseIndex(context, 'attack', attack)}`);
      count(`defend-${baseIndex(context, 'defend', defend)}`);
      state = resolveRound(state, choiceAt(mode, 'attack', attack), choiceAt(mode, 'defend', defend)).state;
      const after = gaugeOf(state);
      const swing = Math.max(
        before.attackBp - after.attackBp,
        before.defendBp - after.defendBp,
        mode === 'field' ? Math.abs(before.frontBp - after.frontBp) : before.wallBp - after.wallBp,
      );
      if (swing >= 600 || Math.abs(policy.value(after) - policy.value(before)) >= 0.08) moved++;
      rounds++;
      if (after.done === 3 && !state.result) lead = policy.value(after) - 0.5;
    }
    const won = state.result.winner === 'attack';
    if (won) wins++;
    if (lead !== 0) {
      led++;
      if (lead > 0 !== won) back++;
    }
  }
  const total = 2 * rounds;
  const variety = -[...used.values()].reduce((sum, n) => sum + (n / total) * Math.log(n / total), 0) / Math.log(10);
  const attackWins = wins / games;
  const oneMove = (side: ClashSide) => {
    const other = side === 'attack' ? 'defend' : 'attack';
    const basics = CLASH_MOVES[mode][side].filter((move) => legalMoves(start, side).includes(move));
    const rates = basics.map((move) => {
      const stubborn: Player = (state, rng) => {
        const legal = legalMoves(state, side);
        return legal.includes(move) ? move : rng.pick(legal);
      };
      const players = { [side]: stubborn, [other]: both[other] } as Record<ClashSide, Player>;
      return { move, wins: winRate(start, `one-${side}-${move}`, players, side, Math.ceil(games / 5)) };
    });
    return rates.reduce((a, b) => (b.wins > a.wins ? b : a));
  };
  return {
    choices: choices / rounds,
    skill: {
      attack: attackWins - winRate(start, 'random', { ...both, attack: randomPlayer('attack') }, 'attack', games),
      defend: 1 - attackWins - winRate(start, 'random', { ...both, defend: randomPlayer('defend') }, 'defend', games),
    },
    comeback: led ? back / led : 0,
    variety,
    beat: moved / rounds,
    attackWins,
    oneMove: { attack: oneMove('attack'), defend: oneMove('defend') },
    rounds: rounds / games,
    signed: signed / rounds,
  };
}

/** 두 쪽이 최선일 때 공격이 이길 확률을 표에서 바로 읽는다. 고유 전법끼리 견줄 때 쓴다. */
export function valueOf(setup: Omit<ClashSetup, 'seed'>): number {
  const start = createClash({ ...setup, seed: 'value' });
  return solveClash(start, true).value(gaugeOf(start));
}

/** 진언만 따르는 쪽이 최선보다 덜 이긴 만큼. 같은 씨앗으로 견준다. */
export function measureAdvice(setup: Omit<ClashSetup, 'seed'>, games: number): Record<ClashSide, number> {
  const start = createClash({ ...setup, seed: 'advice' });
  const both = bestPlayers(start, solveClash(start));
  const attackWins = winRate(start, 'advice', both, 'attack', games);
  const lost = (side: ClashSide) => {
    const follower = { ...both, [side]: adviceFollower(side, both[side]) };
    return (side === 'attack' ? attackWins : 1 - attackWins) - winRate(start, 'advice', follower, side, games);
  };
  return { attack: lost('attack'), defend: lost('defend') };
}
