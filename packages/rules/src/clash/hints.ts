import {
  aideOf,
  baseMove,
  cellOf,
  contextOf,
  corpsPm,
  fireFree,
  gaugeOf,
  indexOf,
  isSlot,
  movePowerPm,
  signatureOpen,
  statPm,
} from './core';
import { effectText, SIGNATURE_SLOTS, signatureOf, useOf } from './signature';
import { CLASH_MOVES, GROUND_NAME, GROUND_PM, MOVE_INFO } from './tables';
import type { SpeechKey } from './speech';
import { objectMark, subjectMark } from './words';
import type {
  ClashChoice,
  ClashMove,
  ClashMoveHint,
  ClashSide,
  ClashView,
  LegalMoves,
  MoveHints,
  SiegePreparation,
} from './types';

const other = (side: ClashSide): ClashSide => (side === 'attack' ? 'defend' : 'attack');
export const movesOf = (state: Pick<ClashView, 'mode'>, side: ClashSide): readonly ClashMove[] =>
  CLASH_MOVES[state.mode][side];

/** 갖추지 못해 쓸 수 없으면 그 까닭, 쓸 수 있으면 null */
function closedReason(state: ClashView, side: ClashSide, move: ClashMove, needsCorps = true): string | null {
  const { name, corps, prepared } = MOVE_INFO[move];
  const army = state[side];
  if (prepared && !army.preparations.includes(move as SiegePreparation))
    return `${name}${objectMark(name)} 갖추지 못했다`;
  if (needsCorps && corps?.required && army.corps[corps.kind] === 0)
    return `${CORPS_NAME[corps.kind]}이 없어 쓸 수 없다`;
  return null;
}
const CORPS_NAME = { infantry: '보병', archers: '궁병', cavalry: '기병' } as const;
const STAT_NAME = { leadership: '통솔', strength: '무력', intel: '지력' } as const;

/** 갖춘 전법 가운데 공성에서 앞 국면에 쓴 것을 뺀다. 그것 말고 쓸 전법이 없으면 그대로 쓴다. */
export function openMoves(state: ClashView, side: ClashSide, last: ClashMove | null): ClashMove[] {
  const ready = movesOf(state, side).filter((move) => closedReason(state, side, move) === null);
  const rested = state.mode === 'siege' ? ready.filter((move) => move !== last) : ready;
  return rested.length > 0 ? rested : ready;
}
export const legalMoves: LegalMoves = (state, side) =>
  state.result
    ? []
    : [
        ...openMoves(state, side, state[side].lastMove),
        ...SIGNATURE_SLOTS.filter((slot) => signatureOpen(state, side, slot)),
      ];
/** 화면과 기록에 쓰는 이름. 없는 전법이면 받은 값을 그대로 돌려준다. */
export function choiceName(state: ClashView, side: ClashSide, choice: ClashChoice): string {
  if (isSlot(choice)) return signatureOf(state[side], choice)?.name ?? choice;
  return MOVE_INFO[choice]?.name ?? choice;
}

/** 이 전법과 만났을 때 winner가 이기는 상대의 전법 */
function meets(state: Pick<ClashView, 'mode'>, side: ClashSide, index: number, winner: ClashSide | null): ClashMove[] {
  return movesOf(state, other(side)).filter((_, foe) => {
    const [a, d] = side === 'attack' ? [index, foe] : [foe, index];
    return cellOf(state.mode, a, d).winner === winner;
  });
}

/** 전법에 좋거나 나쁜 형편. good이면 이 전법을 쓸 까닭이 된다. */
export interface Circumstance {
  text: string;
  good: boolean;
  /** 부장이 이 형편을 들어 권할 때 하는 말의 묶음(speech.ts). 좋은 형편에만 있다. */
  speech?: SpeechKey;
  /** 말에 넣을 병기 이름 */
  engine?: string;
}
const good = (text: string, speech: SpeechKey, engine?: string): Circumstance => ({
  text,
  good: true,
  speech,
  ...(engine === undefined ? {} : { engine }),
});
const bad = (text: string): Circumstance => ({ text, good: false });

