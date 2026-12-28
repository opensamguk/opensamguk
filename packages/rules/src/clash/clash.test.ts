import { describe, expect, it } from 'vitest';
import { rngFor } from '@opensamguk/shared';
import { mixMoves } from './computer';
import { cellOf, contextOf, gaugeOf, movePowerPm, settle, type ClashGauge } from './core';
import {
  CLASH_MOVES,
  CLASH_ROUNDS,
  CLASH_SCENE_MS,
  adviseMoves,
  chooseComputerMove,
  clashStateSchema,
  createClash,
  legalMoves,
  moveHints,
  resolveRound,
  viewClash,
  type ClashAide,
  type ClashArmySetup,
  type ClashGround,
  type ClashChoice,
  type ClashMove,
  type ClashSetup,
  type ClashSide,
  type ClashState,
} from './index';
import { CLASH_RULES, FIELD_WINS, FIRE_WITHOUT_LADDER, GROUND_PM, MOVE_INFO, ROUND_TEXT, SIEGE_TABLE } from './tables';
import { CORPS_SIGNATURES, TALENT_SIGNATURES, effectText, useOf } from './signature';
import { SPEECH, fillSpeech, speechFor, temperOf, type SpeechKey, type SpeechLines } from './speech';
import { directionMark, objectMark, subjectMark, topicMark } from './words';

const SIDES = ['attack', 'defend'] as const;
const GROUNDS = ['plain', 'mountain', 'ford', 'rain', 'castle'] as const;
const army = (troops: number, extra: Partial<ClashArmySetup> = {}): ClashArmySetup => ({
  commander: { name: '장수', leadership: 70, strength: 70, intel: 70 },
  troops,
  ...extra,
});
const setup = (ground: ClashGround, seed: string, extra: Partial<ClashSetup> = {}): ClashSetup => ({
  seed,
  mode: ground === 'castle' ? 'siege' : 'field',
  ground,
  attack: army(ground === 'castle' ? 15_000 : 10_000),
  defend: army(10_000),
  ...extra,
});
type Player = (state: ClashState, side: ClashSide) => ClashChoice;
function play(
  start: ClashState,
  attack: Player,
  defend: Player,
  seen?: (before: ClashState, after: ClashState) => void,
) {
  let state = start;
  for (let n = 0; !state.result; n++) {
    if (n >= CLASH_ROUNDS) throw new Error('여섯 국면이 지나도 끝나지 않았다.');
    const next = resolveRound(state, attack(state, 'attack'), defend(state, 'defend')).state;
    seen?.(state, next);
    state = next;
  }
  return state;
}
const randomPlayer: Player = (state, side) =>
  rngFor(state.seed, 'random', side, state.round).pick(legalMoves(state, side));
const computer =
  (level: 'easy' | 'normal'): Player =>
  (state, side) =>
    chooseComputerMove(state, side, level);
/** 같은 전법을 쓸 수 있으면 언제나 그 전법만 쓴다. */
const stubborn =
  (move: ClashMove): Player =>
  (state, side) =>
    legalMoves(state, side).includes(move) ? move : randomPlayer(state, side);

/** 병력, 사기, 능력, 병종, 준비가 제각각인 싸움 */
function strangeSetup(n: number): ClashSetup {
  const rng = rngFor('strange', n);
  const ground = GROUNDS[n % GROUNDS.length]!;
  const one = (side: ClashSide): ClashArmySetup => ({
    commander: {
      name: side === 'attack' ? '공격' : '수비',
      leadership: rng.int(0, 100),
      strength: rng.int(0, 100),
      intel: rng.int(0, 100),
      talents: [
        { name: '특기', move: rng.pick(CLASH_MOVES[ground === 'castle' ? 'siege' : 'field'][side]), bonusPm: 500 },
      ],
    },
    troops: rng.pick([1, 7, 300, 10_000, 900_000]),
    morale: rng.int(1, 100),
    corps: rng.pick([
      { infantry: 1, archers: 0, cavalry: 0 },
      { infantry: 0, archers: 0, cavalry: 500 },
      { infantry: 30, archers: 50, cavalry: 20 },
    ]),
    ...(ground === 'castle'
      ? {
          preparations: (side === 'attack'
            ? (['ladder', 'ram', 'tower', 'tunnel'] as const)
            : (['fireArrows', 'millstone', 'innerWall', 'counterTunnel'] as const)
          ).filter(() => rng.int(0, 1) === 1),
        }
      : {}),
    aides:
      ground === 'castle'
        ? [aide(1, side === 'attack' ? 'rest' : 'sortie')]
        : [aide(1, 'feint'), aide(2, 'phalanx', 30)],
  });
  return { ...setup(ground, `strange-${n}`), attack: one('attack'), defend: one('defend') };
}

