// 국면 하나를 셈하는 정수 함수. 야전과 공성이 함께 쓰고 엔진, 컴퓨터 상대, 점수 검사가 모두 이 함수를 부른다.
// 셈은 사칙연산과 반올림만 쓰므로 어느 기계에서도 결과가 같다.
import {
  CLASH_MOVES,
  CLASH_ROUNDS,
  CLASH_RULES,
  FIELD_EVEN,
  FIELD_EVEN_PUSH,
  FIELD_WINS,
  FIRE_WITHOUT_LADDER,
} from './tables';
import { GROUND_PM, MOVE_INFO, SIEGE_TABLE, type ClashCell } from './tables';
import { SIGNATURE_SLOTS, signatureOf, useOf, REGIONAL_CREWS, type SignatureEffect } from './signature';
import type {
  ClashAide,
  ClashArmy,
  ClashChoice,
  ClashEndReason,
  ClashMode,
  ClashMove,
  ClashResult,
  ClashSide,
  ClashView,
  SignatureSlot,
} from './types';

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const scale = (value: number, pm: number) => Math.round((value * pm) / 1_000);

/** 한 국면 안에서 바뀌지 않는 값. 부장이 다치면 다음 국면에 달라진다. */
export interface ClashContext {
  mode: ClashMode;
  /** 땅, 장수, 병종이 곱하는 값. CLASH_MOVES의 차례를 따르고 병종 전법과 특기 전법이 뒤에 온다. */
  attackPm: number[];
  defendPm: number[];
  /** 고유 전법. 칸이 비었으면 null */
  attackSignatures: SignatureCard[];
  defendSignatures: SignatureCard[];
  /** 명수에서 나오는 힘의 차이. 공격에는 곱하고 수비에는 나눈다. */
  edgePm: number;
  /** 양수면 일기토에서 공격 장수가 낫다. 일기토가 없는 싸움이면 null */
  duel: number | null;
  /** 공격이 운제를 갖추지 못해 화공이 충차와 투석기를 노리는 공성 */
  fireFree: boolean;
}
/** base는 따르는 기본 전법의 차례, foePm은 상대의 병종까지 헤아린 적 손실 배율 */
export type SignatureCard = { base: number; effect: SignatureEffect; foePm: number } | null;
/** 국면마다 바뀌는 값. 병력은 시작할 때의 만분율이다. */
export interface ClashGauge {
  /** 이미 편 국면의 수, 0~6 */
  done: number;
  attackBp: number;
  defendBp: number;
  attackMorale: number;
  defendMorale: number;
  frontBp: number;
  wallBp: number;
  /** 앞 국면에 쓴 전법의 차례, 없으면 -1 */
  attackLast: number;
  defendLast: number;
  /** 쓸 수 없는 고유 전법. 병종 전법은 1, 특기 전법은 2를 더한다. 없거나 갖추지 못했거나 이미 썼으면 쓸 수 없다. */
  attackSpent: number;
  defendSpent: number;
}

const BASIC = 5;
export const NO_SIGNATURES = 3;
/** 차례와 고르는 값을 서로 바꾼다. 0~4는 기본 전법, 5는 병종 전법, 6은 특기 전법이다. */
export const choiceAt = (mode: ClashMode, side: ClashSide, index: number): ClashChoice =>
  index < BASIC ? CLASH_MOVES[mode][side][index]! : SIGNATURE_SLOTS[index - BASIC]!;
export const isSlot = (choice: ClashChoice): choice is SignatureSlot => choice === 'corps' || choice === 'talent';
export const indexOf = (mode: ClashMode, side: ClashSide, choice: ClashChoice): number =>
  isSlot(choice)
    ? BASIC + SIGNATURE_SLOTS.indexOf(choice)
    : (CLASH_MOVES[mode][side] as readonly ClashMove[]).indexOf(choice);