function situation(state: ClashView, side: ClashSide, move: ClashMove): Circumstance | null {
  const own = state[side].morale;
  const foe = state[other(side)];
  const pushedBp = side === 'attack' ? 10_000 - state.frontBp : state.frontBp;
  const done = state.history.length;
  /** 운제가 없어 상대의 화공이 이 전법을 노린다. */
  const burning =
    side === 'attack' && fireFree(state) && openMoves(state, 'defend', foe.lastMove).includes('fireArrows');
  switch (move) {
    case 'charge':
      if (foe.morale < 60) return good('적의 사기가 떨어져 흔들린다', 'charge.shaken');
      return own >= 80 ? good('우리 사기가 높다', 'charge.spirited') : own < 55 ? bad('우리 사기가 낮다') : null;
    case 'volley':
      return done < 2 ? good('화살이 넉넉하다', 'volley.early') : done > 3 ? bad('화살이 줄었다') : null;
    case 'phalanx':
      if (pushedBp > 6_000) return good('우리 진영이 가까워 버티기 좋다', 'phalanx.near');
      return pushedBp < 4_000 ? bad('우리 진영에서 멀어 버텨도 얻을 것이 적다') : null;
    case 'feint':
      if (foe.morale >= 80) return good('적의 사기가 높아 잘 쫓아온다', 'feint.eager');
      return foe.morale < 60 ? bad('적의 사기가 낮아 쫓지 않는다') : null;
    case 'detour':
      if (pushedBp > 6_000) return good('적이 깊이 들어와 뒤가 비었다', 'detour.deep');
      return pushedBp < 4_000 ? bad('적의 뒤로 돌아갈 틈이 없다') : null;
    case 'ladder':
    case 'ram':
    case 'tunnel':
      if (state.wallBp < 3_500) return good('성벽이 얼마 남지 않았다', `${move}.wall`);
      return burning && move === 'ram' ? bad('우리에게 운제가 없어 적의 화공이 충차를 노린다') : null;
    case 'tower':
      return foe.troops * 2 < foe.startTroops ? good('성을 지키는 군사가 절반도 남지 않았다', 'tower.thin') : null;
    case 'rest':
      if (own < 55) return good('우리 사기가 낮아 정비해야 한다', 'rest.weary');
      if (own >= 90) return bad('우리 사기가 높아 쉴 필요가 적다');
      return burning ? bad('우리에게 운제가 없어 적의 화공이 투석기를 노린다') : null;
    case 'innerWall':
      return state.wallBp < 5_000 ? good('성벽이 절반도 남지 않았다', 'innerWall.wall') : null;
    case 'sortie':
      return foe.morale < 55 ? good('적의 사기가 낮아 곧 정비할 듯하다', 'sortie.weary') : null;
    default: {
      if (move === 'fireArrows' && fireFree(state)) {
        const prey = `${foe.preparations.includes('ram') ? '충차와 ' : ''}투석기`;
        return good(`적에게 운제가 없어 화공이 ${prey}를 태운다`, 'fireArrows.noLadder', prey);
      }
      // 맞수로 막는 전법. 막을 상대가 쉬면 헛수고다.
      const target = CLASH_MOVES.siege.attack[(CLASH_MOVES.siege.defend as readonly ClashMove[]).indexOf(move)]!;
      const { name } = MOVE_INFO[target];
      if (openMoves(state, other(side), foe.lastMove).includes(target))
        return foe.lastMove ? good(`적이 이번에 ${name}${objectMark(name)} 쓸 수 있다`, `${move}.guard`) : null;
      return bad(`적이 이번에는 ${name}${objectMark(name)} 쓸 수 없다`);
    }
  }
}
/** 형편, 땅, 병종에서 나온 까닭. 장수와 부장과 특기는 넣지 않는다. */
export function circumstances(state: ClashView, side: ClashSide, choice: ClashChoice): Circumstance[] {
  const move = baseMove(state, side, choice)!;
  const ground = GROUND_PM[state.ground][side][move] ?? 1_000;
  const { corps } = MOVE_INFO[move];
  const share = state.mode === 'field' ? corpsPm(state[side], move) : 1_000;
  const troopsPm = isSlot(choice) ? Math.max(1_000, share) : share;
  const now = situation(state, side, move);
  return [
    ...(now ? [now] : []),
    ...(ground === 1_000
      ? []
      : [
          {
            text: `${state.ground === 'rain' ? '비가 와서' : `${GROUND_NAME[state.ground]}에서는`} ${ground > 1_000 ? '강해진다' : '약해진다'}`,
            good: ground > 1_000,
            ...(state.ground === 'castle' ? {} : { speech: `ground.${state.ground}` as const }),
          },
        ]),
    ...(corps && Math.abs(troopsPm - 1_000) >= 50
      ? [
          {
            text: `${CORPS_NAME[corps.kind]}이 ${troopsPm > 1_000 ? '많다' : '적다'}`,
            good: troopsPm > 1_000,
            speech: `corps.${corps.kind}` as const,
          },
        ]
      : []),
  ];
}

