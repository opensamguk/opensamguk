// 그림 지도(D-124)의 자리 계산. 후삼국지11의 땅에서 뽑은 배치에 붓으로 칠한 바탕을 깔고, 성 그림과 이름을
// 겹치지 않게 고른다. 화면 확대 정도(px/지도 단위)만 받아 계산하므로 지도를 끄는 동안에는 다시 계산하지 않는다.
import { publicImageUrl } from '@opensamguk/shared/public-images';
import type { PublicGeography } from '@opensamguk/shared';
import { modelCandidates } from '../map3d/siteModels';
import sprites from './painted-sites.json';

type Route = PublicGeography['routes'][number];
type Site = PublicGeography['sites'][number];
const art = (path: string) => publicImageUrl(`apps/web/src/art/map/painted/${path}`);

export const isPaintedMap = (map: Pick<PublicGeography, 'basemap'>) => map.basemap.source === 'hsg11-terrain';
export const PAINTED = {
  whole: () => art('whole.webp'),
  small: () => art('small.webp'),
  lands: () => art('lands.png'),
  tile: (row: number, column: number) => art(`tiles/${row}-${column}.webp`),
};
/** 확대용 조각 한 장이 덮는 지도 단위. 1400×1000 지도를 7×5장으로 나눴다. */
export const TILE_UNITS = 200;
/** 전체 그림(2100px)이 흐려지기 시작하는 확대 정도. 이때부터 보이는 자리에만 조각을 받는다. */
export const TILES_FROM = 1.4;

type Sprite = readonly [width: number, height: number, anchorX: number, anchorY: number];
const SPRITES = sprites as unknown as Record<string, Sprite>;
const SPRITE_NAMES: ReadonlySet<string> = new Set(Object.keys(SPRITES));

export function siteSprite(site: Pick<Site, 'kind' | 'name'>, level: number | undefined, region: number | undefined) {
  const name = modelCandidates(site.kind, level, { name: site.name, region }).find((entry) => SPRITE_NAMES.has(entry));
  return name ? { name, href: art(`sites/${name}.webp`), box: SPRITES[name]! } : null;
}

// 화면에 보이는 성 그림의 긴 변(px). 멀리서는 큰 도시만 성으로 보이고 작은 곳은 점으로 줄인다.
const FAR = { 9: 46, 8: 40, 7: 34, 6: 27, 5: 20, 4: 20 } as Record<number, number>;
const NEAR = { 9: 150, 8: 132, 7: 116, 6: 98, 5: 82, 4: 74, 2: 58, 1: 58 } as Record<number, number>;
const FAR_SCALE = 0.7;
const NEAR_SCALE = 7;

export function sitePixels(kind: Site['kind'], level: number | undefined, scale: number): number {
  const step = level ?? 5;
  const near = kind === 'CITY' ? (NEAR[step] ?? 58) : kind === 'PASS' ? 70 : 54;
  const far = kind === 'CITY' ? (FAR[step] ?? 0) : kind === 'PASS' ? 15 : 0;
  const at = Math.min(1, Math.max(0, Math.log(scale / FAR_SCALE) / Math.log(NEAR_SCALE / FAR_SCALE)));
  const size = far + (near - far) * at;
  return size < 13 ? 0 : size;
}

type Box = { left: number; right: number; top: number; bottom: number };
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const area = (box: Box) => (box.right - box.left) * (box.bottom - box.top);

export type PlacedSite = {
  /** 성 그림의 긴 변(px). 0이면 점으로 그린다. */
  size: number;
  /** 이름 글자 크기(px). 0이면 이름을 숨긴다. */
  font: number;
  /** 거점 자리에서 이름 가운데까지의 세로 거리(px). */
  labelY: number;
};
export type PlaceInput = {
  site: Site;
  level: number | undefined;
  region: number | undefined;
  plate: string;
  pinned: boolean;
  capital: boolean;
};

const rank = ({ site, level, pinned, capital }: PlaceInput) =>
  (pinned ? 1000 : 0) +
  (capital ? 500 : 0) +
  (site.kind === 'CITY' ? (level ?? 5) * 10 : site.kind === 'PASS' ? 45 : site.kind === 'FIELD' ? 15 : 5);

