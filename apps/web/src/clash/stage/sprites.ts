import { hasPublicImage, publicImageUrl } from '@opensamguk/shared/public-images';

// 여섯 국면 전투 장면의 그림과 붓질(INT-31, AC-INT-31-6). 그림이 없으면 도형으로 그려 규칙은 그대로 해 볼 수 있다.
export const STAGE_W = 1536;
export const STAGE_H = 1024;

const NAMES = [
  'field',
  'wall',
  'infantry-move',
  'infantry-act',
  'infantry-guard',
  'cavalry-down',
  'cavalry-up',
  'ram',
  'tower',
  'catapult',
] as const;
type ImageName = (typeof NAMES)[number];
export type StageImages = Partial<Record<ImageName, HTMLImageElement>> & {
  /** 이 싸움에 나오는 병종의 그림. 병종 번호로 찾는다. */
  crews: Map<number, HTMLImageElement>;
};

/** 있는 그림만 읽는다. 하나가 실패해도 나머지는 쓴다. 병종 그림은 이 싸움에 나오는 것만 읽는다. */
export async function loadStageImages(crews: readonly number[]): Promise<StageImages> {
  const images: StageImages = { crews: new Map() };
  const files = [
    ...NAMES.map((name) => ({ file: name, keep: (image: HTMLImageElement) => void (images[name] = image) })),
    ...[...new Set(crews)].map((id) => ({
      file: `corps/${id}`,
      keep: (image: HTMLImageElement) => void images.crews.set(id, image),
    })),
  ];
  await Promise.all(
    files.map(async ({ file, keep }) => {
      const path = `apps/web/src/art/clash/${file}.webp`;
      if (!hasPublicImage(path)) return;
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.src = publicImageUrl(path);
      try {
        await image.decode();
        keep(image);
      } catch {
        // 그림 한 장이 없어도 도형으로 이어 간다.
      }
    }),
  );
  return images;
}

export type Pen = CanvasRenderingContext2D;
export type Rgb = readonly [number, number, number];

/** 칸으로 나뉜 배우 그림 한 장. foot은 칸 안에서 발이 닿는 높이, body는 몸 높이(둘 다 칸 높이에 대한 비율). */
export interface Sheet {
  image: HTMLCanvasElement | HTMLImageElement;
  cols: number;
  rows: number;
  foot: number;
  body: number;
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('그림판을 만들 수 없습니다.');
  return { canvas, pen };
}

/** 흰 옷과 깃발에만 세력 색을 입힌다. */
export function tint(image: HTMLImageElement, color: Rgb): HTMLCanvasElement {
  const { canvas, pen } = surface(image.width, image.height);
  pen.drawImage(image, 0, 0);
  const pixels = pen.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const high = Math.max(r, g, b);
    if (data[i + 3] === 0 || high <= 105 || high - Math.min(r, g, b) >= 62) continue;
    for (let c = 0; c < 3; c++) data[i + c] = (color[c]! * high) / 235;
  }
  pen.putImageData(pixels, 0, 0);
  return canvas;
}

/** 밤색 말을 흰 말로 바꾼다(공손찬의 백마의종). */
export function whiten(image: HTMLImageElement): HTMLCanvasElement {
  const { canvas, pen } = surface(image.width, image.height);
  pen.drawImage(image, 0, 0);
  const pixels = pen.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = pixels;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    if (r <= g || g < b || r - b <= 34 || g / r <= 0.38 || g / r >= 0.72) continue;
    const light = Math.min(1, (r * 0.6 + g * 0.4) / 150);
    data[i] = 70 + 178 * light;
    data[i + 1] = 66 + 176 * light;
    data[i + 2] = 60 + 166 * light;
  }
  pen.putImageData(pixels, 0, 0);
  return canvas;
}

/** 첫 칸의 빈 자리를 재서 발 위치와 키를 맞춘다. */
export function sheet(image: HTMLCanvasElement | HTMLImageElement, cols: number, rows: number): Sheet {
  const w = Math.floor(image.width / cols);
  const h = Math.floor(image.height / rows);
  const { pen } = surface(w, h);
  pen.drawImage(image, 0, 0, w, h, 0, 0, w, h);
  const { data } = pen.getImageData(0, 0, w, h);
  let top = h;
  let bottom = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! <= 90) continue;
    const y = Math.floor((i >> 2) / w);
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return bottom <= top
    ? { image, cols, rows, foot: 1, body: 1 }
    : { image, cols, rows, foot: (bottom + 1) / h, body: (bottom - top) / h };
}

/** 병종 그림은 칸마다 축척이 같으므로 몸 높이 대신 칸 높이로 맞춘다. 1100의 병사가 화면에서 66점쯤 된다. */
export const CREW_CELL = 136;
/** 칸을 꽉 채워 그려도 작아 보이는 코끼리만 키운다. */
const CREW_SCALE: Partial<Record<number, number>> = { 91302: 1.3 };
export const crewSheet = (id: number, image: HTMLCanvasElement | HTMLImageElement): Sheet => {
  const rows = Math.round(image.height / (image.width / 6));
  return { ...sheet(image, 6, rows), body: 1 / (CREW_SCALE[id] ?? 1) };
};
/** 병종 그림의 줄. 오른쪽 위로 가는 쪽이 앞의 두 줄, 왼쪽 아래로 가는 쪽이 뒤의 두 줄이다. 병기는 앞의 두 줄만 있다. */
export const crewRow = (from: Sheet, up: boolean, act: boolean) => (up || from.rows < 4 ? 0 : 2) + (act ? 1 : 0);

