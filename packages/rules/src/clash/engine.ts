import { rngFor } from '@opensamguk/shared';
import {
  aideOf,
  badlyLost,
  baseMove,
  contextOf,
  duelWinner,
  gaugeOf,
  indexOf,
  isSlot,
  outcome,
  settle,
  winnerOf,
  woundPercentOf,
} from './core';
import { sceneEvents } from './events';
import { choiceName, legalMoves } from './hints';
import { CLASH_MOVES, CLASH_ROUNDS, CLASH_RULES, MOVE_INFO } from './tables';
import { objectMark } from './words';
import { clashSetupSchema } from './schema';
import type {
  ClashArmy,
  ClashArmySetup,
  ClashMode,
  ClashMove,
  ClashRound,
  ClashSide,
  ClashState,
  CreateClash,
  ResolveRound,
  SiegePreparation,
  ViewClash,
} from './types';

const SIDE_NAME = { attack: '공격', defend: '수비' } as const;

function createArmy(mode: ClashMode, side: ClashSide, setup: ClashArmySetup): ClashArmy {
  const { commander, corps } = setup;
  const all: readonly ClashMove[] = CLASH_MOVES.siege[side];
  const own = all.filter((move): move is SiegePreparation => move !== 'rest' && move !== 'sortie');
  const wrong = setup.preparations?.find((move) => !own.includes(move));
  if (mode === 'siege' && wrong) {
    const { name } = MOVE_INFO[wrong];
    throw new Error(`${SIDE_NAME[side]} 쪽은 ${name}${objectMark(name)} 준비할 수 없다.`);
  }
  return {
    commander: {
      name: commander.name,
      leadership: commander.leadership,
      strength: commander.strength,
      intel: commander.intel,
      talents: (commander.talents ?? []).map((talent) => ({ ...talent })),
    },
    troops: setup.troops,
    startTroops: setup.troops,
    morale: setup.morale ?? CLASH_RULES.startMorale,
    corps: { pikes: 0, engines: 0, ...(corps ?? { infantry: 1, archers: 1, cavalry: 1 }) },
    crewTypeId: setup.crewTypeId ?? null,
    specialty: setup.specialty ?? null,
    usedSignatures: [],
    preparations: mode === 'siege' ? own.filter((move) => setup.preparations?.includes(move) ?? true) : [],
    aides: (setup.aides ?? []).map((aide) => ({ ...aide, wounded: false })),
    lastMove: null,
  };
}

function checkAides(state: ClashState, side: ClashSide): void {
  const { aides } = state[side];
  if (new Set(aides.map((aide) => aide.id)).size < aides.length)
    throw new Error('부장의 번호가 겹친다. 부장마다 번호가 달라야 한다.');
  if (new Set(aides.map((aide) => aide.move)).size < aides.length)
    throw new Error('부장 둘이 같은 전법을 맡았다. 전법마다 한 명만 맡길 수 있다.');
  const wrong = aides.find((aide) => !legalMoves(state, side).includes(aide.move));
  if (wrong) {
    const { name } = MOVE_INFO[wrong.move];
    throw new Error(`${SIDE_NAME[side]} 쪽이 쓸 수 없는 ${name}${objectMark(name)} 부장 ${wrong.name}에게 맡겼다.`);
  }
}

export const createClash: CreateClash = (input) => {
  const setup = clashSetupSchema.parse(input);
  const siege = setup.mode === 'siege';
  const ground = setup.ground ?? (siege ? 'castle' : 'plain');
  if (siege !== (ground === 'castle')) throw new Error('싸움터가 맞지 않는다. 공성은 성에서, 야전은 성 밖에서 치른다.');
  const state: ClashState = {
    version: 1,
    seed: setup.seed,
    mode: setup.mode,
    ground,
    round: 1,
    attack: createArmy(setup.mode, 'attack', setup.attack as ClashArmySetup),
    defend: createArmy(setup.mode, 'defend', setup.defend as ClashArmySetup),
    frontBp: CLASH_RULES.startFrontBp,
    wallBp: siege ? (setup.wallBp ?? 10_000) : 0,
    history: [],
    result: null,
  };
  for (const side of ['attack', 'defend'] as const) checkAides(state, side);
  return state;
};

