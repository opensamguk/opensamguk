import type { ClashMove, ClashView } from '@opensamguk/rules/clash';
import {
  aideFlags,
  css,
  type Actors,
  inkOn,
  levels,
  SCENE_SECONDS,
  type RoundScene,
  type Scene,
  type SceneLook,
} from './scene';
import {
  CREW_CELL,
  crewRow,
  ease,
  flag,
  lerp,
  paintLayers,
  sceneRandom,
  shadow,
  sprite,
  STAGE_H,
  STAGE_W,
  type Layered,
  type StageImages,
} from './sprites';

type Kind = 'inf' | 'bow' | 'cav';
const ROLE = { inf: 'foot', bow: 'bow', cav: 'horse' } as const;
interface Unit {
  /** 1은 공격, -1은 수비 */
  s: 1 | -1;
  kind: Kind;
  v: number;
  d: number;
  /** 바깥 날개의 기병이면 -300이나 300 안팎 */
  wingAt: number;
  wing: 1 | -1;
  phase: number;
}
interface Arrow {
  at: number;
  s: 1 | -1;
  x: number;
  y: number;
}
const FLAG_AT: Partial<Record<ClashMove, readonly [v: number, d: number]>> = {
  charge: [-250, 205],
  volley: [170, 300],
  phalanx: [-130, 120],
  feint: [70, 330],
  detour: [300, 205],
};

/** 전선 가운데를 기준으로 좌우 v, 앞뒤 d에 부대를 세운다. */
const at = (front: number, s: number, v: number, d: number): [number, number] => {
  const c = (front - 50) * 3.6;
  return [768 + c - s * d * 0.88 + v * 0.9, 556 - c * 0.48 + s * d * 0.44 + v * 0.44];
};