/** 고유 전법이 따르는 기본 전법. 그런 전법이 없는 군대면 null */
export function baseMove(state: Pick<ClashView, 'mode' | 'attack' | 'defend'>, side: ClashSide, choice: ClashChoice) {
  if (!isSlot(choice)) return choice;
  const signature = signatureOf(state[side], choice);
  return signature && useOf(signature, state.mode, side).move;
}
/** 이 칸의 전법을 지금 낼 수 있는지. 공성은 따르는 기본 전법의 병기를 갖추어야 한다. */
export function signatureOpen(
  state: Pick<ClashView, 'mode' | 'attack' | 'defend'>,
  side: ClashSide,
  slot: SignatureSlot,
) {
  const move = baseMove(state, side, slot);
  if (!move || state[side].usedSignatures.includes(slot)) return false;
  return !MOVE_INFO[move].prepared || (state[side].preparations as ClashMove[]).includes(move);
}

/** 균형 잡힌 구성(3분의 1)이면 1000. 비율이 늘거나 줄면 600~1400 */
export function corpsPm(army: Pick<ClashArmy, 'corps'>, move: ClashMove): number {
  const use = MOVE_INFO[move].corps;
  if (!use) return 1_000;
  const { infantry, archers, cavalry, pikes, engines } = army.corps;
  const own = army.corps[use.kind] + (use.kind === 'infantry' ? pikes : 0);
  const all = infantry + archers + cavalry + pikes + engines;
  const full = clamp(600 + Math.round((1_200 * own) / all), 600, 1_400);
  return 1_000 + scale(full - 1_000, use.weightPm);
}
/** 능력 70이면 0, 100이면 100 */
export const statPm = (army: Pick<ClashArmy, 'commander'>, move: ClashMove): number =>
  Math.round(((army.commander[MOVE_INFO[move].stat] - 70) * 10) / 3);
/** 이 전법을 맡은, 다치지 않은 부장 */
export const aideOf = (army: Pick<ClashArmy, 'aides'>, move: ClashMove) =>
  army.aides.find((aide) => aide.move === move && !aide.wounded);
export function aidePm(aide: Omit<ClashAide, 'id' | 'name'>): number {
  const [leadership, strength, intel] = MOVE_INFO[aide.move].aide;
  const ability = aide.leadership * leadership + aide.strength * strength + aide.intel * intel;
  return Math.round((ability * CLASH_RULES.aidePm) / 10_000);
}
/** 장수의 능력에 특기와 부장의 덤을 더한다. 특기와 부장의 덤은 합쳐서 상한을 넘지 않는다. */
export function commanderPm(army: Pick<ClashArmy, 'commander' | 'aides'>, move: ClashMove): number {
  const talent = army.commander.talents.reduce((sum, t) => sum + (t.move === move ? t.bonusPm : 0), 0);
  const aide = aideOf(army, move);
  const bonus = Math.min(talent + (aide ? aidePm(aide) : 0), CLASH_RULES.bonusCapPm);
  return clamp(1_000 + statPm(army, move) + bonus, 500, 1_600);
}
function squareRoot(value: number): number {
  let root = Math.floor(Math.sqrt(value));
  while (root * root > value) root--;
  while ((root + 1) * (root + 1) <= value) root++;
  return root;
}

/** 운제가 없어 화공이 다른 병기를 노리는지 */
export const fireFree = (state: Pick<ClashView, 'mode' | 'attack'>): boolean =>
  state.mode === 'siege' && !state.attack.preparations.includes('ladder');