describe('여섯 국면 전투의 성질 (AC-INT-31-5)', () => {
  it('같은 씨앗과 같은 전법은 같은 결과를 내고 받은 상태를 고치지 않는다', () => {
    for (const ground of GROUNDS) {
      let [a, b] = [createClash(setup(ground, 'same')), createClash(setup(ground, 'same'))];
      while (!a.result) {
        const before = JSON.stringify(a);
        const [i, j] = [randomPlayer(a, 'attack'), randomPlayer(a, 'defend')];
        const first = resolveRound(a, i, j);
        // 저장했다가 다시 읽은 상태로 이어도 같다.
        const second = resolveRound(JSON.parse(JSON.stringify(b)) as ClashState, i, j);
        expect(second).toEqual(first);
        expect(JSON.stringify(a)).toBe(before);
        [a, b] = [first.state, second.state];
      }
    }
  });

  it('어떤 군대끼리 싸워도 여섯 국면 안에 끝나고 모든 값이 범위 안의 정수다', () => {
    for (let n = 0; n < 500; n++) {
      const end = play(createClash(strangeSetup(n)), randomPlayer, randomPlayer, (before, after) => {
        for (const side of SIDES) {
          const { troops, startTroops, morale } = after[side];
          expect(Number.isInteger(troops) && troops >= 0 && troops <= startTroops).toBe(true);
          expect(Number.isInteger(morale) && morale >= 0 && morale <= 100).toBe(true);
          expect(before[side].troops - troops).toBe(after.history.at(-1)![`${side}Loss`]);
        }
        for (const bp of [after.frontBp, after.wallBp])
          expect(Number.isInteger(bp) && bp >= 0 && bp <= 10_000).toBe(true);
        expect(clashStateSchema.parse(JSON.parse(JSON.stringify(after)))).toEqual(after);
      });
      expect(end.history.length).toBeLessThanOrEqual(CLASH_ROUNDS);
      expect(end.round).toBe(end.history.length);
      expect(legalMoves(end, 'attack')).toEqual([]);
      expect(() => resolveRound(end, 'charge', 'charge')).toThrow('끝난 싸움');
    }
  });

  it('한 전법만 쓰는 전략은 보통 컴퓨터를 이기지 못한다', { timeout: 60_000 }, () => {
    for (const ground of ['plain', 'mountain', 'ford', 'rain', 'castle'] as const)
      for (const side of SIDES)
        for (const move of CLASH_MOVES[ground === 'castle' ? 'siege' : 'field'][side]) {
          // 공성은 출격 고집이 0.45 안팎까지 이겨 표본이 작으면 우연히 절반에 닿는다.
          const games = ground === 'castle' ? 300 : 40;
          let wins = 0;
          for (let n = 0; n < games; n++) {
            const start = createClash(setup(ground, `one-${n}`));
            const end =
              side === 'attack'
                ? play(start, stubborn(move), computer('normal'))
                : play(start, computer('normal'), stubborn(move));
            if (end.result!.winner === side) wins++;
          }
          expect(wins / games, `${ground} ${side} ${move}`).toBeLessThan(0.5);
        }
  });

  it('보통 컴퓨터는 아무 전법이나 쓰는 상대보다 자주 이긴다', { timeout: 60_000 }, () => {
    const games = 60;
    // 싸움터와 편마다 재면 운에 흔들리므로 모두 더해 견준다.
    const wins = (own: Player) => {
      let count = 0;
      for (const ground of GROUNDS)
        for (let n = 0; n < games; n++) {
          const start = createClash(setup(ground, `level-${n}`));
          if (play(start, own, computer('normal')).result!.winner === 'attack') count++;
          if (play(start, computer('normal'), own).result!.winner === 'defend') count++;
        }
      return count / (GROUNDS.length * 2 * games);
    };
    expect(wins(computer('normal')) - wins(randomPlayer)).toBeGreaterThan(0.08);
  });
});