export interface SpriteStyle {
  flip?: boolean;
  turn?: number;
  alpha?: number;
  /** 그림이 없을 때 쓰는 색 */
  color?: string;
}

/** (x, y)가 발밑이고 height가 화면의 키다. */
export function sprite(
  pen: Pen,
  from: Sheet | undefined,
  col: number,
  row: number,
  x: number,
  y: number,
  height: number,
  { flip = false, turn = 0, alpha = 1, color = '#4b3a2c' }: SpriteStyle = {},
) {
  pen.save();
  pen.translate(x, y);
  if (turn) pen.rotate(turn);
  if (flip) pen.scale(-1, 1);
  pen.globalAlpha = alpha;
  if (from) {
    const w = from.image.width / from.cols;
    const h = from.image.height / from.rows;
    const k = height / (h * from.body);
    pen.drawImage(from.image, col * w, row * h, w, h, (-w * k) / 2, -h * k * from.foot, w * k, h * k);
  } else {
    pen.fillStyle = color;
    pen.fillRect(-height * 0.14, -height * 0.72, height * 0.28, height * 0.72);
    pen.beginPath();
    pen.arc(0, -height * 0.84, height * 0.13, 0, Math.PI * 2);
    pen.fill();
  }
  pen.restore();
}

export function shadow(pen: Pen, x: number, y: number, radius: number) {
  pen.fillStyle = '#00000042';
  pen.beginPath();
  pen.ellipse(x, y, radius, radius * 0.4, 0, 0, Math.PI * 2);
  pen.fill();
}

export function flag(pen: Pen, x: number, y: number, time: number, cloth: string, word: string, ink: string) {
  pen.strokeStyle = '#2b1c14';
  pen.lineWidth = 3;
  pen.beginPath();
  pen.moveTo(x, y);
  pen.lineTo(x, y - 92);
  pen.stroke();
  pen.fillStyle = cloth;
  pen.beginPath();
  pen.moveTo(x, y - 92);
  for (let i = 0; i <= 6; i++) pen.lineTo(x + i * 8, y - 92 + Math.sin(time * 4 + i) * i * 0.6);
  for (let i = 6; i >= 0; i--) pen.lineTo(x + i * 8, y - 50 + Math.sin(time * 4 + i) * i * 0.6);
  pen.fill();
  pen.fillStyle = ink;
  pen.font = "700 24px 'Noto Serif KR Variable', serif";
  pen.textAlign = 'center';
  pen.fillText(word, x + 24, y - 62 + Math.sin(time * 4 + 3) * 1.8);
}

function puff(inner: string, outer: string) {
  const { canvas, pen } = surface(64, 64);
  const glow = pen.createRadialGradient(32, 34, 2, 32, 32, 31);
  glow.addColorStop(0, inner);
  glow.addColorStop(0.45, outer);
  glow.addColorStop(1, 'rgba(120,20,0,0)');
  pen.fillStyle = glow;
  pen.fillRect(0, 0, 64, 64);
  return canvas;
}
let puffs: readonly [HTMLCanvasElement, HTMLCanvasElement] | null = null;

export function flame(pen: Pen, x: number, y: number, size: number, time: number) {
  puffs ??= [puff('rgba(255,236,170,.95)', 'rgba(255,140,30,.6)'), puff('rgba(255,150,50,.8)', 'rgba(200,50,10,.45)')];
  pen.save();
  pen.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 7; i++) {
    const a = (time * 1.5 + i * 0.143 + x * 0.013) % 1;
    const w = size * (1.5 - a * 1.15);
    const h = w * 1.7;
    pen.globalAlpha = (1 - a) * 0.85;
    pen.drawImage(
      puffs[i % 2 === 0 ? 1 : 0],
      x - w / 2 + Math.sin(time * 7 + i * 2.4) * size * 0.3 * a,
      y - a * size * 2.6 - h * 0.6,
      w,
      h,
    );
  }
  pen.restore();
}

export function smoke(pen: Pen, x: number, y: number, size: number, time: number) {
  for (let i = 0; i < 5; i++) {
    const a = (time * 0.13 + i / 5) % 1;
    pen.fillStyle = `rgba(40,34,30,${0.28 * (1 - a)})`;
    pen.beginPath();
    pen.arc(x + a * 70 + Math.sin(i * 5 + time) * 8, y - a * size * 3, size * (0.35 + a), 0, Math.PI * 2);
    pen.fill();
  }
}

export const clamp01 = (k: number) => Math.max(0, Math.min(1, k));
export const lerp = (a: number, b: number, k: number) => a + (b - a) * clamp01(k);
export const ease = (k: number) => {
  const v = clamp01(k);
  return v * v * (3 - 2 * v);
};

/** 장면용 난수. 규칙의 난수와 섞이지 않고 같은 씨앗이면 같은 장면이 나온다. */
export function sceneRandom(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 뒤에서 앞으로 겹쳐 그리기 */
export type Layered = [depth: number, draw: () => void];
export function paintLayers(layers: Layered[]) {
  layers.sort((a, b) => a[0] - b[0]);
  for (const [, draw] of layers) draw();
}