export function contextOf(state: ClashView): ClashContext {
  const { mode, ground, attack, defend } = state;
  const signatures = (side: ClashSide): SignatureCard[] => {
    const foe = state[side === 'attack' ? 'defend' : 'attack'];
    const regional = foe.crewTypeId !== null && REGIONAL_CREWS.has(foe.crewTypeId);
    return SIGNATURE_SLOTS.map((slot) => {
      const signature = signatureOf(state[side], slot);
      if (!signature) return null;
      const { move, effect } = useOf(signature, mode, side);
      const foePm = (regional ? effect.regionalFoePm : undefined) ?? effect.foeLossPm ?? 1_000;
      return { base: indexOf(mode, side, move), effect, foePm };
    });
  };
  const cards = { attack: signatures('attack'), defend: signatures('defend') };
  const fixed = (side: ClashSide) => {
    const power = (move: ClashMove, troopsPm: number) =>
      scale(scale(GROUND_PM[ground][side][move] ?? 1_000, commanderPm(state[side], move)), troopsPm);
    const moves: readonly ClashMove[] = CLASH_MOVES[mode][side];
    const troopsPm = (move: ClashMove) => (mode === 'field' ? corpsPm(state[side], move) : 1_000);
    return [
      ...moves.map((move) => power(move, troopsPm(move))),
      // 고유 전법은 그 부대가 직접 나서므로 병종 구성 때문에 약해지지 않는다.
      ...cards[side].map((card) => (card ? power(moves[card.base]!, Math.max(1_000, troopsPm(moves[card.base]!))) : 0)),
    ];
  };
  // 명수 비의 제곱근을 쓰면 땅과 전법이 같을 때 양쪽이 잃는 명수가 같아진다.
  const ratioPm = Math.round((attack.startTroops * 1_000_000) / defend.startTroops / CLASH_RULES.parRatioPm[mode]);
  const canDuel = Math.min(attack.commander.strength, defend.commander.strength) >= CLASH_RULES.duelStrength;
  return {
    mode,
    attackPm: fixed('attack'),
    defendPm: fixed('defend'),
    attackSignatures: cards.attack,
    defendSignatures: cards.defend,
    edgePm: clamp(squareRoot(ratioPm * 1_000), 400, 2_500),
    duel: canDuel ? attack.commander.strength - defend.commander.strength : null,
    fireFree: fireFree(state),
  };
}

const troopsBp = (army: ClashArmy) => Math.round((army.troops * 10_000) / army.startTroops);
export function gaugeOf(state: ClashView): ClashGauge {
  const last = (side: ClashSide) =>
    (CLASH_MOVES[state.mode][side] as readonly (ClashMove | null)[]).indexOf(state[side].lastMove);
  const spent = (side: ClashSide) =>
    SIGNATURE_SLOTS.reduce((sum, slot, i) => sum + (signatureOpen(state, side, slot) ? 0 : 1 << i), 0);
  return {
    done: state.history.length,
    attackBp: troopsBp(state.attack),
    defendBp: troopsBp(state.defend),
    attackMorale: state.attack.morale,
    defendMorale: state.defend.morale,
    frontBp: state.frontBp,
    wallBp: state.wallBp,
    attackLast: last('attack'),
    defendLast: last('defend'),
    attackSpent: spent('attack'),
    defendSpent: spent('defend'),
  };
}

/** 야전에서 그때의 형편이 정하는 세기 */
export function situationPm(g: ClashGauge, side: ClashSide, index: number): number {
  const attacking = side === 'attack';
  const own = attacking ? g.attackMorale : g.defendMorale;
  const foe = attacking ? g.defendMorale : g.attackMorale;
  const pushedBp = attacking ? 10_000 - g.frontBp : g.frontBp;
  switch (CLASH_MOVES.field[side][index]) {
    case 'charge':
      return 500 + Math.round((own * 1_000) / 160) + (foe < 60 ? 300 : 0);
    case 'volley':
      return 1_350 - 140 * g.done;
    case 'phalanx':
      return 600 + Math.round((800 * pushedBp) / 10_000);
    case 'feint':
      return 200 + foe * 10;
    default:
      return 400 + Math.round((1_200 * pushedBp) / 10_000);
  }
}
const cardOf = (c: ClashContext, side: ClashSide, index: number): SignatureCard =>
  index < BASIC ? null : (side === 'attack' ? c.attackSignatures : c.defendSignatures)[index - BASIC]!;
/** 고유 전법이면 따르는 기본 전법의 차례로 바꾼다. */
export const baseIndex = (c: ClashContext, side: ClashSide, index: number): number =>
  cardOf(c, side, index)?.base ?? index;