describe('여섯 국면 전투의 규칙', () => {
  it('야전 상성은 전법마다 둘을 이기고 둘에게 지며 두 쪽을 바꾸면 결과도 뒤집힌다', () => {
    for (const [index, move] of CLASH_MOVES.field.attack.entries()) {
      expect(Object.keys(FIELD_WINS[move]!)).toHaveLength(2);
      for (let foe = 0; foe < 5; foe++) {
        const [one, two] = [cellOf('field', index, foe).winner, cellOf('field', foe, index).winner];
        expect(one).toBe(index === foe ? null : two === 'attack' ? 'defend' : 'attack');
      }
    }
    const start = createClash(setup('plain', 'mirror'));
    const [context, gauge] = [contextOf(start), gaugeOf(start)];
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 5; j++) {
        const [one, two] = [settle(context, gauge, i, j, 1_000), settle(context, gauge, j, i, 1_000)];
        expect(one.attackBp).toBe(two.defendBp);
        expect(one.attackMorale).toBe(two.defendMorale);
        expect(one.frontBp + two.frontBp).toBe(10_000);
      }
  });

  it('이긴 쪽의 이득이 진 쪽보다 크고 비기면 둘 다 다친다', () => {
    // 상대가 잃은 병력과 사기의 차이를 더하고, 전선과 성벽은 절반만 쳐준다.
    for (const move of CLASH_MOVES.field.attack)
      for (const [foe, [won, lost, push, up, down]] of Object.entries(FIELD_WINS[move]!)) {
        expect(lost + push / 2 + up - down, `${move}>${foe}`).toBeGreaterThan(2 * won);
        expect(up > 0 && down < 0, `${move}>${foe} 사기`).toBe(true);
      }
    const [wins, ties]: [number[], number[]] = [[], []];
    for (const [a, attack] of CLASH_MOVES.siege.attack.entries()) {
      const row = CLASH_MOVES.siege.defend.map((defend, d) => ({
        defend,
        winner: cellOf('siege', a, d).winner,
        cell: SIEGE_TABLE[attack]![defend]!,
      }));
      const leastWon = Math.min(...row.filter((r) => r.winner === 'attack').map((r) => r.cell[2]));
      for (const { defend, winner, cell } of row) {
        const [attackLoss, defendLoss, wall, attackMorale, defendMorale] = cell;
        const label = `${attack}>${defend}`;
        const morale = attackMorale - defendMorale;
        const attackGain = defendLoss + wall / 2 + Math.max(0, morale);
        const defendGain = attackLoss + Math.max(0, -morale);
        if (winner === 'attack') {
          expect(attackGain, label).toBeGreaterThan(defendGain);
          wins.push(attackGain - defendGain);
          expect(attackMorale > 0 && defendMorale < 0, `${label} 사기`).toBe(true);
        } else if (winner === 'defend') {
          expect(defendGain, label).toBeGreaterThan(attackGain);
          expect(attackMorale < 0 && defendMorale > 0, `${label} 사기`).toBe(true);
          expect(wall, `${label} 성벽`).toBeLessThan(leastWon);
        } else {
          ties.push(Math.abs(attackGain - defendGain));
          expect(attackLoss > 0 && defendLoss > 0 && attackMorale <= 0 && defendMorale <= 0, label).toBe(true);
          expect(wall, `${label} 성벽`).toBeLessThanOrEqual(leastWon * 0.7);
        }
      }
    }
    // 비긴 칸은 어느 이긴 칸보다도 한쪽으로 기울지 않는다.
    expect(Math.max(...ties)).toBeLessThan(Math.min(...wins));
  });

  it('공성에서 출격은 정비를 이기고 충차, 정란, 땅굴과 비기며 운제에 진다', () => {
    const start = createClash(setup('castle', 'sortie'));
    const sortie = moveHints(start, 'defend')[4]!;
    expect(sortie).toMatchObject({ beats: ['rest'], losesTo: ['ladder'], ties: ['ram', 'tower', 'tunnel'] });
    expect(moveHints(start, 'attack')[1]).toMatchObject({
      beats: ['fireArrows', 'innerWall', 'counterTunnel'],
      losesTo: ['millstone'],
      ties: ['sortie'],
    });
    const { state, events } = resolveRound(start, 'ram', 'sortie');
    expect(state.history[0]).toMatchObject({
      winner: null,
      text: '기병이 충차를 흩어 놓았지만 성문도 흔들렸다. 이번 국면은 비겼다.',
    });
    expect(events.find((event) => event.kind === 'even')).toMatchObject({ side: null, place: 'gate' });
    expect(events.some((event) => event.kind === 'strike' || event.kind === 'blocked')).toBe(false);
  });

  it('운제가 없는 공격에게는 화공이 충차와 투석기를 노리고 승패는 그대로다', () => {
    const start = (preparations?: readonly ['ram', 'tower', 'tunnel']) =>
      createClash(
        setup('castle', 'fire', { attack: army(15_000, preparations && { preparations: [...preparations] }) }),
      );
    const [usual, free] = [start(), start(['ram', 'tower', 'tunnel'])];
    for (const move of ['ram', 'rest'] as const) {
      const before = resolveRound(usual, move, 'fireArrows').state;
      const after = resolveRound(free, move, 'fireArrows').state;
      const [one, two] = [before.history[0]!, after.history[0]!];
      expect(two.winner).toBe(one.winner);
      expect(two.text).not.toBe(one.text);
      expect(after.attack.troops).toBeLessThanOrEqual(before.attack.troops);
      expect(after.wallBp).toBeGreaterThanOrEqual(before.wallBp);
      // 피해가 커져도 이긴 쪽의 이득이 진 쪽보다 크다.
      const [attackLoss, defendLoss, wall, attackMorale, defendMorale] = FIRE_WITHOUT_LADDER[move]!;
      expect(defendLoss + wall / 2 + attackMorale - defendMorale).toBeGreaterThan(attackLoss);
      expect(attackMorale > 0 && defendMorale < 0).toBe(true);
    }
    for (const move of ['tower', 'tunnel'] as const)
      expect(resolveRound(free, move, 'fireArrows').state.wallBp).toBe(
        resolveRound(usual, move, 'fireArrows').state.wallBp,
      );
    expect(moveHints(free, 'defend')[0]!.reasons).toContain('적에게 운제가 없어 화공이 충차와 투석기를 태운다');
    expect(moveHints(free, 'attack')[4]!.reasons).toContain('우리에게 운제가 없어 적의 화공이 투석기를 노린다');
    expect(moveHints(usual, 'defend')[0]!.reasons).not.toContain('적에게 운제가 없어 화공이 충차와 투석기를 태운다');
  });

  it('기획서 부록의 식대로 세기를 셈한다', () => {
    const start = createClash(setup('plain', 'power'));
    const context = { ...contextOf(start), attackPm: Array<number>(5).fill(1_000) };
    const gauge: ClashGauge = { ...gaugeOf(start), frontBp: 2_500, attackMorale: 80, defendMorale: 50, done: 2 };
    const powers = (g: ClashGauge) => [0, 1, 2, 3, 4].map((i) => movePowerPm(context, g, 'attack', i));
    expect(powers(gauge)).toEqual([1_300, 1_070, 1_200, 700, 1_300]);
    expect(powers({ ...gauge, attackLast: 0 })[0]).toBe(130);
  });

  it('공성은 갖춘 전법만 열리고 앞 국면에 쓴 전법은 한 국면 쉰다', () => {
    const start = createClash(
      setup('castle', 'ready', {
        attack: army(15_000, { preparations: ['ram', 'tunnel'] }),
        defend: army(10_000, { preparations: [] }),
      }),
    );
    expect(legalMoves(start, 'attack')).toEqual(['ram', 'tunnel', 'rest']);
    expect(legalMoves(start, 'defend')).toEqual(['sortie']);
    expect(() => resolveRound(start, 'ladder', 'sortie')).toThrow('공격 쪽은 지금 운제를 쓸 수 없다');
    const ladder = moveHints(start, 'attack')[0]!;
    expect(ladder).toMatchObject({ available: false, powerPm: 0, reasons: ['운제를 갖추지 못했다'] });

    const { state } = resolveRound(start, 'ram', 'sortie');
    expect(legalMoves(state, 'attack')).toEqual(['tunnel', 'rest']);
    expect(moveHints(state, 'attack')[1]).toMatchObject({ available: false, tired: true });
    // 쓸 전법이 그것 하나뿐이면 다시 쓴다.
    expect(legalMoves(state, 'defend')).toEqual(['sortie']);
  });

  it('야전은 앞 국면에 쓴 전법을 다시 쓸 수 있지만 세기가 10분의 1이다', () => {
    const { state } = resolveRound(createClash(setup('plain', 'tired')), 'charge', 'volley');
    const [charge] = moveHints(state, 'attack');
    expect(charge).toMatchObject({ move: 'charge', available: true, tired: true, grade: 'weak' });
    expect(charge!.powerPm).toBeLessThan(150);
    expect(charge!.reasons[0]).toBe('방금 쓴 전법이라 크게 약해진다');
    expect(charge!.beats).toEqual(['volley', 'detour']);
    expect(charge!.losesTo).toEqual(['phalanx', 'feint']);
    expect(charge!.ties).toEqual(['charge']);
  });

  it('기병이나 궁병이 없으면 돌격이나 사격을 쓸 수 없다', () => {
    const corps = { infantry: 10, archers: 0, cavalry: 0 };
    const start = createClash(setup('plain', 'corps', { attack: army(5_000, { corps }) }));
    expect(legalMoves(start, 'attack')).toEqual(['phalanx', 'feint', 'detour']);
    expect(legalMoves(start, 'defend')).toHaveLength(5);
  });

  it('장수, 특기, 병종, 땅이 세기와 까닭에 드러난다', () => {
    const strong = army(10_000, {
      commander: {
        name: '여포',
        leadership: 70,
        strength: 100,
        intel: 26,
        talents: [{ name: '비장', move: 'charge', bonusPm: 100 }],
      },
      corps: { infantry: 20, archers: 20, cavalry: 60 },
    });
    const start = createClash(setup('plain', 'reasons', { attack: strong }));
    const [mine] = moveHints(start, 'attack');
    const [theirs] = moveHints(start, 'defend');
    expect(mine!.powerPm).toBeGreaterThan(theirs!.powerPm);
    expect(mine!.grade).toBe('strong');
    expect(mine!.reasons).toEqual([
      '우리 사기가 높다',
      '들판에서는 강해진다',
      '기병이 많다',
      '특기 비장이 있어 강해진다',
    ]);
  });

  it('사기가 0이면 멈추지 않고 그쪽이 무너진다', () => {
    const field = createClash(setup('plain', 'zero', { defend: army(10_000, { morale: 3 }) }));
    expect(resolveRound(field, 'charge', 'volley').state.result).toEqual({ winner: 'attack', reason: 'morale' });
    const siege = createClash(setup('castle', 'zero', { defend: army(10_000, { morale: 3 }) }));
    expect(resolveRound(siege, 'ladder', 'counterTunnel').state.result).toEqual({ winner: 'attack', reason: 'morale' });
  });

  it('성벽이 0이면 함락이고 여섯 국면을 버티면 수비가 이긴다', () => {
    const low = createClash(setup('castle', 'wall', { wallBp: 500 }));
    expect(resolveRound(low, 'ram', 'innerWall').state.result).toEqual({ winner: 'attack', reason: 'wall' });
    // 병기 없이 정비만 되풀이해서는 투석기만으로 성을 무너뜨리지 못한다.
    for (let n = 0; n < 20; n++) {
      const held = play(
        createClash(setup('castle', `hold-${n}`, { attack: army(15_000, { preparations: [] }) })),
        () => 'rest',
        (state) => (state.round % 2 ? 'fireArrows' : 'millstone'),
      );
      expect(held.result).toEqual({ winner: 'defend', reason: 'time' });
      expect(held.history).toHaveLength(6);
    }
  });

  it('무력이 높은 두 장수가 맞붙으면 일기토로 사기가 갈린다', () => {
    const duel = (strength: number) =>
      resolveRound(
        createClash(
          setup('plain', 'duel', {
            attack: army(10_000, { commander: { name: '관우', leadership: 90, strength, intel: 70 } }),
            defend: army(10_000, { commander: { name: '화웅', leadership: 70, strength: 80, intel: 40 } }),
          }),
        ),
        'charge',
        'charge',
      );
    const fought = duel(97 + 3);
    expect(fought.events.find((event) => event.kind === 'duel')).toMatchObject({ side: 'attack', amount: 8 });
    expect(fought.state.defend.morale).toBe(72);
    expect(duel(79).events.some((event) => event.kind === 'duel')).toBe(false);
  });
});

