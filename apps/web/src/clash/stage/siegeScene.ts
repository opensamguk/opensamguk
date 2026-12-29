import type { ClashMove, ClashView } from '@opensamguk/rules/clash';
import { aideFlags, css, type Actors, inkOn, levels, type RoundScene, type Scene, type SceneLook } from './scene';
import {
  CREW_CELL,
  crewRow,
  ease,
  flag,
  flame,
  lerp,
  paintLayers,
  sceneRandom,
  shadow,
  smoke,
  sprite,
  STAGE_H,
  STAGE_W,
  type Layered,
  type Pen,
  type StageImages,
} from './sprites';

type Point = readonly [x: number, y: number];
// 성벽 바깥 밑선과 높이(1536x1024 바탕 기준)
const WALL = { x0: 177, y0: 352, x1: 1418, y1: 898, top: -300, gate: 0.43 };
const foot = (t: number): Point => [WALL.x0 + (WALL.x1 - WALL.x0) * t, WALL.y0 + (WALL.y1 - WALL.y0) * t];
const crest = (t: number): Point => {
  const [x, y] = foot(t);
  return [x + 24, y + WALL.top];
};
const lip = (t: number): Point => {
  const [x, y] = foot(t);
  return [x + 12, y - 262];
};
/** 문루를 피해 성벽 두 쪽에 고루 놓는다. */
const side = (k: number) => (k < 0.5 ? 0.02 + k * 0.42 : 0.66 + (k - 0.5) * 0.66);
const GATE = foot(WALL.gate);
const CATAPULT: Point = [150, 850];
const LADDERS = [0.06, 0.14, 0.22, 0.68, 0.78, 0.88];
const LADDERS_SMALL = [0.12, 0.22, 0.68, 0.8];

type Job = { kind: 'climb'; ladder: number; at: number } | { kind: 'ram' | 'dig' | 'tower'; q: number; t: number };
interface Soldier {
  x: number;
  y: number;
  role: 'flag' | 'bow' | 'foot';
  phase: number;
  job: Job | null;
  fallAt: number;
}
interface Guard {
  x: number;
  y: number;
  phase: number;
  /** 쓰러지는 차례, 0~1 */
  rank: number;
}
interface Shot {
  kind: 'arrow' | 'rock';
  at: number;
  span: number;
  from: Point;
  to: Point;
  fire: boolean;
}
interface Dust {
  at: number;
  span: number;
  x: number;
  y: number;
}
const FLAG_AT: Partial<Record<ClashMove, Point>> = {
  ladder: [300, 640],
  ram: [470, 760],
  tower: [620, 850],
  tunnel: [215, 560],
  rest: [420, 930],
  fireArrows: crest(0.12),
  millstone: crest(0.24),
  innerWall: crest(0.72),
  counterTunnel: crest(0.05),
  sortie: crest(0.86),
};