/** 이 국면을 이긴 쪽. 비기는 싸움을 이기는 고유 전법까지 헤아린다. 두 쪽이 모두 그러면 비긴다. */
export function winnerOf(c: ClashContext, attack: number, defend: number): ClashSide | null {
  const { winner } = cellOf(c.mode, baseIndex(c, 'attack', attack), baseIndex(c, 'defend', defend));
  if (winner !== null) return winner;
  const breaks = (side: ClashSide, index: number) => cardOf(c, side, index)?.effect.tieWins === true;
  const [a, d] = [breaks('attack', attack), breaks('defend', defend)];
  return a === d ? null : a ? 'attack' : 'defend';
}
/** 전법의 세기. 병력과 사기처럼 모든 전법에 똑같이 걸리는 값은 넣지 않는다. */
export function movePowerPm(c: ClashContext, g: ClashGauge, side: ClashSide, index: number): number {
  const fixed = (side === 'attack' ? c.attackPm : c.defendPm)[index]!;
  const base = baseIndex(c, side, index);
  if (c.mode === 'siege') return fixed;
  const tired = (side === 'attack' ? g.attackLast : g.defendLast) === index;
  return scale(scale(situationPm(g, side, base), fixed), tired ? CLASH_RULES.tiredPm : 1_000);
}

const cells = (mode: ClashMode) =>
  CLASH_MOVES[mode].attack.map((a: ClashMove) =>
    CLASH_MOVES[mode].defend.map((d: ClashMove): { winner: ClashSide | null; cell: ClashCell } => {
      if (mode === 'siege') return { winner: siegeWinner(a, d), cell: SIEGE_TABLE[a]![d]! };
      const won = FIELD_WINS[a]?.[d];
      const lost = FIELD_WINS[d]?.[a];
      if (won) return { winner: 'attack', cell: won };
      if (lost) return { winner: 'defend', cell: lost };
      return { winner: null, cell: [FIELD_EVEN[a]!, FIELD_EVEN[a]!, FIELD_EVEN_PUSH, 0, 0] };
    }),
  );
/** 맞수를 만나면 막힌다. 출격한 기병은 성 아래의 충차, 정란, 땅굴과 비기고, 성벽 위가 비므로 운제에는 진다. */
function siegeWinner(attack: ClashMove, defend: ClashMove): ClashSide | null {
  if (siegeCounter(attack) === defend) return 'defend';
  return defend === 'sortie' && attack !== 'ladder' ? null : 'attack';
}
/** 공성에서 공격의 전법을 막는 맞수 */
export function siegeCounter(move: ClashMove): ClashMove {
  return CLASH_MOVES.siege.defend[(CLASH_MOVES.siege.attack as readonly ClashMove[]).indexOf(move)]!;
}
const FIRE = CLASH_MOVES.siege.defend.indexOf('fireArrows');
const FREE_FIRE = CLASH_MOVES.siege.attack.map((move) => FIRE_WITHOUT_LADDER[move]);
const CELLS = { field: cells('field'), siege: cells('siege') };
export const cellOf = (mode: ClashMode, attack: number, defend: number) => CELLS[mode][attack]![defend]!;

/** 일기토가 끼는 국면이면 이긴 쪽. 운이 낮을수록 공격 장수에게 좋다. */
export function duelWinner(c: ClashContext, attack: number, defend: number, luckPm: number): ClashSide | null {
  if (c.duel === null) return null;
  const a = CLASH_MOVES[c.mode].attack[baseIndex(c, 'attack', attack)];
  const d = CLASH_MOVES[c.mode].defend[baseIndex(c, 'defend', defend)];
  if (!(a === 'charge' && d === 'charge') && !(a === 'ladder' && d === 'sortie')) return null;
  return c.duel * 10 + 1_000 - luckPm >= 0 ? 'attack' : 'defend';
}