/** 큰 곳부터 자리를 잡고, 겹치는 작은 곳은 그림을 점으로 줄이거나 이름을 감춘다. */
export function placeSites(entries: readonly PlaceInput[], scale: number): Map<string, PlacedSite> {
  const placed = new Map<string, PlacedSite>();
  if (!(scale > 0)) return placed;
  const icons: Box[] = [];
  const labels: Box[] = [];
  const order = [...entries].sort((a, b) => rank(b) - rank(a) || a.site.id.localeCompare(b.site.id));
  const zoomed = Math.min(1, Math.max(0, Math.log(scale / FAR_SCALE) / Math.log(NEAR_SCALE / FAR_SCALE)));
  const draft = new Map<PlaceInput, { x: number; y: number; size: number; box: Box }>();
  for (const entry of order) {
    const x = entry.site.position.x * scale;
    const y = entry.site.position.y * scale;
    let size = sitePixels(entry.site.kind, entry.level, scale);
    if (entry.pinned) size = Math.max(size, 22);
    const sprite = siteSprite(entry.site, entry.level, entry.region);
    const boxOf = (px: number): Box => {
      if (!px || !sprite) return { left: x - 3, right: x + 3, top: y - 3, bottom: y + 3 };
      const [width, height, anchorX, anchorY] = sprite.box;
      const k = px / Math.max(width, height);
      const left = x - anchorX * k;
      const top = y - anchorY * k;
      return { left, right: left + width * k, top, bottom: top + height * k };
    };
    let box = boxOf(size);
    if (size && !entry.pinned && icons.some((other) => overlap(box, other) > 0.3 * Math.min(area(box), area(other)))) {
      size = 0;
      box = boxOf(0);
    }
    if (!sprite) size = 0;
    if (size) icons.push(box);
    draft.set(entry, { x, y, size, box });
  }
  for (const [entry, { x, y, size, box }] of draft) {
    const step = entry.site.kind === 'CITY' ? (entry.level ?? 5) : 4;
    const font = Math.round((size ? 11 + Math.max(0, step - 5) * 0.8 : 10.5) + zoomed * 3);
    const labelY = box.bottom - y + font * 0.72;
    const half = (Array.from(entry.plate).length * font) / 2 + 2;
    const label: Box = {
      left: x - half,
      right: x + half,
      top: y + labelY - font * 0.6,
      bottom: y + labelY + font * 0.6,
    };
    const minor = entry.site.kind === 'PORT' || entry.site.kind === 'FIELD' || step <= 2;
    // 큰 성의 이름은 이웃 성 그림을 조금 덮더라도 보인다.
    const great = entry.capital || step >= 7;
    const crowded =
      labels.some((other) => overlap(label, other) > (great ? 0.12 : 0) * area(label)) ||
      (!great && icons.some((other) => other !== box && overlap(label, other) > 0.25 * area(label)));
    const show = entry.pinned || (!crowded && !(minor && scale < 2.2) && !(size === 0 && scale < 1.1));
    if (show) labels.push(label);
    placed.set(entry.site.id, { size, font: show ? font : 0, labelY });
  }
  return placed;
}

/** 꺾은 점을 부드러운 곡선으로 잇는다. 꺾인 점은 곡선의 조절점이 되고 곡선은 두 점의 가운데를 지난다. */
export function roadPath(points: readonly (readonly [number, number])[]): string {
  if (points.length < 2) return '';
  const at = ([x, y]: readonly [number, number]) => `${+x.toFixed(2)} ${+y.toFixed(2)}`;
  const middle = (a: readonly [number, number], b: readonly [number, number]) =>
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
  let path = `M${at(points[0]!)}`;
  for (let i = 1; i < points.length - 1; i++) path += `Q${at(points[i]!)} ${at(middle(points[i]!, points[i + 1]!))}`;
  return `${path}L${at(points.at(-1)!)}`;
}

export function routePaths(map: Pick<PublicGeography, 'routes'>) {
  const lines = { road: '', water: '' };
  const ways = (route: Route) => (route.mode === 'RIVER' || route.mode === 'SEA' ? 'water' : 'road');
  for (const route of map.routes) if (route.enabled && route.path) lines[ways(route)] += roadPath(route.path);
  return lines;
}

/** 거점별 땅 그림(칸마다 거점 번호)에 주인 나라 색을 입힌다. 나라가 맞닿은 자리는 진하게 둔다. */
export function tintLands(
  lands: Uint8ClampedArray,
  width: number,
  height: number,
  owner: ReadonlyMap<number, number>,
  colors: ReadonlyMap<number, readonly [number, number, number]>,
): Uint8ClampedArray {
  const nations = new Int32Array(width * height);
  for (let i = 0; i < nations.length; i++)
    nations[i] = lands[i * 4 + 2] ? (owner.get((lands[i * 4]! << 8) | lands[i * 4 + 1]!) ?? 0) : -1;
  const out = new Uint8ClampedArray(width * height * 4);
  const reach = 3;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const nation = nations[i]!;
      const color = nation > 0 ? colors.get(nation) : undefined;
      if (!color) continue;
      let near = reach + 1;
      for (let d = 1; d <= reach && near > reach; d++)
        for (const j of [
          x >= d ? i - d : i,
          x + d < width ? i + d : i,
          y >= d ? i - d * width : i,
          y + d < height ? i + d * width : i,
        ])
          if (nations[j] !== nation && nations[j] !== -1) near = d;
      out[i * 4] = color[0];
      out[i * 4 + 1] = color[1];
      out[i * 4 + 2] = color[2];
      out[i * 4 + 3] = near === 1 ? 240 : near === 2 ? 190 : near === 3 ? 120 : 66;
    }
  return out;
}