export function createFieldScene(images: StageImages, actors: Actors, look: SceneLook, small: boolean): Scene {
  const random = sceneRandom(191);
  const units: Unit[] = [];
  const add = (
    s: 1 | -1,
    kind: Kind,
    cols: number,
    rows: number,
    d: number,
    gapV: number,
    gapD: number,
    wingAt = 0,
  ) => {
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        units.push({
          s,
          kind,
          v: wingAt + (c - (cols - 1) / 2) * gapV + (r % 2) * gapV * 0.4,
          d: d + r * gapD,
          wingAt,
          wing: wingAt ? (wingAt > 0 ? 1 : -1) : c < cols / 2 ? -1 : 1,
          phase: random() * 6,
        });
  };
  for (const s of [1, -1] as const) {
    add(s, 'inf', small ? 8 : 12, small ? 2 : 3, 118, small ? 58 : 44, 48);
    add(s, 'bow', small ? 6 : 10, small ? 1 : 2, small ? 230 : 270, 54, 46);
    if ((s > 0 ? look.attack : look.defend).centerHorse) add(s, 'cav', small ? 3 : 5, 1, 64, 92, 60);
    add(s, 'cav', 2, small ? 2 : 3, 130, 84, 66, small ? -300 : -350);
    add(s, 'cav', 2, small ? 2 : 3, 130, 84, 66, small ? 300 : 350);
  }
  // 쓰러지는 차례를 섞는다.
  for (let i = units.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [units[i], units[j]] = [units[j]!, units[i]!];
  }
  const total = { 1: units.filter((u) => u.s === 1).length, [-1]: units.filter((u) => u.s === -1).length };

  let still: ClashView | null = null;
  let round: RoundScene | null = null;
  let arrows: Arrow[] = [];
  let endedAt: number | null = null;

  return {
    rest(view) {
      still = view;
      round = null;
    },
    play(next) {
      round = next;
      endedAt = null;
      arrows = [];
      for (let q = 0; q < (small ? 70 : 150); q++) {
        const s = q % 2 === 0 ? 1 : -1;
        const move = s > 0 ? next.attackMove : next.defendMove;
        if (move !== 'volley' && q % 5) continue;
        arrows.push({ at: 0.9 + random() * 7, s, x: (random() - 0.5) * 560, y: (random() - 0.5) * 90 });
      }
    },
    draw(pen, time, elapsed) {
      const t = elapsed ?? 0;
      const cur = elapsed === null ? null : round;
      const view = cur?.before ?? still;
      if (images.field) pen.drawImage(images.field, 0, 0, STAGE_W, STAGE_H);
      else {
        pen.fillStyle = '#8a7a55';
        pen.fillRect(0, 0, STAGE_W, STAGE_H);
      }
      if (!view) return;
      const from = levels(view);
      const to = cur ? levels(cur.after) : from;
      const result = cur ? null : view.result;
      if (result && endedAt === null) endedAt = time;
      if (!result) endedAt = null;
      const over = result && endedAt !== null ? time - endedAt : 0;
      const front = lerp(from.front, to.front, ease((t - 3.2) / 4));
      const layers: Layered[] = [];
      const count = { 1: 0, [-1]: 0 };
      const go = (a: number, b: number) => ease((t - a) / (b - a));
      const pulse = (a: number, b: number, c: number, d: number) => go(a, b) * (1 - go(c, d));

      for (const u of units) {
        const { s } = u;
        const rank = count[s]++ / total[s];
        if (rank >= (s > 0 ? from.attack : from.defend) / 100) continue;
        const own = cur ? (s > 0 ? cur.attackMove : cur.defendMove) : null;
        const foe = cur ? (s > 0 ? cur.defendMove : cur.attackMove) : null;
        const downAt = cur && rank >= (s > 0 ? to.attack : to.defend) / 100 ? 3 + ((u.phase * 7) % 5) : 0;
        let { v, d } = u;
        let moving = false;
        let action: 'none' | 'shoot' | 'shield' = 'none';
        if (cur) {
          const run = pulse(0.6, 3.2, 6.6, 8.8);
          if (own === 'charge') {
            if (u.kind === 'cav') {
              v = lerp(u.v, u.v * 0.62, run);
              d -= run * (foe === 'phalanx' ? 150 : foe === 'volley' ? 430 : 250);
              moving = run > 0.02 && run < 0.98;
            } else {
              d -= pulse(2, 4.5, 7, 9) * 50;
              moving = t > 2 && t < 4.5;
            }
          } else if (own === 'volley') {
            if (u.kind === 'bow') {
              d -= run * 160;
              action = 'shoot';
            } else if (u.kind === 'inf') d += run * 30;
            moving = (t < 2.4 && t > 0.6) || t > 6.8;
          } else if (own === 'phalanx') {
            if (u.kind === 'inf') {
              v = lerp(u.v, u.v * 0.74, run);
              d -= run * 58;
              action = 'shield';
              moving = (t > 0.6 && t < 3) || t > 6.8;
            } else if (u.kind === 'cav') v = lerp(u.v, u.v * 0.8, run);
          } else if (own === 'feint') {
            if (u.kind === 'cav') {
              v = lerp(u.v, u.wing * (u.wingAt ? 470 : 150 + Math.abs(u.v) * 0.35), pulse(3.6, 5.2, 7.4, 9));
              d -= pulse(3.6, 5.4, 7.2, 9) * 170;
              moving = t > 3.6;
            } else {
              d += pulse(0.6, 3, 5.2, 8.4) * 150;
              moving = t < 3 || t > 5.2;
            }
          } else if (own === 'detour') {
            if (u.kind === 'cav') {
              const out = pulse(0.5, 2.6, 6.4, 8.8);
              const hook = pulse(2.6, 4.6, 6.2, 8);
              v = u.v + u.wing * out * 170 - u.wing * hook * (Math.abs(u.v) + 60);
              d -= out * 220 + hook * 230;
              moving = (out > 0.02 && out < 0.98) || (hook > 0.02 && hook < 0.98);
            } else d -= pulse(1, 3, 7, 9) * 24;
          }
        }
        if (result) {
          const won = (result.winner === 'attack') === s > 0;
          const g = Math.min(1, over / 7);
          d += won ? -g * (u.kind === 'cav' ? 380 : 240) : g * 520;
          moving = g < 1;
        }
        const [x, y] = at(front, s, v, d);
        if (x < -60 || x > 1600 || y < 40 || y > 1090) continue;
        const frame = Math.floor(time * (moving ? 10 : 1.4) + u.phase) % 6;
        let alpha = 1;
        let fall = 0;
        if (downAt && t > downAt) {
          fall = t - downAt;
          if (fall > 1.7) continue;
          alpha = fall > 1 ? 1 - (fall - 1) / 0.7 : 1;
        }
        const bob = moving ? -3 * Math.abs(Math.sin(time * 10 + u.phase)) : 0;
        const color = css(s > 0 ? look.attack.color : look.defend.color);
        layers.push([
          y,
          () => {
            shadow(pen, x, y + 1, u.kind === 'cav' ? 26 : 14);
            const crew = actors.crews[s > 0 ? 'attack' : 'defend'][ROLE[u.kind]];
            if (crew) {
              const hot = cur !== null && t > 3 && t < 7;
              const acting =
                u.kind === 'bow'
                  ? action === 'shoot' && t > 1.4
                  : hot && (u.kind === 'cav' ? own === 'charge' || own === 'detour' || own === 'feint' : !moving);
              // 가만히 선 병사는 무기를 든 첫 칸을 쓴다.
              const pose = fall ? 1 : acting || moving ? frame : 0;
              const turn = fall ? (s > 0 ? -1 : 1) * Math.min(1.3, fall * 2) : 0;
              const row = crewRow(crew, s > 0, acting || !moving);
              sprite(pen, crew, pose, row, x, y + (fall ? 0 : bob), CREW_CELL, { alpha, turn, color });
              return;
            }
            if (u.kind === 'cav') {
              const riding = moving || (cur && t > 2 && t < 7 && own !== 'volley' && own !== 'phalanx');
              const horse = s > 0 ? actors.attackHorse : actors.defendHorse;
              sprite(pen, horse, frame, riding ? (t > 3 && t < 6 ? 2 : 1) : 0, x, y, 102, { alpha, color });
            } else if (s > 0) {
              if (fall) sprite(pen, actors.attackAct, Math.min(5, Math.floor(fall * 6)), 1, x, y, 66, { alpha, color });
              else if (u.kind === 'bow') {
                const shooting = action === 'shoot' && t > 1.4;
                sprite(pen, actors.attackAct, shooting ? frame : 0, 0, x, y, 66, { color });
              } else {
                const shield = action === 'shield';
                sprite(pen, actors.attackMove, moving || shield ? frame : 0, shield ? 1 : 0, x, y, 66, { color });
              }
            } else if (fall)
              sprite(pen, actors.guard, Math.min(5, Math.floor(fall * 5)), 3, x, y, 64, { alpha, color });
            else if (u.kind === 'bow')
              sprite(pen, actors.guard, action === 'shoot' ? frame : 0, 0, x, y + bob, 64, { flip: true, color });
            else {
              const fighting = cur && (action === 'shield' || (t > 3 && t < 7));
              sprite(pen, actors.guard, fighting ? [1, 4, 1, 5, 1, 4][frame]! : 0, 2, x, y + bob, 64, { color });
            }
          },
        ]);
      }

      const stands = [
        { s: 1, v: 0, d: 250, word: look.attack.word },
        { s: -1, v: 0, d: 235, word: look.defend.word },
        ...aideFlags(view, look).map((stand) => {
          const [v, d] = FLAG_AT[stand.move] ?? [0, 300];
          return { s: stand.side === 'attack' ? 1 : -1, v, d, word: stand.word };
        }),
      ];
      if (!result)
        for (const { s, v, d, word } of stands) {
          const [x, y] = at(front, s, v, d);
          const { color } = s > 0 ? look.attack : look.defend;
          layers.push([y, () => flag(pen, x, y, time, css(color), word, inkOn(color))]);
        }
      paintLayers(layers);

      if (!cur) return;
      pen.strokeStyle = '#1d130c';
      pen.lineWidth = 1.6;
      for (const arrow of arrows) {
        const k = (t - arrow.at) / 0.8;
        if (k < 0 || k > 1) continue;
        const [px, py] = at(front, arrow.s, arrow.x, 150 + arrow.y);
        const [qx, qy] = at(front, -arrow.s, arrow.x * 0.9, 170 + arrow.y);
        const point = (q: number) => [lerp(px, qx, q), lerp(py - 40, qy - 20, q) - Math.sin(q * Math.PI) * 96] as const;
        pen.beginPath();
        pen.moveTo(...point(Math.max(0, k - 0.06)));
        pen.lineTo(...point(k));
        pen.stroke();
      }
      const fast = (move: ClashMove) => move === 'charge' || move === 'detour';
      if ((fast(cur.attackMove) || fast(cur.defendMove)) && t > 1.4 && t < SCENE_SECONDS - 1.5) {
        const s = fast(cur.attackMove) ? 1 : -1;
        for (let q = 0; q < 16; q++) {
          const a = (time * 0.7 + q * 0.13) % 1;
          const [x, y] = at(front, s, (q - 8) * 46, s * 20 + ((q * 37) % 80) - 40);
          pen.fillStyle = `rgba(176,150,112,${0.26 * (1 - a)})`;
          pen.beginPath();
          pen.arc(x + a * 12, y - a * 34, 12 + a * 30, 0, Math.PI * 2);
          pen.fill();
        }
      }
    },
  };
}
