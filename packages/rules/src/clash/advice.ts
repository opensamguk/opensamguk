// NPC 부장의 진언. 지금 상태만 보고 권하며 상대가 이번 국면에 고른 전법을 인자로 받지 않는다.
// 여기서는 어떤 상황인지만 가리고 말은 speech.ts에서 고른다. 말을 고르는 난수는 전법을 고르는 난수와 따로 쓴다.
import { rngFor } from '@opensamguk/shared';
import { computerPlan } from './computer';
import { aideOf, baseMove, choiceAt, isSlot } from './core';
import { choiceName, circumstances, legalMoves, moveHints } from './hints';
import { MOVE_INFO } from './tables';
import { fillSpeech, speechFor, type SpeechKey, type SpeechWords } from './speech';
import type { AdviseMoves, ClashChoice, ClashMove, ClashSide, ClashState } from './types';

/** 형편을 읽은 부장이 드는 까닭 */
function readReason(state: ClashState, side: ClashSide, move: ClashMove): { key: SpeechKey; words: SpeechWords } {
  const { losesTo } = moveHints(state, side).find((row) => row.move === move)!;
  const other = side === 'attack' ? 'defend' : 'attack';
  const foe = state[other].lastMove;
  // 공성에서 쓸 전법이 그것 하나뿐인 적은 방금 쓴 전법을 또 쓴다.
  const spent = state.mode === 'field' || !legalMoves(state, other).includes(foe!);
  if (foe && spent && losesTo.includes(foe))
    return foe === 'rest'
      ? { key: 'other.foeRested', words: {} }
      : { key: 'other.foeSpent', words: { 적전법: MOVE_INFO[foe].name } };
  const row = circumstances(state, side, move).find((one) => one.good && one.speech);
  if (!row?.speech) return { key: 'other.plain', words: {} };
  return { key: row.speech, words: row.engine === undefined ? {} : { 병기: row.engine } };
}

/** 지력의 절반이 형편을 바르게 읽을 확률(백분율)이다. 읽지 못하면 자기가 맡은 전법을 우긴다. */
export const adviseMoves: AdviseMoves = (state, side) => {
  const legal = legalMoves(state, side);
  const ready = state[side].aides.filter((aide) => !aide.wounded);
  if (legal.length === 0 || ready.length === 0) return [];
  // 부장은 한 국면 앞만 본다. 두 국면 앞을 보는 것은 대장의 몫이다.
  const plan = computerPlan(state, side, 1);
  const total = plan.reduce((sum, n) => sum + n, 0);
  const said = new Map<ClashChoice, number>();
  return ready.map((aide) => {
    const rng = rngFor(state.seed, 'clash-advice', side, state.round, aide.id);
    const reads = rng.int(1, 200) <= aide.intel;
    let choice: ClashChoice = aide.move;
    if (reads) {
      let left = rng.int(1, total);
      const index = plan.findIndex((n) => (left -= n) <= 0);
      choice = choiceAt(state.mode, side, index);
    }
    // 공성에서 맡은 전법을 앞 국면에 썼으면 이번에는 쉬고 다른 전법을 권한다.
    const waits = !reads && !legal.includes(choice);
    if (waits) choice = rng.pick(legal.filter((one) => !isSlot(one)));
    const before = said.get(choice) ?? 0;
    said.set(choice, before + 1);
    const move = isSlot(choice) ? null : choice;
    const leader = move && aideOf(state[side], move);
    let key: SpeechKey;
    let words: SpeechWords = {};
    if (waits) key = aide.move === 'rest' ? 'other.waitAfterRest' : 'other.wait';
    // 자기가 맡은 전법이면 형편을 읽었더라도 앞사람이 이미 권했을 때는 나서겠다고 말한다.
    else if (!reads || (before > 0 && leader?.id === aide.id)) key = `insist.${aide.move}`;
    else if (before > 0) key = 'other.agree';
    else if (move === null) key = choice === 'corps' ? 'signature.corps' : 'signature.talent';
    else if (leader && leader.id !== aide.id) {
      key = 'other.recommend';
      words = { 부장: leader.name };
    } else ({ key, words } = readReason(state, side, move));
    const line = speechFor(state, side, state[side].aides.indexOf(aide), aide, key);
    const reason = fillSpeech(line, {
      ...words,
      전법: choiceName(state, side, choice),
      맡은전법: MOVE_INFO[aide.move].name,
    });
    return { aideId: aide.id, choice, move: baseMove(state, side, choice)!, reason };
  });
};