interface Effects {
  ownPm: number;
  foePm: number;
  pushPm: number;
  ownMorale: number;
  foeMorale: number;
  healBp: number;
}
const NO_EFFECT: Effects = { ownPm: 1_000, foePm: 1_000, pushPm: 1_000, ownMorale: 0, foeMorale: 0, healBp: 0 };
/** 이번 국면에 고유 전법의 효과가 실제로 하는 일. foe는 상대가 쓴 기본 전법의 차례다. */
function effectOn(c: ClashContext, side: ClashSide, index: number, foe: number, winner: ClashSide | null): Effects {
  const card = cardOf(c, side, index);
  if (!card) return NO_EFFECT;
  const { effect, foePm } = card;
  const other = side === 'attack' ? 'defend' : 'attack';
  if (effect.except && CLASH_MOVES[c.mode][other][foe] === effect.except) return NO_EFFECT;
  const always = effect.ownLossPm ?? 1_000;
  const healBp = effect.healBp ?? 0;
  const { pushPm = 1_000, ownMorale = 0, foeMorale = 0 } = effect;
  if (winner === other) {
    const { lostOwnPm = 1_000, lostFoePm = 1_000 } = effect;
    const lost = { ...NO_EFFECT, ownPm: scale(always, lostOwnPm), foePm: lostFoePm, healBp };
    if (c.mode === 'field' || side === 'attack') return lost;
    // 수비는 성벽 위에서 싸우므로 막지 못해도 효과의 절반이 듣는다.
    const half = (pm: number) => Math.round((1_000 + pm) / 2);
    return {
      ...lost,
      foePm: scale(half(foePm), lostFoePm),
      pushPm: half(pushPm),
      ownMorale: Math.trunc(ownMorale / 2),
      foeMorale: Math.trunc(foeMorale / 2),
    };
  }
  return { ownPm: always, foePm, pushPm, ownMorale, foeMorale, healBp };
}

/** 두 전법과 운으로 다음 값을 셈한다. 운은 700~1300의 천분율이다. */
export function settle(c: ClashContext, g: ClashGauge, attack: number, defend: number, luckPm: number): ClashGauge {
  const attackBase = baseIndex(c, 'attack', attack);
  const defendBase = baseIndex(c, 'defend', defend);
  const { winner: usualWinner, cell: usual } = cellOf(c.mode, attackBase, defendBase);
  const winner = winnerOf(c, attack, defend);
  const cell = (c.fireFree && defendBase === FIRE ? FREE_FIRE[attackBase] : undefined) ?? usual;
  const ours = effectOn(c, 'attack', attack, defendBase, winner);
  const theirs = effectOn(c, 'defend', defend, attackBase, winner);
  const moralePm = clamp(Math.round(((50 + g.attackMorale) * 1_000) / (50 + g.defendMorale)), 600, 1_500);
  const edgePm = scale(moralePm, c.edgePm);
  // 병력이 줄면 주는 피해도 준다.
  const attackMove = movePowerPm(c, g, 'attack', attack);
  const defendMove = movePowerPm(c, g, 'defend', defend);
  const attackPower = scale(scale(attackMove, 550 + scale(450, g.attackBp / 10)), edgePm);
  const defendPower = Math.round((scale(defendMove, 550 + scale(450, g.defendBp / 10)) * 1_000) / edgePm);
  const toAttack = scale(defendPower, luckPm);
  const toDefend = scale(attackPower, 2_000 - luckPm);
  // 야전의 표는 이긴 쪽부터, 공성의 표는 공격부터 적었다.
  const flipped = c.mode === 'field' && usualWinner === 'defend';
  const [first, second, push, firstMorale, secondMorale] = cell;
  // 비기는 싸움을 이기는 고유 전법은 표의 비긴 값에 덤을 얹는다.
  const turned = usualWinner === null && winner !== null ? CLASH_RULES.tieWon : null;
  const lossOf = (table: number, own: Effects, foe: Effects, won: boolean) =>
    table <= 0 ? table : (table * (turned ? (won ? turned.ownPm : turned.foePm) : 1_000) * own.ownPm * foe.foePm) / 1e9;
  const attackLoss = lossOf(flipped ? second : first, ours, theirs, winner === 'attack');
  const defendLoss = lossOf(flipped ? first : second, theirs, ours, winner === 'defend');
  let attackMorale = (flipped ? secondMorale : firstMorale) + ours.ownMorale + theirs.foeMorale;
  let defendMorale = (flipped ? firstMorale : secondMorale) + theirs.ownMorale + ours.foeMorale;
  if (turned) {
    attackMorale += winner === 'attack' ? turned.win : turned.lose;
    defendMorale += winner === 'defend' ? turned.win : turned.lose;
  }
  const duel = duelWinner(c, attack, defend, luckPm);
  if (duel) {
    const { win, lose } = CLASH_RULES.duelMorale;
    attackMorale += duel === 'attack' ? win : lose;
    defendMorale += duel === 'defend' ? win : lose;
  }
  let { frontBp, wallBp } = g;
  if (c.mode === 'siege') {
    // 성벽은 사람보다 병기가 허문다. 전법의 세기는 두 쪽 모두 절반만 듣는다.
    // 정비하는 동안 쏘는 투석기는 사기나 운과 상관없이 표의 값만큼만 허문다.
    const breach =
      CLASH_MOVES.siege.attack[attackBase] === 'rest'
        ? 1_000
        : Math.round((toDefend * (1_000 + 1_000_000 / attackMove)) / (1_000 + defendMove));
    wallBp -= Math.round((scale(push * 100, breach) * ours.pushPm) / theirs.pushPm);
  } else if (winner === null) frontBp += scale(push * 100, attackPower - defendPower);
  else if (winner === 'attack') frontBp += scale(scale(push * 100, attackPower), ours.pushPm);
  else frontBp -= scale(scale(push * 100, defendPower), theirs.pushPm);
  return {
    done: g.done + 1,
    // 정비로 되찾는 병력은 적의 세기와 상관이 없다.
    attackBp: clamp(g.attackBp + ours.healBp - scale(attackLoss * 100, attackLoss > 0 ? toAttack : 1_000), 0, 10_000),
    defendBp: clamp(g.defendBp + theirs.healBp - scale(defendLoss * 100, toDefend), 0, 10_000),
    attackMorale: clamp(g.attackMorale + attackMorale, 0, 100),
    defendMorale: clamp(g.defendMorale + defendMorale, 0, 100),
    frontBp: clamp(frontBp, 0, 10_000),
    wallBp: clamp(wallBp, 0, 10_000),
    attackLast: attackBase,
    defendLast: defendBase,
    attackSpent: attack < BASIC ? g.attackSpent : g.attackSpent | (1 << (attack - BASIC)),
    defendSpent: defend < BASIC ? g.defendSpent : g.defendSpent | (1 << (defend - BASIC)),
  };
}