export function createSiegeScene(images: StageImages, actors: Actors, look: SceneLook, small: boolean): Scene {
  const random = sceneRandom(228);
  const count = small ? 50 : 95;
  const home = (i: number): Point => {
    const columns = Math.ceil(count / 5);
    const [x, y] = foot(0.02 + (0.62 * ((i % columns) + 0.5)) / columns);
    const row = Math.floor(i / columns);
    return [x - 70 - row * 30 + (((i * 37) % 23) - 11), y + 165 + row * 54 + (((i * 53) % 21) - 10)];
  };
  const soldiers: Soldier[] = Array.from({ length: count }, (_, i) => {
    const [x, y] = home(i);
    return {
      x,
      y,
      role: i % 6 === 5 ? 'flag' : i % 3 === 0 ? 'bow' : 'foot',
      phase: random() * 6,
      job: null,
      fallAt: 0,
    };
  });
  const guardCount = Math.round(count * 0.3);
  const guards: Guard[] = Array.from({ length: guardCount }, (_, i) => {
    const [x, y] = crest(side((i + 0.5) / guardCount));
    return {
      x: x + (i % 2 ? 12 : -4),
      y: y + (i % 2 ? 7 : 0),
      phase: random() * 6,
      rank: ((i * 7) % guardCount) / guardCount,
    };
  });
  const attackColor = css(look.attack.color);
  const defendColor = css(look.defend.color);

  let still: ClashView | null = null;
  let round: RoundScene | null = null;
  let blocked = false;
  let shots: Shot[] = [];
  let hits: Dust[] = [];
  let burnAt: number[] = [];
  let endedAt: number | null = null;
  const ladders = small ? LADDERS_SMALL : LADDERS;

  function dustAt(at: number, x: number, y: number, span = 1.2) {
    hits.push({ at, span, x, y });
  }
  /** 충차가 성문을 때리는 때. 흔들림과 먼지가 여기에 맞는다. */
  const ramHits = () => [3.68, 5.17, 6.67, 8.16].filter((at) => !blocked || at < 4.4);

  function drawMachine(pen: Pen, cur: RoundScene, t: number, time: number, layers: Layered[]) {
    if (cur.attackMove === 'ladder')
      ladders.forEach((spot, index) => {
        const burn = burnAt[index]!;
        if (t > 8.6 && !burn) return;
        const [fx, fy] = foot(spot);
        const [tx, ty] = lip(spot);
        const near = ease((t - 0.4) / 1.5);
        const up = ease((t - 1.7) / 0.7);
        const bx = lerp(fx - 250, fx - 84, near);
        const by = lerp(fy + 170, fy + 44, near);
        const ex = lerp(bx - 170, tx, up);
        const ey = lerp(by + 40, ty, up);
        const burning = burn && t > burn ? t - burn : 0;
        layers.push([
          by - 1,
          () => {
            pen.save();
            if (burning > 1.2) pen.globalAlpha = Math.max(0, 1 - (burning - 1.2) / 2);
            pen.strokeStyle = burning ? '#3a2215' : '#8a6238';
            pen.lineWidth = 6;
            for (const o of [-13, 13]) {
              pen.beginPath();
              pen.moveTo(bx + o, by + o * 0.5);
              pen.lineTo(ex + o, ey + o * 0.5);
              pen.stroke();
            }
            pen.lineWidth = 3.4;
            for (let q = 1; q < 16; q++) {
              const rx = lerp(bx, ex, q / 16);
              const ry = lerp(by, ey, q / 16);
              pen.beginPath();
              pen.moveTo(rx - 13, ry - 6);
              pen.lineTo(rx + 13, ry + 6);
              pen.stroke();
            }
            pen.restore();
            if (burning)
              for (let q = 0; q < 4; q++)
                flame(pen, lerp(bx, ex, 0.25 + q * 0.2), lerp(by, ey, 0.25 + q * 0.2), 24, time + q);
          },
        ]);
      });
    if (cur.attackMove === 'ram') {
      const near = ease((t - 0.3) / 3);
      const x = lerp(GATE[0] - 430, GATE[0] - 120, near);
      const y = lerp(GATE[1] + 215, GATE[1] + 60, near);
      const crushed = blocked && t > 4.4;
      const swing = t > 3.3 && !crushed ? Math.sin((t - 3.3) * 4.2) : 0;
      layers.push([
        y + 30,
        () => {
          shadow(pen, x, y + 24, 104);
          if (actors.ram) {
            const frame = swing > 0.4 ? 2 : swing < -0.4 ? 0 : 1;
            sprite(pen, actors.ram, frame, 0, x, y + 50, 170, { turn: crushed ? -0.12 : 0 });
          } else {
            pen.fillStyle = '#7a5836';
            pen.fillRect(x - 90 + swing * 20, y - 60, 180, 80);
          }
          if (crushed) smoke(pen, x, y - 20, 34, time);
        },
      ]);
    }
    if (cur.attackMove === 'tower')
      for (const spot of [0.24, 0.66]) {
        const [gx, gy] = foot(spot);
        const near = ease((t - 0.2) / 3.4);
        const x = lerp(gx - 330, gx - 170, near);
        const y = lerp(gy + 200, gy + 96, near);
        layers.push([
          y + 6,
          () => {
            shadow(pen, x, y + 4, 70);
            if (actors.tower) sprite(pen, actors.tower, 0, 0, x, y + 20, 350);
            else {
              pen.fillStyle = '#7a5836';
              pen.fillRect(x - 40, y - 300, 80, 310);
            }
          },
        ]);
      }
    if (cur.attackMove === 'tunnel') {
      const [gx, gy] = foot(0.2);
      const dug = 16 * ease((t - 1) / 4.5) * (blocked ? 0.55 : 1);
      for (let q = 0; q < dug; q++) {
        const x = lerp(gx - 190, gx + 4, q / 16);
        const y = lerp(gy + 130, gy + 6, q / 16);
        layers.push([
          y - 30,
          () => {
            pen.fillStyle = q % 2 ? '#5a4029' : '#6d5033';
            pen.beginPath();
            pen.ellipse(x, y, 25, 12, 0, 0, Math.PI * 2);
            pen.fill();
          },
        ]);
      }
      if (blocked && t > 4) layers.push([gy + 60, () => smoke(pen, gx - 80, gy + 60, 28, time)]);
    }
    if (cur.defendMove === 'sortie')
      for (let q = 0; q < (small ? 8 : 14); q++) {
        const a = t - 1.4 - q * 0.16;
        const back = ease((a - 4.4) / 2.2);
        if (a < 0 || back >= 1) continue;
        const out = ease(a / 2.6) - back;
        const x = lerp(GATE[0], GATE[0] - 330 - (q % 5) * 62, out);
        const y = lerp(GATE[1] + 4, GATE[1] + 130 + (q % 4) * 56 - (q % 5) * 26, out);
        layers.push([
          y,
          () => {
            shadow(pen, x, y + 2, 38);
            const row = back > 0 ? 0 : a > 2.2 ? 2 : 1;
            const crew = actors.crews.defend.horse;
            if (crew)
              // 돌아갈 때는 성 쪽으로 몸을 돌린다.
              sprite(pen, crew, Math.floor(time * 11 + q) % 6, crewRow(crew, back > 0, a > 2.2 && back <= 0), x, y, CREW_CELL, { color: defendColor }); // prettier-ignore
            else sprite(pen, actors.defendHorse, Math.floor(time * 11 + q) % 6, row, x, y, 104, { color: defendColor });
          },
        ]);
      }
    if (cur.defendMove === 'millstone') {
      const spot = cur.attackMove === 'ram' ? WALL.gate : 0.18;
      const a = t - 3.6;
      if (a <= 0 || a >= 2.4) return;
      const [tx, ty] = lip(spot);
      const [bx, by] = foot(spot);
      const y = Math.min(by + 40, ty + a * a * 420);
      layers.push([
        by + 40,
        () => {
          pen.strokeStyle = '#3b2a1c';
          pen.lineWidth = 2;
          pen.beginPath();
          pen.moveTo(tx, ty);
          pen.lineTo(bx - 30, y - 20);
          pen.stroke();
          pen.fillStyle = '#77706a';
          pen.beginPath();
          pen.ellipse(bx - 30, y - 14, 44, 30, 0, 0, Math.PI * 2);
          pen.fill();
          pen.fillStyle = '#534d48';
          pen.beginPath();
          pen.ellipse(bx - 30, y - 20, 11, 8, 0, 0, Math.PI * 2);
          pen.fill();
        },
      ]);
    }
  }

  /** 방벽: 성벽 뒤에 흙담이 한 겹 더 오른다. */
  function drawInnerWall(pen: Pen, t: number) {
    const h = 58 * ease((t - 1) / 3);
    for (const [u, v] of [
      [0, 0.24],
      [0.68, 1],
    ] as const) {
      const a = crest(u);
      const b = crest(v);
      const quad = (points: Point[], color: string) => {
        pen.fillStyle = color;
        pen.beginPath();
        points.forEach(([x, y], i) => (i ? pen.lineTo(x, y) : pen.moveTo(x, y)));
        pen.fill();
      };
      const ax = a[0] + 46;
      const bx = b[0] + 46;
      const ay = a[1] - 18;
      const by = b[1] - 18;
      quad([[ax, ay], [bx, by], [bx, by - h], [ax, ay - h]], '#a07a4c'); // prettier-ignore
      quad([[ax, ay - h], [bx, by - h], [bx + 24, by - 12 - h], [ax + 24, ay - 12 - h]], '#c39a63'); // prettier-ignore
      pen.strokeStyle = '#6d4f2e';
      pen.lineWidth = 1.5;
      for (let q = 1; q * 11 < h; q++) {
        pen.beginPath();
        pen.moveTo(ax, ay - q * 11);
        pen.lineTo(bx, by - q * 11);
        pen.stroke();
      }
    }
  }

  /** 무너진 성벽 자국. 자리는 늘 같은 차례로 늘어난다. */
  function drawCracks(pen: Pen, wall: number) {
    for (let i = 0; i < Math.floor((100 - wall) / 9); i++) {
      const [x, y] = foot(side((i * 0.382) % 1));
      const h = WALL.top * (0.25 + ((i * 0.71) % 1) * 0.6);
      for (const [color, size, o] of [
        ['#d9b27a66', 1.12, 2],
        ['#4a3220', 1, 0],
        ['#2b1b11', 0.62, -2],
      ] as const) {
        pen.fillStyle = color;
        pen.beginPath();
        for (let q = 0; q < 13; q++) {
          const a = (q / 13) * Math.PI * 2;
          const r = (17 + ((i * 7 + q * q * 5) % 19)) * size;
          const point = [x + Math.cos(a) * r * 1.35 + o, y + h + Math.sin(a) * r * 0.9 + o] as const;
          if (q) pen.lineTo(...point);
          else pen.moveTo(...point);
        }
        pen.fill();
      }
      pen.strokeStyle = '#4a3220aa';
      pen.lineWidth = 2;
      pen.beginPath();
      pen.moveTo(x + 8, y + h + 12);
      pen.lineTo(x + 2, y + h + 34);
      pen.lineTo(x + 12, y + h + 52);
      pen.stroke();
    }
  }

  function drawSoldier(
    pen: Pen,
    u: Soldier,
    i: number,
    cur: RoundScene | null,
    t: number,
    time: number,
    won: boolean,
    over: number,
    layers: Layered[],
  ) {
    let { x, y } = u;
    let from = actors.attackMove;
    let row = 0;
    let frame = Math.floor(time * (cur ? 9 : 0) + u.phase) % 6;
    let alpha = 1;
    let lifted = false;
    if (cur) {
      const { job } = u;
      const back = t > 8 ? ease((t - 8) / 1.4) : 0;
      const walk = (gx: number, gy: number, at: number, speed: number) => {
        const far = Math.hypot(gx - u.x, gy - u.y);
        const k = ((t - at) * speed) / far;
        x = lerp(u.x, gx, k);
        y = lerp(u.y, gy, k);
        return { arrived: k >= 1, took: far / speed };
      };
      if (cur.attackMove === 'rest') {
        if (u.role === 'flag') {
          from = actors.attackAct;
          row = 3;
        } else {
          y -= Math.abs(Math.sin(time * 4 + u.phase)) * 3;
          frame = 0;
        }
      } else if (job?.kind === 'climb') {
        const spot = ladders[job.ladder]!;
        const [fx, fy] = foot(spot);
        const [tx, ty] = lip(spot);
        const bx = fx - 84;
        const by = fy + 44;
        const { arrived, took } = walk(bx, by, job.at - 1.8, 230);
        if (arrived) {
          const c = (t - job.at - took + 1.8) / 2.6;
          const burn = burnAt[job.ladder]!;
          if (c < 0 || (burn && t > burn)) {
            row = 3;
            x = bx - 26 - (i % 7) * 17;
            y = by + (i % 5) * 16;
          } else if (c < 1) {
            row = 2;
            x = lerp(bx, tx - 4, c);
            y = lerp(by, ty + 8, c);
            lifted = true;
          } else {
            row = 3;
            x = tx + (i % 5) * 20 - 30;
            y = ty - 22 + (i % 5) * 9 + (i % 3) * 5;
            lifted = true;
          }
        } else row = 1;
      } else if (job?.kind === 'ram') {
        const near = ease((t - 0.3) / 3);
        x = lerp(GATE[0] - 430, GATE[0] - 120, near) + (job.q % 2 ? 58 : -62) - (job.q >> 1) * 22;
        y = lerp(GATE[1] + 215, GATE[1] + 60, near) + (job.q % 2 ? 52 : -6) + (job.q >> 1) * 12;
        row = t < 3.2 ? 0 : 3;
      } else if (job?.kind === 'tower') {
        const [gx, gy] = foot(job.t);
        const near = ease((t - 0.2) / 3.4);
        x = lerp(gx - 330, gx - 170, near) + (job.q % 5) * 34 - 120 + ((job.q * 13) % 17);
        y = lerp(gy + 200, gy + 96, near) + (job.q >> 2) * 20 + 6 + ((job.q * 7) % 19);
        if (t > 3.6) frame = 0;
      } else if (job?.kind === 'dig') {
        const [gx, gy] = foot(job.t);
        walk(gx - 190 + (job.q % 5) * 30, gy + 140 + (job.q >> 2) * 22, 0.1, 170);
        row = 3;
      } else if (u.role === 'bow') {
        from = actors.attackAct;
        frame = Math.floor((time * 5 + u.phase * 2) % 6);
      } else if (u.role === 'flag') {
        from = actors.attackAct;
        row = 3;
      } else {
        const step = ease(t / 2) * (1 - back);
        x += 44 * step;
        y -= 22 * step;
        if (t > 2) frame = 0;
      }
      if (back && job && !u.fallAt) {
        x = lerp(x, u.x, back);
        y = lerp(y, u.y, back);
        lifted = false;
      }
      if (u.fallAt && t > u.fallAt) {
        const a = t - u.fallAt;
        if (a > 1.9) return;
        from = actors.attackAct;
        frame = Math.min(5, Math.floor(a * 6));
        row = lifted ? 2 : 1;
        if (lifted) y += Math.min(250, a * a * 300);
        alpha = a > 1.3 ? 1 - (a - 1.3) / 0.6 : 1;
      }
    } else if (won) {
      const k = ((over * 90 + i * 14) % 620) / 620;
      x = lerp(u.x, GATE[0] + 30, k);
      y = lerp(u.y, GATE[1] + 6, k);
      frame = Math.floor(time * 9 + u.phase) % 6;
      if (u.role === 'flag') {
        from = actors.attackAct;
        row = 3;
      }
    } else {
      frame = 0;
      if (u.role !== 'foot') from = actors.attackAct;
      if (u.role === 'flag') {
        row = 3;
        frame = Math.floor(time * 3 + u.phase) % 6;
      }
    }
    const height = 66 + (u.y - 600) * 0.02;
    // 깃발수는 옛 그림에만 있다. 나머지는 병종 그림으로 바꾸어 그린다.
    const crew = u.role === 'flag' && !u.job ? undefined : actors.crews.attack[u.role === 'bow' ? 'bow' : 'foot'];
    const fall = cur && u.fallAt && t > u.fallAt ? t - u.fallAt : 0;
    const walking = cur ? from === actors.attackMove && row < 3 && frame > 0 : won;
    const acting = !walking && !fall;
    const pose = fall
      ? 1
      : cur || won
        ? from === actors.attackMove && row === 3
          ? Math.floor(time * 8 + u.phase) % 6
          : frame
        : 0;
    layers.push([
      lifted ? y + 400 : y,
      () => {
        if (!lifted) shadow(pen, x, y + 1, 17);
        if (crew) {
          const turn = fall ? -Math.min(1.3, fall * 2) : 0;
          sprite(pen, crew, pose, crewRow(crew, true, acting), x, y, CREW_CELL, { alpha, turn, color: attackColor });
          return;
        }
        sprite(pen, from, frame, row, x, y, height, { alpha, color: attackColor });
      },
    ]);
  }

  return {
    rest(view) {
      still = view;
      round = null;
    },
    play(next) {
      round = next;
      endedAt = null;
      blocked = next.winner === 'defend';
      shots = [];
      hits = [];
      const { attackMove, defendMove } = next;
      const from = levels(next.before);
      const to = levels(next.after);
      const live = soldiers.slice(0, Math.round((count * from.attack) / 100));
      const lost = Math.max(0, Math.round((count * (from.attack - to.attack)) / 100));
      live.forEach((u, q) => {
        u.job = null;
        u.fallAt = q >= live.length - lost ? 3.2 + random() * 4.6 : 0;
      });
      const workers = live.filter((u) => u.role !== 'bow');
      burnAt = ladders.map(() => (attackMove === 'ladder' && blocked ? 3 + random() * 1.6 : 0));
      if (attackMove === 'ladder')
        workers.forEach((u, q) => {
          u.job = { kind: 'climb', ladder: q % ladders.length, at: 1.8 + Math.floor(q / ladders.length) * 0.75 };
        });
      if (attackMove === 'ram') workers.slice(0, 16).forEach((u, q) => (u.job = { kind: 'ram', q, t: WALL.gate }));
      if (attackMove === 'tower')
        workers.slice(0, 20).forEach((u, q) => (u.job = { kind: 'tower', q, t: q % 2 ? 0.24 : 0.66 }));
      if (attackMove === 'tunnel') workers.slice(0, 14).forEach((u, q) => (u.job = { kind: 'dig', q, t: 0.2 }));

      for (let q = 0; q < (small ? 50 : 110); q++) {
        const up = q % 2 === 0;
        const low = home(Math.floor(random() * count));
        const high = crest(side(random()));
        shots.push({
          kind: 'arrow',
          at: 0.6 + random() * 7.6,
          span: 0.75,
          from: up ? low : high,
          to: up ? high : [low[0] + 60 * random(), low[1]],
          fire: (!up && defendMove === 'fireArrows') || (up && attackMove === 'tower' && q % 4 === 0),
        });
      }
      if (attackMove !== 'rest')
        for (let q = 0; q < 3; q++) {
          const target = lip(side(random()));
          shots.push({ kind: 'rock', at: 1.6 + q * 2.5, span: 1.25, from: CATAPULT, to: target, fire: false });
          dustAt(2.85 + q * 2.5, ...target, 0.8);
        }
      if (attackMove === 'ram') for (const at of ramHits()) dustAt(at, GATE[0] - 10, GATE[1] - 60, 1.1);
      if (attackMove === 'tunnel' && !blocked) {
        const [gx, gy] = foot(0.2);
        for (let q = 0; q < 6; q++) dustAt(5.4 + q * 0.12, gx - 40 + q * 18, gy - 10 - q * 12, 1.6);
      }
      if (defendMove === 'millstone') {
        const [bx, by] = foot(attackMove === 'ram' ? WALL.gate : 0.18);
        dustAt(4.42, bx - 30, by + 26, 1.3);
      }
    },
    draw(pen, time, elapsed) {
      const cur = elapsed === null ? null : round;
      const t = cur ? elapsed! : 0;
      const view = cur?.before ?? still;
      pen.fillStyle = '#3b2e24';
      pen.fillRect(0, 0, STAGE_W, STAGE_H);
      if (!view) return;
      const result = cur ? null : view.result;
      if (result && endedAt === null) endedAt = time;
      if (!result) endedAt = null;
      const won = result?.winner === 'attack';
      const over = endedAt === null ? 0 : time - endedAt;
      // 부딪힌 뒤 짧게만 흔든다.
      const quake = cur
        ? hits.reduce((n, h) => Math.max(n, t >= h.at && t < h.at + 0.3 ? 1 - (t - h.at) / 0.3 : 0), 0)
        : 0;
      pen.save();
      if (quake) pen.translate(Math.sin(t * 90) * 5 * quake, Math.cos(t * 77) * 5 * quake);
      if (images.wall) pen.drawImage(images.wall, 0, 0, STAGE_W, STAGE_H);
      else {
        pen.fillStyle = '#8f7350';
        pen.beginPath();
        pen.moveTo(WALL.x0, WALL.y0);
        pen.lineTo(WALL.x1, WALL.y1);
        pen.lineTo(WALL.x1, WALL.y1 + WALL.top);
        pen.lineTo(WALL.x0, WALL.y0 + WALL.top);
        pen.fill();
      }
      smoke(pen, 1130, 250, 34, time);
      smoke(pen, 560, 150, 26, time + 4);
      const from = levels(view);
      const to = cur ? levels(cur.after) : from;
      drawCracks(pen, lerp(from.wall, to.wall, (t - 3) / 5));
      if ((cur?.defendMove === 'sortie' && t > 1.1 && t < 9) || won) {
        pen.fillStyle = '#120c09';
        pen.beginPath();
        pen.moveTo(612, 369);
        pen.lineTo(813, 447);
        pen.lineTo(813, 626);
        pen.lineTo(612, 555);
        pen.fill();
      }
      if (cur?.defendMove === 'innerWall') drawInnerWall(pen, t);

      const layers: Layered[] = [];
      guards.forEach((u, i) => {
        if (u.rank >= from.defend / 100) return;
        const down = cur && u.rank >= to.defend / 100 ? t - (3 + (i % 5) * 0.9) : -1;
        if (down > 1.4) return;
        const act = cur ? Math.floor(time * 6 + u.phase) % 6 : Math.floor(time * 1.2 + u.phase) % 2;
        const row = !cur ? 0 : cur.defendMove === 'millstone' ? 1 : cur.attackMove === 'ladder' && i % 2 ? 2 : 0;
        layers.push([
          u.y,
          () => {
            const crew = actors.crews.defend[i % 2 ? 'foot' : 'bow'];
            if (crew) {
              const turn = down > 0 ? Math.min(1.3, down * 2) : 0;
              const alpha = down > 0.9 ? 1 - (down - 0.9) * 2 : 1;
              const pose = down > 0 ? 1 : cur ? act : 0;
              sprite(pen, crew, pose, crewRow(crew, false, true), u.x, u.y + 4, CREW_CELL, { alpha, turn, color: defendColor }); // prettier-ignore
              return;
            }
            const frame = down > 0 ? Math.min(5, Math.floor(down * 5)) : row === 2 ? [1, 4, 1, 5, 0, 1][act]! : act;
            sprite(pen, actors.guard, frame, down > 0 ? 3 : row, u.x, u.y + 4, 64, {
              flip: row < 2 && down <= 0,
              alpha: down > 0.9 ? 1 - (down - 0.9) * 2 : 1,
              color: defendColor,
            });
          },
        ]);
      });
      const live = Math.round((count * from.attack) / 100);
      soldiers.slice(0, live).forEach((u, i) => drawSoldier(pen, u, i, cur, t, time, won, over, layers));
      if (cur) drawMachine(pen, cur, t, time, layers);
      if (images.catapult) {
        const firing = cur && cur.attackMove !== 'rest' && t > 0.6;
        const frame = firing ? Math.min(5, Math.floor((((t - 0.6) % 2.5) / 2.5) * 6)) : 0;
        const image = images.catapult;
        layers.push([
          CATAPULT[1] + 10,
          () => pen.drawImage(image, (frame % 3) * 300, frame > 2 ? 300 : 0, 300, 300, CATAPULT[0] - 142, CATAPULT[1] - 205, 285, 285), // prettier-ignore
        ]);
      }
      if (!result)
        for (const stand of [
          { side: 'attack' as const, at: [360, 800] as Point, word: look.attack.word },
          { side: 'defend' as const, at: crest(0.33), word: look.defend.word },
          ...aideFlags(view, look).map(({ side: whose, move, word }) => ({
            side: whose,
            at: FLAG_AT[move] ?? GATE,
            word,
          })),
        ]) {
          const [x, y] = stand.at;
          const { color } = look[stand.side];
          layers.push([y, () => flag(pen, x, y, time, css(color), stand.word, inkOn(color))]);
        }
      paintLayers(layers);

      if (cur) {
        for (const shot of shots) {
          const a = (t - shot.at) / shot.span;
          if (a < 0 || a > 1) continue;
          const high = shot.kind === 'rock' ? 210 : 92;
          const point = (k: number) =>
            [
              lerp(shot.from[0], shot.to[0], k),
              lerp(shot.from[1] - 26, shot.to[1] - 14, k) - Math.sin(k * Math.PI) * high,
            ] as const;
          const [x, y] = point(a);
          if (shot.kind === 'rock') {
            pen.fillStyle = '#6b645d';
            pen.beginPath();
            pen.arc(x, y, 12, 0, Math.PI * 2);
            pen.fill();
            continue;
          }
          pen.strokeStyle = shot.fire ? '#ffb04a' : '#1d130c';
          pen.lineWidth = shot.fire ? 2.4 : 1.4;
          pen.beginPath();
          pen.moveTo(...point(Math.max(0, a - 0.05)));
          pen.lineTo(x, y);
          pen.stroke();
          if (shot.fire) flame(pen, x, y, 5, time + shot.at);
        }
        for (const hit of hits) {
          const a = (t - hit.at) / hit.span;
          if (a < 0 || a > 1) continue;
          pen.fillStyle = `rgba(150,122,88,${0.4 * (1 - a)})`;
          for (let q = 0; q < 6; q++) {
            pen.beginPath();
            pen.arc(
              hit.x + Math.cos(q) * 44 * a,
              hit.y - 22 * a + Math.sin(q * 2) * 14 * a,
              10 + 24 * a,
              0,
              Math.PI * 2,
            );
            pen.fill();
          }
        }
      }
      pen.restore();
    },
  };
}