const aide = (id: number, move: ClashMove, stat = 100, intel = stat): ClashAide => ({
  id,
  name: `부장${id}`,
  leadership: stat,
  strength: stat,
  intel,
  move,
});

/** 부장이 하는 말의 끝맺음 */
const SPEECH_END = /(니다|시지요|십시오)\.$|니까\?$/;
const speechLines = () =>
  Object.entries(SPEECH).flatMap(([key, { all, bold, calm }]) =>
    [...all, ...bold, ...calm].map((line) => ({ key, line })),
  );
/** 양쪽이 성격과 맡은 전법이 다른 부장 셋을 데려온 싸움 */
function councilSetup(n: number): ClashSetup {
  const rng = rngFor('council', n);
  const ground = GROUNDS[n % GROUNDS.length]!;
  const one = (side: ClashSide) =>
    army(rng.int(5_000, 20_000), {
      morale: rng.int(40, 100),
      corps: { infantry: rng.int(1, 9), archers: rng.int(1, 9), cavalry: rng.int(1, 9) },
      aides: [0, 1, 2].map((i) => ({
        ...aide(i + 1, CLASH_MOVES[ground === 'castle' ? 'siege' : 'field'][side][(n + i) % 5]!),
        strength: rng.int(30, 100),
        intel: rng.int(30, 100),
      })),
    });
  return {
    ...setup(ground, `council-${n}`),
    attack: one('attack'),
    defend: one('defend'),
    ...(ground === 'castle' ? { wallBp: rng.int(2_000, 10_000) } : {}),
  };
}