const wonBy = (winner: ClashSide, reason: ClashEndReason): ClashResult => ({ winner, reason });
/** 끝났으면 이긴 쪽과 까닭. 한 국면에 둘 다 무너지면 공격이 진다. */
export function outcome(mode: ClashMode, g: ClashGauge): ClashResult | null {
  const limit = CLASH_RULES.breakBp[mode];
  if (g.attackBp <= limit.attack) return wonBy('defend', 'troops');
  if (g.attackMorale <= 0) return wonBy('defend', 'morale');
  if (mode === 'field' && g.frontBp <= 0) return wonBy('defend', 'front');
  if (mode === 'siege' && g.wallBp <= 0) return wonBy('attack', 'wall');
  if (g.defendBp <= limit.defend) return wonBy('attack', 'troops');
  if (g.defendMorale <= 0) return wonBy('attack', 'morale');
  if (mode === 'field' && g.frontBp >= 10_000) return wonBy('attack', 'front');
  if (g.done < CLASH_ROUNDS) return null;
  if (mode === 'siege') return wonBy('defend', 'time');
  return wonBy(g.frontBp * 2 + g.attackBp - g.defendBp > 10_000 ? 'attack' : 'defend', 'time');
}

/** side가 낸 고유 전법이 앞장선 적 부장을 다치게 할 확률(백분율). 지면 0 */
export const woundPercentOf = (c: ClashContext, side: ClashSide, index: number, winner: ClashSide | null): number =>
  winner !== null && winner !== side ? 0 : (cardOf(c, side, index)?.effect.woundPercent ?? 0);

/** 앞장선 부장이 다칠 만큼 크게 졌는지 */
export function badlyLost(winner: ClashSide | null, before: ClashGauge, after: ClashGauge, side: ClashSide): boolean {
  const lossBp = side === 'attack' ? before.attackBp - after.attackBp : before.defendBp - after.defendBp;
  return winner !== null && winner !== side && lossBp >= CLASH_RULES.wound.lossBp;
}