const talentReason = (names: string, up: boolean) =>
  `특기 ${names}${subjectMark(names)} 있어 ${up ? '강해진다' : '약해진다'}`;

export const moveHints: MoveHints = (state, side) => {
  const context = contextOf(state);
  const gauge = gaugeOf(state);
  const army = state[side];
  const open = openMoves(state, side, army.lastMove);
  const slots = SIGNATURE_SLOTS.filter((slot) => signatureOf(army, slot));
  return [...movesOf(state, side), ...slots].map((choice): ClashMoveHint => {
    const slot = isSlot(choice) ? choice : null;
    const move = baseMove(state, side, choice)!;
    const base = movesOf(state, side).indexOf(move);
    const index = indexOf(state.mode, side, choice);
    const signature = slot && signatureOf(army, slot);
    const used = slot !== null && army.usedSignatures.includes(slot);
    const aide = aideOf(army, move);
    const { description, stat } = MOVE_INFO[move];
    const tired = !slot && army.lastMove === move && (state.mode === 'field' || !open.includes(move));
    const closed = used
      ? '이 싸움에서 이미 썼다'
      : (closedReason(state, side, move, !slot) ??
        (tired && state.mode === 'siege' ? '방금 써서 이번에는 쉰다' : null));
    const powerPm = closed ? 0 : movePowerPm(context, gauge, side, index);
    const reasons: (string | null)[] = closed ? [closed] : [];
    if (!closed) {
      const talents = army.commander.talents.filter((t) => t.move === move && t.bonusPm !== 0);
      const talentPm = talents.reduce((sum, t) => sum + t.bonusPm, 0);
      const ability = statPm(army, move);
      reasons.push(
        tired ? '방금 쓴 전법이라 크게 약해진다' : null,
        ...circumstances(state, side, choice).map((row) => row.text),
        talentPm === 0 ? null : talentReason(talents.map((t) => t.name).join(', '), talentPm > 0),
        aide ? `부장 ${aide.name}의 전법이라 강해진다` : null,
        Math.abs(ability) >= 50
          ? `${army.commander.name}의 ${STAT_NAME[stat]}이 ${ability > 0 ? '높다' : '낮다'}`
          : null,
      );
    }
    const even = meets(state, side, base, null);
    const effect = signature && useOf(signature, state.mode, side).effect;
    const breaksTies = effect?.tieWins === true;
    return {
      choice,
      move,
      name: choiceName(state, side, choice),
      description,
      available: closed === null && state.result === null,
      powerPm,
      grade: powerPm >= 1_120 ? 'strong' : powerPm <= 880 ? 'weak' : 'normal',
      tired,
      reasons: reasons.filter((reason) => reason !== null).slice(0, 4),
      beats: [...meets(state, side, base, side), ...(breaksTies ? even : [])],
      losesTo: meets(state, side, base, other(side)),
      ties: breaksTies ? [] : even,
      aideId: aide?.id ?? null,
      signature: slot && effect && { slot, effect: effectText(effect, state.mode, side), used },
    };
  });
};