describe('부장과 진언 (D-112)', () => {
  it('부장이 맡은 전법만 능력에 따라 최대 12% 세지고 특기와 더해도 상한을 넘지 않는다', () => {
    const power = (extra: Partial<ClashArmySetup>) =>
      moveHints(createClash(setup('ford', 'aide', { attack: army(10_000, extra) })), 'attack');
    const [plain, helped, half] = [
      power({}),
      power({ aides: [aide(7, 'volley')] }),
      power({ aides: [aide(7, 'volley', 50)] }),
    ];
    expect(plain[1]!.powerPm).toBe(1_350);
    expect(helped[1]).toMatchObject({ powerPm: 1_512, aideId: 7 });
    expect(half[1]!.powerPm).toBe(1_431);
    expect(helped.filter((_, i) => i !== 1)).toEqual(plain.filter((_, i) => i !== 1));

    const commander = {
      name: '장수',
      leadership: 70,
      strength: 70,
      intel: 70,
      talents: [{ name: '궁신', move: 'volley' as const, bonusPm: 150 }],
    };
    expect(power({ commander, aides: [aide(7, 'volley')] })[1]!.powerPm).toBe(
      Math.round(1.35 * (1_000 + CLASH_RULES.bonusCapPm)),
    );
  });

  it('부장 수, 번호, 맡은 전법이 잘못되면 싸움을 만들지 않는다', () => {
    const make = (aides: ClashAide[], extra: Partial<ClashArmySetup> = {}) =>
      createClash(setup('castle', 'wrong', { attack: army(15_000, { aides, ...extra }) }));
    expect(() => make([aide(1, 'ladder'), aide(2, 'ladder')])).toThrow('같은 전법');
    expect(() => make([aide(1, 'ladder'), aide(1, 'ram')])).toThrow('번호가 겹친다');
    expect(() => make([aide(1, 'sortie')])).toThrow('공격 쪽이 쓸 수 없는 출격을');
    expect(() => make([aide(1, 'ram')], { preparations: ['ladder'] })).toThrow('공격 쪽이 쓸 수 없는 충차를');
    expect(() => make([aide(1, 'ladder'), aide(2, 'ram'), aide(3, 'tower'), aide(4, 'tunnel')])).toThrow('셋까지');
  });

  it('앞장선 국면을 크게 진 부장만 다치고 덤이 사라진다', () => {
    let hurt = 0;
    for (let n = 0; n < 200; n++) {
      const start = createClash(
        setup('plain', `wound-${n}`, {
          attack: army(10_000, { aides: [aide(1, 'charge'), aide(2, 'volley')] }),
          defend: army(10_000, { aides: [aide(3, 'phalanx')] }),
        }),
      );
      // 돌격은 방진에 진다. 이긴 쪽의 부장은 다치지 않는다.
      const { state, events } = resolveRound(start, 'charge', 'phalanx');
      const [first, second] = state.attack.aides;
      expect(second!.wounded || state.defend.aides[0]!.wounded).toBe(false);
      expect(events.filter((e) => e.kind === 'aide').map((e) => e.amount)).toEqual([1, 3]);
      expect(events.filter((e) => e.kind === 'wounded').map((e) => e.amount)).toEqual(first!.wounded ? [1] : []);
      if (!first!.wounded) continue;
      hurt++;
      expect(state.history[0]!.attackLoss).toBeGreaterThanOrEqual(CLASH_RULES.wound.lossBp);
      expect(moveHints(state, 'attack')[0]!.aideId).toBeNull();
      if (!state.result) expect(adviseMoves(state, 'attack').map((a) => a.aideId)).toEqual([2]);
      // 다친 부장은 싸움이 끝날 때까지 낫지 않는다.
      expect(play(state, randomPlayer, randomPlayer).attack.aides[0]!.wounded).toBe(true);
    }
    expect(hurt).toBeGreaterThan(20);
    expect(hurt).toBeLessThan(180);
  });

  it('진언은 부장마다 하나이고 같은 국면이면 같으며 쓸 수 있는 전법만 권한다', () => {
    for (const ground of GROUNDS) {
      const moves = CLASH_MOVES[ground === 'castle' ? 'siege' : 'field'].attack.slice(0, 3);
      let state = createClash(
        setup(ground, 'advice', { attack: army(12_000, { aides: moves.map((move, i) => aide(i + 1, move, 60)) }) }),
      );
      while (!state.result) {
        const advice = adviseMoves(state, 'attack');
        expect(adviseMoves(structuredClone(state), 'attack')).toEqual(advice);
        expect(advice).toHaveLength(state.attack.aides.filter((a) => !a.wounded).length);
        for (const { move, reason } of advice) {
          expect(legalMoves(state, 'attack')).toContain(move);
          expect(reason).toBeTruthy();
        }
        expect(adviseMoves(state, 'defend')).toEqual([]);
        state = resolveRound(state, randomPlayer(state, 'attack'), randomPlayer(state, 'defend')).state;
      }
      expect(adviseMoves(state, 'attack')).toEqual([]);
    }
  });

  it('진언은 부장이나 특기 줄을 그대로 읊지 않고 남이 맡은 전법은 그 이름으로 권한다', () => {
    const names = ['황개', '조운', '단경'];
    const said = new Set<string>();
    let others = 0;
    for (const ground of ['plain', 'castle'] as const)
      for (let n = 0; n < 60; n++) {
        const moves = CLASH_MOVES[ground === 'castle' ? 'siege' : 'field'].attack.slice(0, 3);
        const commander = {
          ...army(1).commander,
          talents: moves.map((move) => ({ name: '맹공', move, bonusPm: 100 })),
        };
        const aides = moves.map((move, i) => ({ ...aide(i + 1, move, 90), name: names[i]! }));
        let state = createClash(setup(ground, `words-${n}`, { attack: army(15_000, { commander, aides }) }));
        while (!state.result) {
          const advice = adviseMoves(state, 'attack');
          // 한 국면에 같은 말을 하는 부장이 없다.
          expect(new Set(advice.map((row) => row.reason)).size).toBe(advice.length);
          for (const { aideId, move, reason } of advice) {
            expect(reason).not.toMatch(/전법이라 강해|부장 |특기/);
            expect(reason).toMatch(SPEECH_END);
            expect(reason.length).toBeLessThanOrEqual(45);
            said.add(reason);
            const leader = state.attack.aides.find((a) => a.move === move && !a.wounded);
            if (!leader || leader.id === aideId || !reason.includes(`${leader.name} 장군`)) continue;
            expect(reason).toContain(MOVE_INFO[move].name);
            others++;
          }
          state = resolveRound(state, randomPlayer(state, 'attack'), randomPlayer(state, 'defend')).state;
        }
      }
    expect(others).toBeGreaterThan(20);
    expect([...said].filter((text) => /소장/.test(text)).length).toBeGreaterThanOrEqual(60);
    expect(said.size).toBeGreaterThan(300);
  });

  it('전법 이름마다 조사가 맞고 이용자에게 보이는 문장은 전법을 수라고 부르지 않는다', () => {
    const marks = {
      charge: '은이을으로',
      volley: '은이을으로',
      phalanx: '은이을으로',
      feint: '은이을으로',
      detour: '는가를로',
      ladder: '는가를로',
      ram: '는가를로',
      tower: '은이을으로',
      tunnel: '은이을로',
      rest: '는가를로',
      fireArrows: '은이을으로',
      millstone: '은이을으로',
      innerWall: '은이을으로',
      counterTunnel: '는가를로',
      sortie: '은이을으로',
    } as const satisfies Record<ClashMove, string>;
    const shown = [...Object.values(ROUND_TEXT)];
    for (const [move, mark] of Object.entries(marks) as [ClashMove, string][]) {
      const { name, description, deploy } = MOVE_INFO[move];
      expect(topicMark(name) + subjectMark(name) + objectMark(name) + directionMark(name), name).toBe(mark);
      shown.push(description, deploy);
      // 지력이 0인 부장은 언제나 자기 전법을 우긴다. 누구나 하는 말과 용맹한 장수의 말에서만 나온다.
      const ground = (CLASH_MOVES.field.attack as readonly ClashMove[]).includes(move) ? 'plain' : 'castle';
      const side = (CLASH_MOVES.siege.defend as readonly ClashMove[]).includes(move) ? 'defend' : 'attack';
      const said = new Set<string>();
      for (let n = 0; n < 40; n++) {
        const own = army(10_000, { aides: [aide(1, move, 70, 0)] });
        said.add(adviseMoves(createClash(setup(ground, `say-${n}`, { [side]: own })), side)[0]!.reason);
      }
      const { all, bold }: SpeechLines = SPEECH[`insist.${move}`];
      for (const line of said) expect([...all, ...bold]).toContain(line);
      expect(said.size, name).toBeGreaterThanOrEqual(12);
    }
    shown.push(...speechLines().map((row) => row.line));
    for (let n = 0; n < 200; n++)
      play(createClash(strangeSetup(n)), randomPlayer, randomPlayer, (before, after) => {
        for (const side of SIDES) {
          shown.push(...moveHints(before, side).flatMap((hint) => hint.reasons));
          shown.push(...adviseMoves(before, side).map((advice) => advice.reason));
        }
        shown.push(after.history.at(-1)!.text);
      });
    // '뚫을 수 있다'처럼 할 수 있음을 뜻하는 말만 남는다.
    const odd = shown.filter((text) => /(^|[^가-힣])수(를|가|는|로|이니|다|라)?(?=[ .,]|$)(?! [있없])/.test(text));
    expect([...new Set(odd)]).toEqual([]);
  });

  it('상황마다 32줄이고 부장이 대장에게 직접 하는 말로만 쓴다', () => {
    const lines = speechLines();
    expect(Object.keys(SPEECH)).toHaveLength(49);
    for (const [key, { all, bold, calm }] of Object.entries(SPEECH))
      expect([all.length, bold.length, calm.length], key).toEqual([12, 10, 10]);
    expect(new Set(lines.map((row) => row.line)).size).toBe(lines.length);
    for (const { key, line } of lines) {
      // 빈칸에는 가장 긴 이름을 넣어 길이를 잰다.
      const full = fillSpeech(line, {
        전법: key.startsWith('signature') ? '이민족 토벌' : '방진',
        적전법: '방진',
        맡은전법: '방진',
        부장: '제갈량장',
        병기: '충차와 투석기',
      });
      expect(full, key).not.toMatch(/[{}]/);
      expect(full.length, full).toBeLessThanOrEqual(45);
      expect(full).toMatch(SPEECH_END);
      expect(full.match(/[.?]/g)!.length, full).toBeLessThanOrEqual(2);
      expect(full).not.toMatch(/[·!"“”]/);
      expect(full).not.toMatch(/유리하|유리한|효과|사기|강해|전법|국면|확률|병력|능력|상성/);
      // 이름과 전법에 붙는 조사는 손으로 쓰지 않는다.
      expect(line).not.toMatch(/\{(전법|적전법|맡은전법|부장)\}(이|가|을|를|은|는|로|으로)(?=[ .])/);
    }
    // 한 묶음이 같은 끝말로 몰리지 않는다.
    for (const key of Object.keys(SPEECH)) {
      const ends = lines.filter((row) => row.key === key).map((row) => row.line.split(' ').at(-1));
      for (const end of ends) expect(ends.filter((one) => one === end).length, `${key} ${end}`).toBeLessThanOrEqual(12);
    }
  });

  it('빈칸은 받침에 맞는 조사로 채우고 넣을 말이 없으면 알린다', () => {
    const line = '{전법이} {전법을} {전법은} {전법으로} {전법}만';
    expect(fillSpeech(line, { 전법: '땅굴' })).toBe('땅굴이 땅굴을 땅굴은 땅굴로 땅굴만');
    expect(fillSpeech(line, { 전법: '출격' })).toBe('출격이 출격을 출격은 출격으로 출격만');
    expect(fillSpeech(line, { 전법: '충차' })).toBe('충차가 충차를 충차는 충차로 충차만');
    expect(() => fillSpeech('{부장} 장군입니다.', { 전법: '돌격' })).toThrow('부장');
  });

  it('땅의 말은 그 땅에서 세지는 전법에만 나온다', () => {
    // 들판의 말은 말을 달리는 이야기이고 산길의 말은 매복 이야기라 다른 전법이 세지면 말도 다시 써야 한다.
    const strong = Object.fromEntries(
      Object.entries(GROUND_PM).map(([ground, sides]) => [
        ground,
        [
          ...new Set(
            SIDES.flatMap((side) => Object.entries(sides[side]).flatMap(([m, pm]) => (pm > 1_000 ? [m] : []))),
          ),
        ],
      ]),
    );
    expect(strong).toEqual({
      plain: ['charge'],
      mountain: ['feint'],
      ford: ['volley', 'phalanx'],
      rain: ['phalanx', 'feint'],
      castle: [],
    });
    expect(Object.keys(GROUND_PM.ford.attack).filter((m) => GROUND_PM.ford.attack[m as ClashMove]! > 1_000)).toEqual(
      [],
    );
  });

  it('한 싸움에서 같은 부장은 같은 말을 되풀이하지 않고 한 국면의 부장들은 서로 다른 말을 한다', () => {
    const tempers = [
      { strength: 90, intel: 40 },
      { strength: 60, intel: 80 },
      { strength: 70, intel: 65 },
    ];
    expect(tempers.map(temperOf)).toEqual(['bold', 'calm', null]);
    expect([temperOf({ strength: 70, intel: 60 }), temperOf({ strength: 69, intel: 60 })]).toEqual(['bold', null]);
    expect(temperOf({ strength: 70, intel: 70 })).toBe('calm');
    for (const key of Object.keys(SPEECH) as SpeechKey[])
      for (let n = 0; n < 6; n++) {
        const table = Array.from({ length: CLASH_ROUNDS }, (_, i) =>
          [0, 1, 2].map((seat) =>
            speechFor({ seed: `deck-${n}`, round: i + 1 }, 'attack', seat, tempers[(seat + n) % 3]!, key),
          ),
        );
        for (const row of table) expect(new Set(row).size).toBe(3);
        for (const seat of [0, 1, 2]) {
          const said = table.map((row) => row[seat]!);
          expect(new Set(said).size).toBe(CLASH_ROUNDS);
          const temper = temperOf(tempers[(seat + n) % 3]!);
          const lines: SpeechLines = SPEECH[key];
          for (const line of said) expect([...lines.all, ...(temper ? lines[temper] : [])]).toContain(line);
        }
      }
    // 실제 싸움에서도 그렇다.
    for (let n = 0; n < 60; n++) {
      const own = new Map<string, string[]>();
      play(createClash(councilSetup(n)), randomPlayer, randomPlayer, (before) => {
        for (const side of SIDES) {
          const advice = adviseMoves(before, side);
          expect(new Set(advice.map((row) => row.reason)).size).toBe(advice.length);
          for (const { aideId, reason } of advice)
            own.set(`${side}${aideId}`, [...(own.get(`${side}${aideId}`) ?? []), reason]);
        }
      });
      for (const said of own.values()) expect(new Set(said).size).toBe(said.length);
    }
  });

  it('말을 늘려도 권하는 전법은 예전과 같다', () => {
    // 대사가 전법마다 둘뿐이던 때의 코드로 뽑은 값이다. 진언의 규칙이나 전법 표를 일부러 바꿀 때만 고친다.
    const moves: string[] = [];
    for (let n = 0; n < 60; n++)
      play(createClash(councilSetup(n)), randomPlayer, randomPlayer, (before) => {
        for (const side of SIDES)
          moves.push(
            adviseMoves(before, side)
              .map((row) => row.aideId + row.move)
              .join(),
          );
      });
    expect(moves.length).toBeGreaterThan(500);
    expect(rngFor(moves.join('|')).int(0, 999_999_999)).toBe(334_696_912);
  });

  it('적이 방금 쓴 전법을 들 때는 그 부대가 정말 쉰다', () => {
    // 갖춘 것이 없어 정비만 되풀이하는 적에게는 '쉬었으니 나올 것'이라고 말하지 않는다.
    const rested = SPEECH['other.foeRested'];
    const heard = (preparations: ClashArmySetup['preparations']) => {
      let count = 0;
      for (let n = 0; n < 60; n++) {
        const start = createClash(
          setup('castle', `rest-${n}`, {
            attack: army(15_000, { preparations: preparations! }),
            defend: army(10_000, { aides: [aide(1, 'fireArrows', 60, 100), aide(2, 'innerWall', 100)] }),
          }),
        );
        const { state } = resolveRound(start, 'rest', 'sortie');
        const lines = [...rested.all, ...rested.bold, ...rested.calm].flatMap((line) =>
          CLASH_MOVES.siege.defend.map((move) => fillSpeech(line, { 전법: MOVE_INFO[move].name })),
        );
        if (!state.result) count += adviseMoves(state, 'defend').filter((row) => lines.includes(row.reason)).length;
      }
      return count;
    };
    expect(heard([])).toBe(0);
    expect(heard(['ladder', 'ram', 'tower', 'tunnel'])).toBeGreaterThan(5);
  });

  it('지력이 낮은 부장은 자기가 맡은 전법을 우기고 높은 부장은 형편을 읽는다', () => {
    const insisted = (intel: number) => {
      let count = 0;
      for (let n = 0; n < 200; n++) {
        const start = createClash(
          setup('plain', `read-${n}`, { attack: army(10_000, { aides: [aide(1, 'phalanx', 70, intel)] }) }),
        );
        if (adviseMoves(start, 'attack')[0]!.move === 'phalanx') count++;
      }
      return count;
    };
    expect(insisted(0)).toBe(200);
    expect(insisted(95)).toBeLessThan(insisted(40));
  });
});

describe('화면과 저장', () => {
  it('화면에 보내는 상태에 씨앗과 아직 펴지 않은 전법이 없다', () => {
    const start = createClash(setup('plain', 'secret-seed'));
    chooseComputerMove(start, 'defend', 'normal');
    const view = viewClash(start);
    expect(JSON.stringify(view)).not.toContain('secret-seed');
    expect(view).toMatchObject({ history: [], attack: { lastMove: null }, defend: { lastMove: null } });
    expect(legalMoves(view, 'attack')).toHaveLength(5);
    expect(start.seed).toBe('secret-seed');
  });

  it('장면 사건은 때 순서로 놓이고 기록한 변화와 같다', () => {
    for (let n = 0; n < 60; n++) {
      let state = createClash(strangeSetup(n));
      while (!state.result) {
        const [i, j] = [randomPlayer(state, 'attack'), randomPlayer(state, 'defend')];
        const { state: next, events } = resolveRound(state, i, j);
        const times = events.map((event) => event.at);
        expect(times).toEqual([...times].sort((a, b) => a - b));
        expect(times.at(-1)!).toBeLessThan(CLASH_SCENE_MS);
        const total = (kind: string, side?: ClashSide) =>
          events.filter((e) => e.kind === kind && (!side || e.side === side)).reduce((sum, e) => sum + e.amount, 0);
        const record = next.history.at(-1)!;
        for (const side of SIDES) {
          expect(total('losses', side) - total('recover', side)).toBe(record[`${side}Loss`]);
          expect(total('morale', side)).toBe(record[`${side}Morale`]);
        }
        expect(total('front')).toBe(record.frontBp);
        expect(total('wall')).toBe(record.wallBp);
        expect(events.some((e) => e.kind === 'end')).toBe(next.result !== null);
        expect(record.text).not.toContain('undefined');
        state = next;
      }
    }
  });

  it('모든 맞붙음에 기록 문장이 있다', () => {
    for (const [table, count] of [
      [FIELD_WINS, 10],
      [SIEGE_TABLE, 25],
    ] as const) {
      const keys = Object.entries(table).flatMap(([a, row]) => Object.keys(row).map((d) => `${a}>${d}`));
      expect(keys).toHaveLength(count);
      for (const key of keys) expect(ROUND_TEXT[key], key).toBeTruthy();
    }
  });

  it('잘못된 설정은 만들지 않는다', () => {
    expect(() => createClash(setup('plain', ''))).toThrow();
    expect(() => createClash(setup('plain', 'x', { attack: army(0) }))).toThrow();
    expect(() => createClash({ ...setup('plain', 'x'), mode: 'siege' })).toThrow('성');
    expect(() => createClash(setup('castle', 'x', { attack: army(10, { preparations: ['fireArrows'] }) }))).toThrow(
      '공격 쪽은 화공을 준비할 수 없다',
    );
  });

  it('컴퓨터는 같은 상태에서 같은 전법을 쓰고 가위바위보는 고르게 섞는다', () => {
    const start = createClash(setup('ford', 'computer'));
    for (const level of ['easy', 'normal'] as const) {
      const move = chooseComputerMove(start, 'attack', level);
      expect(chooseComputerMove(structuredClone(start), 'attack', level)).toBe(move);
      expect(legalMoves(start, 'attack')).toContain(move);
    }
    const table = [
      [0, -1, 1],
      [1, 0, -1],
      [-1, 1, 0],
    ];
    for (const n of mixMoves(table, 3_000).attack) expect(Math.abs(n - 1_000)).toBeLessThan(120);
  });
});

describe('병종 전법과 특기 전법 (AC-INT-31-7)', () => {
  /** 병종과 특기를 가진 공격, 아무것도 없는 수비 */
  const own = (ground: ClashGround, extra: Partial<ClashArmySetup>, foe: Partial<ClashArmySetup> = {}) =>
    createClash(
      setup(ground, 'signature', {
        attack: army(ground === 'castle' ? 15_000 : 10_000, extra),
        defend: army(10_000, foe),
      }),
    );

  it('한 싸움에 한 번만 쓰고, 쓴 뒤에는 따르는 기본 전법을 방금 쓴 것으로 친다', () => {
    // 백마 돌진과 기마 돌격은 모두 돌격을 따른다.
    let state = own('plain', { crewTypeId: 1301, specialty: '기병' });
    expect(legalMoves(state, 'attack')).toEqual(['charge', 'volley', 'phalanx', 'feint', 'detour', 'corps', 'talent']);
    state = resolveRound(state, 'corps', 'volley').state;
    expect(state.attack.usedSignatures).toEqual(['corps']);
    expect(state.attack.lastMove).toBe('charge');
    expect(state.history[0]).toMatchObject({ attackMove: 'charge', attackSignature: 'corps', defendSignature: null });
    expect(legalMoves(state, 'attack')).toEqual(['charge', 'volley', 'phalanx', 'feint', 'detour', 'talent']);
    expect(() => resolveRound(state, 'corps', 'volley')).toThrow();
    // 상대도 무엇이 남았는지 본다.
    const left = moveHints(state, 'attack').filter((hint) => hint.signature);
    expect(left.map((hint) => [hint.name, hint.signature!.used])).toEqual([
      ['백마 돌진', true],
      ['기마 돌격', false],
    ]);
  });

  it('공성에서 따르는 기본 전법을 방금 썼어도 고유 전법은 낼 수 있다', () => {
    let state = own('castle', { crewTypeId: 1100 });
    state = resolveRound(state, 'ladder', 'innerWall').state;
    expect(legalMoves(state, 'attack')).toEqual(['ram', 'tower', 'tunnel', 'rest', 'corps']);
    state = resolveRound(state, 'corps', 'fireArrows').state;
    expect(legalMoves(state, 'attack')).toEqual(['ram', 'tower', 'tunnel', 'rest']);
  });

  it('이기고 지는 것은 따르는 기본 전법과 같고 비김을 이기는 전법만 다르다', () => {
    for (const [table, key] of [
      [CORPS_SIGNATURES, 'crewTypeId'],
      [TALENT_SIGNATURES, 'specialty'],
    ] as const)
      for (const [id, signature] of Object.entries(table))
        for (const ground of ['plain', 'castle'] as const) {
          const state = own(ground, { [key]: key === 'crewTypeId' ? Number(id) : id });
          const { move, effect } = useOf(signature, state.mode, 'attack');
          const slot = key === 'crewTypeId' ? 'corps' : 'talent';
          for (const foe of legalMoves(state, 'defend')) {
            const usual = resolveRound(state, move, foe).state.history[0]!.winner;
            const now = resolveRound(state, slot, foe).state.history[0]!.winner;
            expect(now, `${signature.name}, ${foe}`).toBe(usual === null && effect.tieWins ? 'attack' : usual);
          }
        }
  });

  it('공성에서는 따르는 기본 전법의 병기를 갖추어야 쓴다', () => {
    expect(legalMoves(own('castle', { crewTypeId: 1100, preparations: ['ram'] }), 'attack')).not.toContain('corps');
    expect(legalMoves(own('castle', { crewTypeId: 1100, preparations: ['ladder'] }), 'attack')).toContain('corps');
  });

  it('등갑 방패는 화공에 듣지 않고, 이민족 토벌은 지역 병종에게만 듣는다', () => {
    const lossOf = (state: ClashState, move: ClashChoice, foe: ClashMove, side: ClashSide) =>
      resolveRound(state, move, foe).state.history[0]![`${side}Loss`];
    const rattan = own('castle', { crewTypeId: 1105 });
    const { move } = useOf(CORPS_SIGNATURES[1105]!, 'siege', 'attack');
    expect(lossOf(rattan, 'corps', 'fireArrows', 'attack')).toBe(lossOf(rattan, move, 'fireArrows', 'attack'));
    expect(lossOf(rattan, 'corps', 'millstone', 'attack')).toBeLessThan(lossOf(rattan, move, 'millstone', 'attack'));
    for (const [crewTypeId, stronger] of [
      [1101, true],
      [1100, false],
    ] as const) {
      const hunt = own('plain', { specialty: '척사' }, { crewTypeId });
      const [usual, now] = (['charge', 'talent'] as const).map((pick) => lossOf(hunt, pick, 'volley', 'defend'));
      if (stronger) expect(now).toBeGreaterThan(usual!);
      else expect(now).toBe(usual);
    }
  });

  it('성벽 위의 수비는 막지 못해도 효과의 절반을 얻는다', () => {
    const defend = { crewTypeId: 1200 };
    const state = own('castle', {}, defend);
    // 일제 사격은 화공을 따르고 땅굴에 진다.
    const plain = resolveRound(state, 'tunnel', 'fireArrows').state.history[0]!;
    const shot = resolveRound(state, 'tunnel', 'corps').state.history[0]!;
    expect(plain.winner).toBe('attack');
    expect(shot.winner).toBe('attack');
    expect(shot.attackLoss).toBeGreaterThan(plain.attackLoss);
  });

  it('이름은 서로 다르고 효과 문장은 비거나 어색한 수가 없다', () => {
    const all = [...Object.values(CORPS_SIGNATURES), ...Object.values(TALENT_SIGNATURES)];
    expect(Object.keys(CORPS_SIGNATURES)).toHaveLength(44);
    expect(Object.keys(TALENT_SIGNATURES)).toHaveLength(26);
    expect(new Set(all.map((row) => row.name)).size).toBe(70);
    for (const row of all)
      for (const [mode, side] of [
        ['field', 'attack'],
        ['siege', 'attack'],
        ['siege', 'defend'],
      ] as const)
        expect(effectText(useOf(row, mode, side).effect, mode, side)).toMatch(/^[가-힣0-9.%, ]+다$/);
  });
});