export const viewClash: ViewClash = (state) => {
  const view: ReturnType<ViewClash> & { seed?: string } = structuredClone(state);
  delete view.seed;
  return view;
};

export const resolveRound: ResolveRound = (state, attackChoice, defendChoice) => {
  if (state.result) throw new Error('이미 끝난 싸움이라 국면을 더 펼 수 없다.');
  const chosen = { attack: attackChoice, defend: defendChoice };
  for (const side of ['attack', 'defend'] as const)
    if (!legalMoves(state, side).includes(chosen[side])) {
      const name = choiceName(state, side, chosen[side]);
      throw new Error(`${SIDE_NAME[side]} 쪽은 지금 ${name}${objectMark(name)} 쓸 수 없다.`);
    }

  const context = contextOf(state);
  const before = gaugeOf(state);
  const attack = indexOf(state.mode, 'attack', attackChoice);
  const defend = indexOf(state.mode, 'defend', defendChoice);
  // 쓸 수 있는 전법인지는 위에서 보았으므로 따르는 기본 전법이 늘 있다.
  const attackMove = baseMove(state, 'attack', attackChoice)!;
  const defendMove = baseMove(state, 'defend', defendChoice)!;
  const moves = { attack: attackMove, defend: defendMove };
  const winner = winnerOf(context, attack, defend);
  const [low, high] = CLASH_RULES.luckPm;
  const luckPm = rngFor(state.seed, 'clash-luck', state.round).int(low, high);
  const after = settle(context, before, attack, defend, luckPm);

  /** 앞장섰다가 다친 부장의 번호 */
  const wounded = (side: ClashSide): number | null => {
    const aide = aideOf(state[side], moves[side]);
    if (!aide) return null;
    const aimed =
      side === 'attack'
        ? woundPercentOf(context, 'defend', defend, winner)
        : woundPercentOf(context, 'attack', attack, winner);
    const percent = Math.max(aimed, badlyLost(winner, before, after, side) ? CLASH_RULES.wound.percent : 0);
    if (percent === 0) return null;
    const roll = rngFor(state.seed, 'clash-wound', side, state.round).int(1, 100);
    return roll <= percent ? aide.id : null;
  };
  const hurt = { attack: wounded('attack'), defend: wounded('defend') };
  const army = (side: ClashSide): ClashArmy => {
    const old = state[side];
    const bp = side === 'attack' ? after.attackBp : after.defendBp;
    return {
      ...old,
      troops: Math.round((old.startTroops * bp) / 10_000),
      morale: side === 'attack' ? after.attackMorale : after.defendMorale,
      aides: old.aides.map((aide) => ({ ...aide, wounded: aide.wounded || aide.id === hurt[side] })),
      usedSignatures: isSlot(chosen[side]) ? [...old.usedSignatures, chosen[side]] : old.usedSignatures,
      lastMove: moves[side],
    };
  };
  const next: ClashState = {
    ...state,
    attack: army('attack'),
    defend: army('defend'),
    frontBp: after.frontBp,
    wallBp: after.wallBp,
    history: [...state.history],
    round: Math.min(state.round + 1, CLASH_ROUNDS),
    result: outcome(state.mode, after),
  };
  if (next.result) next.round = state.round;
  const record: Omit<ClashRound, 'text'> = {
    round: state.round,
    attackMove,
    defendMove,
    attackSignature: isSlot(attackChoice) ? attackChoice : null,
    defendSignature: isSlot(defendChoice) ? defendChoice : null,
    winner,
    attackLoss: state.attack.troops - next.attack.troops,
    defendLoss: state.defend.troops - next.defend.troops,
    attackMorale: next.attack.morale - state.attack.morale,
    defendMorale: next.defend.morale - state.defend.morale,
    frontBp: next.frontBp - state.frontBp,
    wallBp: next.wallBp - state.wallBp,
  };
  const led = { attack: aideOf(state.attack, attackMove), defend: aideOf(state.defend, defendMove) };
  const scene = sceneEvents(next, record, duelWinner(context, attack, defend, luckPm), led, hurt);
  next.history.push({ ...record, text: scene.text });
  return { state: next, events: scene.events };
};
