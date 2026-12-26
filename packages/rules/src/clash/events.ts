import { fireFree } from './core';
import { CLASH_SCENE_MS, MOVE_INFO, ROUND_TEXT } from './tables';
import { signatureOf } from './signature';
import { objectMark, subjectMark } from './words';
import type { ClashEvent, ClashEventKind, ClashPlace, ClashRound, ClashSide, ClashState } from './types';

const comma = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const other = (side: ClashSide): ClashSide => (side === 'attack' ? 'defend' : 'attack');

/** 끝난 국면을 화면이 그릴 사건으로 풀어 쓴다. 결과를 셈하지 않는다. */
export function sceneEvents(
  next: ClashState,
  record: Omit<ClashRound, 'text'>,
  duel: ClashSide | null,
  led: Record<ClashSide, { id: number; name: string } | undefined>,
  hurt: Record<ClashSide, number | null>,
): { text: string; events: ClashEvent[] } {
  const { attackMove, defendMove, winner } = record;
  const siege = next.mode === 'siege';
  const army = (side: ClashSide) => `${next[side].commander.name} 군`;
  const moves = { attack: attackMove, defend: defendMove };
  const met = siege || winner === 'attack' ? `${attackMove}>${defendMove}` : `${defendMove}>${attackMove}`;
  const same = !siege && attackMove === defendMove;
  const fought = !same
    ? ((fireFree(next) ? ROUND_TEXT[`${met}:noLadder`] : undefined) ?? ROUND_TEXT[met]!)
    : winner === null
      ? `${MOVE_INFO[attackMove].name}끼리 맞붙어 서로 물러서지 않았다`
      : `${MOVE_INFO[attackMove].name}끼리 맞붙었는데 ${army(winner)}이 허를 찔렀다`;
  const slots = { attack: record.attackSignature, defend: record.defendSignature };
  const signs = { attack: signText('attack'), defend: signText('defend') };
  function signText(side: ClashSide): string | null {
    const slot = slots[side];
    const name = slot && signatureOf(next[side], slot)?.name;
    return name ? `${army(side)}이 ${name}${objectMark(name)} 펼쳤다.` : null;
  }
  const text = [
    signs.attack,
    signs.defend,
    `${fought}.`,
    `이번 국면은 ${winner === null ? '비겼다' : `${army(winner)}이 이겼다`}.`,
  ]
    .filter((row) => row !== null)
    .join(' ');

  const events: ClashEvent[] = [];
  const add = (
    at: number,
    kind: ClashEventKind,
    side: ClashSide | null,
    place: ClashPlace,
    amount: number,
    say: string,
  ) => events.push({ at, kind, place, side, move: side && moves[side], amount, text: say });
  const home = (side: ClashSide): ClashPlace =>
    side === 'attack' ? (siege ? 'attackCamp' : 'attackLine') : siege ? 'wallTop' : 'defendLine';

  for (const side of ['attack', 'defend'] as const) {
    const info = MOVE_INFO[moves[side]];
    const say = signs[side] ?? `${army(side)}${info.deploy}.`;
    add(side === 'attack' ? 0 : 600, 'deploy', side, info.from[side], 0, say);
    if (slots[side]) events.at(-1)!.signature = slots[side];
  }
  for (const side of ['attack', 'defend'] as const) {
    const aide = led[side];
    const from = MOVE_INFO[moves[side]].from[side];
    if (aide)
      add(
        side === 'attack' ? 900 : 1_400,
        'aide',
        side,
        from,
        aide.id,
        `부장 ${aide.name}${subjectMark(aide.name)} 앞장선다.`,
      );
  }
  // 이긴 전법이 부딪치는 때에 맞춘다. 공성은 언제나 공격이 다가가 부딪친다.
  const lead = MOVE_INFO[siege || winner !== 'defend' ? attackMove : defendMove];
  const hit = lead.hitMs;
  if (winner === null) add(hit, 'even', null, lead.hit, 0, `${fought}.`);
  else if (siege && winner === 'defend') add(hit, 'blocked', 'attack', lead.hit, 0, `${fought}.`);
  else add(hit, 'strike', winner, lead.hit, 0, `${fought}.`);
  if (duel) {
    const loser = other(duel);
    const lost = -(loser === 'attack' ? record.attackMorale : record.defendMorale);
    const names = { won: next[duel].commander.name, lost: next[loser].commander.name };
    add(
      hit + 800,
      'duel',
      duel,
      siege ? 'wallTop' : 'center',
      lost,
      `${names.won}${subjectMark(names.won)} 일기토에서 ${names.lost}${objectMark(names.lost)} 꺾었다.`,
    );
  }
  for (const side of ['attack', 'defend'] as const) {
    const loss = side === 'attack' ? record.attackLoss : record.defendLoss;
    if (loss > 0) add(hit + 1_800, 'losses', side, home(side), loss, `${army(side)}이 ${comma(loss)}명을 잃었다.`);
    if (loss < 0) add(hit + 1_800, 'recover', side, home(side), -loss, `${army(side)}에 ${comma(-loss)}명이 돌아왔다.`);
  }
  for (const side of ['attack', 'defend'] as const) {
    const aide = led[side];
    if (aide && hurt[side] === aide.id)
      add(
        hit + 2_200,
        'wounded',
        side,
        home(side),
        aide.id,
        `부장 ${aide.name}${subjectMark(aide.name)} 다쳐 물러났다.`,
      );
  }
  if (record.frontBp !== 0)
    add(
      hit + 2_800,
      'front',
      record.frontBp > 0 ? 'attack' : 'defend',
      'center',
      record.frontBp,
      `${army(record.frontBp > 0 ? 'attack' : 'defend')}이 전선을 밀었다.`,
    );
  if (record.wallBp !== 0)
    add(
      hit + 2_800,
      'wall',
      'attack',
      attackMove === 'ram' ? 'gate' : 'wallFoot',
      record.wallBp,
      next.wallBp === 0 ? '성벽이 무너졌다.' : `성벽이 ${Math.ceil(next.wallBp / 100)}% 남았다.`,
    );
  for (const side of ['attack', 'defend'] as const) {
    const morale = side === 'attack' ? record.attackMorale : record.defendMorale;
    if (morale !== 0)
      add(
        hit + 3_600,
        'morale',
        side,
        home(side),
        morale,
        `${army(side)}의 사기가 ${Math.abs(morale)} ${morale > 0 ? '올랐다' : '떨어졌다'}.`,
      );
  }
  if (next.result) {
    const { winner: victor, reason } = next.result;
    const loser = other(victor);
    if (reason !== 'time') add(CLASH_SCENE_MS - 2_400, 'rout', loser, home(loser), 0, `${army(loser)}이 무너졌다.`);
    add(CLASH_SCENE_MS - 600, 'end', victor, 'center', 0, `${army(victor)}이 이겼다.`);
  }
  return { text, events };
}
