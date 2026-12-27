// 성 전경 위에서 움직이는 것들: 연기, 세력 깃발, 철에 맞는 꽃잎과 낙엽과 눈, 재해. 그림이 화면을 맡고 여기서는 살짝만 움직인다.
import { pigment } from '../ui/color';
import type { PictureSpots, Season } from './cityPictures';

interface Mote {
  x: number;
  y: number;
  drift: number;
  fall: number;
  size: number;
  phase: number;
}
/** 자리와 크기가 저마다 다르게 흩는다. 같은 그림은 늘 같은 모양으로 시작한다. */
function scatter(count: number, seed: number): Mote[] {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return Array.from({ length: count }, () => ({
    x: next(),
    y: next(),
    drift: 0.4 + next(),
    fall: 0.5 + next() * next() * 1.6,
    size: 0.6 + next() * 1.1,
    phase: next() * Math.PI * 2,
  }));
}

/** 재해와 상황에 따른 화면 빛깔(CSS filter). */
export function moodFilter(conds: readonly string[]): string | undefined {
  if (conds.includes('ruin')) return 'saturate(0.35) brightness(0.8) sepia(0.2)';
  if (conds.includes('battle')) return 'saturate(0.8) brightness(0.86) sepia(0.28)';
  if (conds.includes('plague')) return 'saturate(0.55) brightness(0.88)';
  if (conds.includes('locust') || conds.includes('famine')) return 'saturate(0.75) sepia(0.32) brightness(0.92)';
  if (conds.includes('flood') || conds.includes('typhoon')) return 'saturate(0.7) brightness(0.82)';
  if (conds.includes('cold')) return 'saturate(0.7) brightness(1.03) hue-rotate(-8deg)';
  if (conds.includes('harvest') || conds.includes('boom')) return 'saturate(1.12) brightness(1.03)';
  return undefined;
}

export interface Scenery {
  width: number;
  height: number;
  season: Season;
  conds: readonly string[];
  spots: PictureSpots;
  flagColor: string;
}

function smoke(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  unit: number,
  t: number,
  dark: boolean,
  seed: number,
) {
  for (let i = 0; i < 9; i++) {
    const age = (t * (dark ? 0.09 : 0.05) + i / 9 + seed * 0.37) % 1;
    const sway = Math.sin(age * 5 + seed * 3 + t * 0.35) * unit * 0.7 * age + age * unit * 1.7;
    ctx.globalAlpha = Math.sin(Math.min(1, age * 1.25) * Math.PI) * (dark ? 0.34 : 0.17);
    ctx.fillStyle = dark ? '#3b3029' : '#efe9dc';
    ctx.beginPath();
    ctx.ellipse(
      x + sway,
      y - age * unit * (dark ? 9 : 5.5),
      unit * (0.25 + age * 0.95),
      unit * (0.2 + age * 0.7),
      0.3,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function flag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  unit: number,
  t: number,
  color: string,
  seed: number,
) {
  const pole = unit * 2.7;
  ctx.strokeStyle = '#3a2a1c';
  ctx.lineWidth = Math.max(1, unit * 0.13);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + unit * 0.05, y - pole);
  ctx.stroke();
  // 세로로 긴 후한 군기. 끝으로 갈수록 크게 나부낀다.
  const width = unit * 1.7;
  const height = unit * 1.15;
  const steps = 8;
  const wave = (u: number) => Math.sin(u * 4.2 - t * 3.1 + seed * 2) * unit * 0.16 * u;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++)
    ctx.lineTo(x + (width * i) / steps, y - pole + wave(i / steps) + unit * 0.12 * (i / steps));
  for (let i = steps; i >= 0; i--)
    ctx.lineTo(x + (width * i * 0.94) / steps, y - pole + height + wave(i / steps + 0.12) - unit * 0.1 * (i / steps));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.94;
  ctx.fill();
  ctx.globalAlpha = 0.55;
  ctx.strokeStyle = '#231710';
  ctx.lineWidth = Math.max(0.6, unit * 0.06);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

const MOTES = { spring: 26, summer: 0, autumn: 20, winter: 90 } as const;
const cache = new Map<string, Mote[]>();
const motes = (name: string, count: number, seed: number) => {
  const hit = cache.get(name);
  if (hit) return hit;
  const made = scatter(count, seed);
  cache.set(name, made);
  return made;
};

/** 한 틀을 그린다. t는 초. */
export function drawScenery(ctx: CanvasRenderingContext2D, scene: Scenery, t: number) {
  const { width: w, height: h, season, conds, spots } = scene;
  const unit = w / 105;
  ctx.clearRect(0, 0, w, h);
  const burning = conds.includes('battle') || conds.includes('bandits');
  spots.smoke.forEach(([x, y], i) => smoke(ctx, (x * w) / 100, (y * h) / 100, unit, t, burning, i + 1));
  if (!conds.includes('ruin'))
    spots.flags.forEach(([x, y], i) =>
      flag(
        ctx,
        (x * w) / 100,
        (y * h) / 100,
        unit * (i === 2 ? 1.15 : 0.9),
        t,
        `rgb(${pigment(scene.flagColor).join(' ')})`,
        i,
      ),
    );

  const wet = conds.includes('flood') || conds.includes('typhoon');
  if (wet) {
    ctx.strokeStyle = '#d9e2e0';
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.34;
    ctx.beginPath();
    for (const m of motes('rain', 220, 7)) {
      const y = ((m.y + t * (1.1 + m.fall * 0.5)) % 1.05) * h;
      const x = ((m.x - t * 0.12 * m.drift + 9) % 1) * w;
      ctx.moveTo(x, y);
      ctx.lineTo(x - 4 * m.size, y + 15 * m.size);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }
  if (conds.includes('locust')) {
    ctx.fillStyle = '#4a3a1c';
    for (const m of motes('locust', 170, 11)) {
      const x = ((m.x + t * 0.05 * m.drift) % 1) * w;
      const y = (m.y * 0.75 + Math.sin(t * 2.4 * m.drift + m.phase) * 0.02) * h;
      ctx.globalAlpha = 0.6;
      ctx.fillRect(x, y, 2.2 * m.size, 1.1);
    }
    ctx.globalAlpha = 1;
    return;
  }
  const count = MOTES[season];
  if (!count) return;
  ctx.fillStyle = season === 'winter' ? '#f7f5ee' : season === 'spring' ? '#efc9c2' : '#b8622f';
  for (const m of motes(season, count, season.length * 31)) {
    const fall = season === 'winter' ? 0.035 : 0.022;
    const y = ((m.y + t * fall * m.fall) % 1.04) * h;
    const x = ((m.x + Math.sin(t * 0.5 * m.drift + m.phase) * 0.012 + t * 0.006 * m.drift) % 1) * w;
    ctx.globalAlpha = season === 'winter' ? 0.75 : 0.85;
    ctx.beginPath();
    if (season === 'winter') ctx.arc(x, y, 1.5 * m.size, 0, Math.PI * 2);
    else ctx.ellipse(x, y, 3.1 * m.size, 1.6 * m.size, t * m.drift + m.phase, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
