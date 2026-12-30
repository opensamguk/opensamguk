// 성 전경(D-123): 거점마다 어떤 전경 그림을 깔고, 다섯 구역의 나무패와 말풍선, 깃발, 연기를 어디에 둘지 정한다.
// 구역 나눔은 삼국지 7의 성 화면처럼 "큰 구역 몇 개가 정해진 자리에 앉는다"는 원리만 따랐다(그림과 이름은 우리 것).
import type { CastleStyle } from '@opensamguk/shared';
import type { SiteKind } from '../main/siteModels';
import type { CityLand } from './cityLand';

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type DistrictKey = 'hall' | 'market' | 'homes' | 'camp' | 'gate' | 'field';
/** 그림 폭과 높이를 100으로 본 자리. */
export type Spot = readonly [x: number, y: number];
export type PictureName =
  | 'small'
  | 'mid'
  | 'large'
  | 'pass'
  | 'port'
  | 'field'
  | 'nomad'
  | 'west'
  | 'south'
  | 'shu'
  | 'korea'
  | 'wa'
  | 'jungle';

export const DISTRICTS: ReadonlyArray<{
  key: DistrictKey;
  name: string;
  zone: 'inside' | 'outside';
  buildings: readonly string[];
  /** 그 구역에서 말을 거는 사람의 종류. */
  folk: readonly string[];
}> = [
  {
    key: 'hall',
    name: '관청',
    zone: 'inside',
    buildings: ['office', 'tally', 'shrine', 'academy', 'bronze_terrace'],
    folk: ['clerk', 'scholar'],
  },
  {
    key: 'market',
    name: '시장',
    zone: 'inside',
    buildings: ['market', 'grand_market', 'mint', 'black_market', 'tavern'],
    folk: ['peddler', 'villager', 'woman'],
  },
  {
    key: 'homes',
    name: '민가',
    zone: 'inside',
    buildings: ['house', 'clinic', 'patrol'],
    folk: ['woman', 'elder', 'child'],
  },
  {
    key: 'camp',
    name: '병영',
    zone: 'inside',
    buildings: ['smith', 'workshop', 'arsenal', 'barracks', 'drill_ground', 'stable', 'camp', 'fort'],
    folk: ['soldier'],
  },
  {
    key: 'gate',
    name: '성문',
    zone: 'outside',
    buildings: [
      'citadel',
      'bastion',
      'crossbow_tower',
      'repeating_tower',
      'catapult',
      'drum',
      'band',
      'stone_maze',
      'beacon',
      'earthwork',
      'stone_wall',
      'palisade',
      'fire_seed',
      'fire_ball',
      'fire_ship',
      'rockfall',
    ],
    folk: ['soldier', 'porter', 'peddler'],
  },
  // 들판은 나머지 성 밖 건물(농지, 관개, 염전, 지역 건물 등)을 모두 맡는다.
  { key: 'field', name: '들판', zone: 'outside', buildings: [], folk: ['farmer', 'herder', 'villager'] },
];

const DISTRICT_OF = new Map(DISTRICTS.flatMap((d) => d.buildings.map((key) => [key, d.key] as const)));
export function districtOf(building: string, zone: 'inside' | 'outside'): DistrictKey {
  return DISTRICT_OF.get(building) ?? (zone === 'inside' ? 'homes' : 'field');
}

/** 구역마다 다 지은 건물과 공사를 센다. */
export function districtCounts(land: CityLand | null | undefined) {
  const out = new Map<DistrictKey, { built: Map<string, number>; works: Array<{ building: string; turns: number }> }>(
    DISTRICTS.map((d) => [d.key, { built: new Map(), works: [] }]),
  );
  for (const slot of land?.slots ?? []) {
    const row = slot.building;
    if (!row) continue;
    const at = out.get(districtOf(row.building, slot.zone))!;
    if (row.remainingTurns > 0) at.works.push({ building: row.building, turns: row.remainingTurns });
    else at.built.set(row.building, (at.built.get(row.building) ?? 0) + 1);
  }
  return out;
}

const STYLE_PICTURE: Partial<Record<CastleStyle, PictureName>> = {
  liang: 'west',
  'tribe-di': 'west',
  yang: 'south',
  jing: 'south',
  'ba-shu': 'shu',
  nanzhong: 'jungle',
  'tribe-nanman': 'jungle',
  'tribe-shanyue': 'jungle',
  'tribe-yizhou': 'jungle',
  'east-goguryeo': 'korea',
  'east-buyeo': 'korea',
  'east-eupru': 'korea',
  'east-okjeo-ye': 'korea',
  'east-mahan': 'korea',
  'east-jinbyeon': 'korea',
  'east-wa': 'wa',
  'tribe-xiongnu': 'nomad',
  'tribe-xianbei': 'nomad',
  'tribe-wuhuan': 'nomad',
  'tribe-qiang': 'nomad',
};

/** 거점 종류, 규모, 지역 양식으로 전경을 고른다. 아주 큰 성은 어느 지역이든 큰 성 그림이다. */
export function pictureOf(kind: SiteKind, level: number | undefined, style: CastleStyle): PictureName {
  if (kind === 'PASS') return 'pass';
  if (kind === 'PORT') return 'port';
  if (kind === 'FIELD') return 'field';
  const size = level ?? 5;
  const regional = STYLE_PICTURE[style];
  if (regional && size < 8) return regional;
  return size >= 8 ? 'large' : size >= 6 ? 'mid' : 'small';
}

export interface PictureSpots {
  tags: Record<DistrictKey, Spot>;
  /** 사람이 모인 자리. 말풍선이 이 위에 뜬다. */
  folk: Record<DistrictKey, Spot>;
  /** 세력 깃발을 다는 자리(지붕 끝, 망루). */
  flags: readonly Spot[];
  /** 밥 짓는 연기. */
  smoke: readonly Spot[];
}
const MID: PictureSpots = {
  tags: { hall: [81, 19], market: [21, 31], homes: [83, 59], camp: [20, 17], gate: [24.5, 51], field: [50, 13] },
  folk: { hall: [77, 35], market: [30, 44], homes: [84, 75], camp: [18, 26], gate: [43, 79], field: [90, 13] },
  flags: [
    [60.3, 25.8],
    [91.2, 27],
    [24.6, 52.4],
  ],
  smoke: [
    [7.6, 41],
    [35, 38],
    [51, 20],
  ],
};
/** 그림마다 눈으로 맞춘 자리. 그림을 바꾸면 함께 고친다. */
export const PICTURE_SPOTS: Record<PictureName, PictureSpots> = {
  mid: MID,
  small: {
    tags: { hall: [71, 32], market: [26, 45], homes: [74, 53], camp: [15, 25], gate: [22.5, 64], field: [58, 21] },
    folk: { hall: [66, 44], market: [27, 53], homes: [70, 74], camp: [20, 33], gate: [28, 78], field: [89, 28] },
    flags: [
      [71.5, 34],
      [22.2, 65.5],
    ],
    smoke: [
      [39, 37],
      [7.8, 26.5],
    ],
  },
  large: {
    tags: { hall: [80, 20], market: [24, 31], homes: [84, 65], camp: [11, 18], gate: [25, 55], field: [50, 13] },
    folk: { hall: [74, 37], market: [30, 47], homes: [67, 74], camp: [17, 28], gate: [34, 80], field: [84, 14] },
    flags: [
      [63, 32.2],
      [85.4, 32.2],
      [10, 52.6],
      [41, 53],
    ],
    smoke: [
      [5, 45],
      [51, 51],
      [69, 65],
      [44.5, 41],
    ],
  },
  pass: {
    tags: { hall: [34, 53], market: [47, 58], homes: [9, 65], camp: [13, 48], gate: [68, 35], field: [48, 14] },
    folk: { hall: [35, 65], market: [44, 79], homes: [18, 83], camp: [23, 71], gate: [67, 67], field: [65, 30] },
    flags: [
      [58.6, 38.8],
      [77.8, 39],
    ],
    smoke: [
      [20, 54],
      [25.4, 4],
      [79.4, 12],
    ],
  },
  port: {
    tags: { hall: [71, 26], market: [59, 53], homes: [87, 65], camp: [47, 19], gate: [30.4, 27], field: [13, 21] },
    folk: { hall: [68, 40], market: [55, 61], homes: [73, 83], camp: [50, 28], gate: [23, 57], field: [21, 24] },
    flags: [
      [42.7, 20.6],
      [30.4, 27.2],
      [6.7, 47.6],
    ],
    smoke: [
      [9.5, 10],
      [92.5, 13],
    ],
  },
  nomad: {
    tags: { hall: [72, 24], market: [66, 50], homes: [85, 60], camp: [12, 32], gate: [30, 61], field: [44, 17] },
    folk: { hall: [71, 35], market: [59, 64], homes: [72, 80], camp: [18, 36], gate: [54, 71], field: [9, 27] },
    flags: [
      [51.2, 38],
      [81.4, 42.5],
    ],
    smoke: [
      [72.5, 77],
      [31, 45],
      [86, 43],
    ],
  },
  field: {
    tags: { hall: [77, 28], market: [16, 40], homes: [75, 57], camp: [26, 29], gate: [18, 61], field: [47, 12] },
    folk: { hall: [73, 37], market: [21, 53], homes: [80, 72], camp: [25, 34], gate: [18, 70], field: [95, 20] },
    flags: [
      [60.6, 22.5],
      [85.4, 25.4],
      [60, 40],
    ],
    smoke: [
      [76.5, 63],
      [89.5, 64],
    ],
  },
  west: {
    tags: { hall: [76, 22], market: [30, 38], homes: [81, 49], camp: [16, 19], gate: [24, 51], field: [48, 11] },
    folk: { hall: [73, 35], market: [36, 45], homes: [84, 66], camp: [14, 26], gate: [33, 79], field: [82, 17] },
    flags: [
      [16, 54],
      [33, 54],
      [47, 19],
    ],
    smoke: [
      [79, 49],
      [61, 56],
      [98, 58],
    ],
  },
  south: {
    tags: { hall: [80, 23], market: [21, 34], homes: [80, 56], camp: [11, 17], gate: [23, 51], field: [66, 13] },
    folk: { hall: [74, 35], market: [30, 40], homes: [88, 69], camp: [17, 25], gate: [31, 76], field: [52, 26] },
    flags: [
      [13, 56],
      [33, 56],
    ],
    smoke: [
      [19, 32],
      [88, 60],
    ],
  },
  shu: {
    tags: { hall: [71, 23], market: [20, 34], homes: [64, 57], camp: [17, 20], gate: [23, 56], field: [66, 13] },
    folk: { hall: [67, 38], market: [29, 45], homes: [80, 77], camp: [18, 29], gate: [36, 82], field: [90, 50] },
    flags: [
      [54.5, 26.5],
      [87.6, 26.5],
      [15.5, 60],
    ],
    smoke: [
      [8, 41],
      [32, 39],
      [60, 57],
    ],
  },
  korea: {
    tags: { hall: [77, 30], market: [28, 41], homes: [83, 59], camp: [20, 26], gate: [23, 53], field: [74, 15] },
    folk: { hall: [73, 46], market: [27, 50], homes: [82, 76], camp: [15, 33], gate: [33, 74], field: [88, 24] },
    flags: [
      [43, 29],
      [61.5, 27],
      [14, 58],
    ],
    smoke: [
      [7, 42],
      [35, 40],
      [42, 40],
      [87, 57],
    ],
  },
  wa: {
    tags: { hall: [80, 12], market: [25, 37], homes: [76, 62], camp: [15, 19], gate: [24, 45], field: [48, 13] },
    folk: { hall: [70, 39], market: [29, 45], homes: [85, 73], camp: [16, 24], gate: [30, 78], field: [40, 17] },
    flags: [
      [59.3, 19],
      [94.5, 20.5],
      [6.3, 12],
    ],
    smoke: [
      [6, 38],
      [23.5, 37],
      [61, 62],
      [87, 49],
    ],
  },
  jungle: {
    tags: { hall: [70, 18], market: [25, 36], homes: [66, 51], camp: [16, 18], gate: [23, 51], field: [46, 11] },
    folk: { hall: [72, 43], market: [23, 46], homes: [62, 73], camp: [16, 26], gate: [38, 76], field: [84, 82] },
    flags: [
      [68.2, 17.6],
      [83.4, 16.8],
      [15.8, 53],
    ],
    smoke: [
      [34, 23],
      [37, 37],
    ],
  },
};

/** 옆으로 밀어 보는 좁은 화면에서 처음 설 자리(px). 바라는 자리에서 가장 가까우면서 구역 패가 가장자리에 걸려 잘리지 않는 자리다. */
export function restingScroll(
  want: number,
  total: number,
  view: number,
  tags: PictureSpots['tags'],
  half = 46,
): number {
  const end = Math.max(0, total - view);
  const start = Math.min(end, Math.max(0, want));
  const spots = Object.values(tags).map(([x]) => (x * total) / 100);
  const cut = (left: number) => spots.some((x) => Math.abs(x - left) < half || Math.abs(x - left - view) < half);
  for (let step = 0; step <= view / 2; step += 4)
    for (const left of [start + step, start - step]) if (left >= 0 && left <= end && !cut(left)) return left;
  return start;
}

/** 낮은 화면에서는 패가 위 띠 바로 밑으로 몰린다. 가까이 걸린 패는 위 패보다 한 줄(46px) 넘게 내려 서로 덮지 않게 한다.
    왼쪽 패는 장수 목록에 밀려 한자리에 모이므로 밀린 자리로 견준다. 값은 CSS top이고 --tag-floor는 위 띠 아래 끝,
    --tag-low는 명령 띠 위 끝이다. edge는 왼쪽 패가 밀려 서는 자리(그림 폭의 %)다. 제자리가 명령 띠 안이면 아래에 걸릴 패의 줄까지 남기고 올려 건다. */
export function tagTops(tags: PictureSpots['tags'], edge = 31): Record<DistrictKey, string> {
  // 패 폭 78px. 가장 좁은 가로 창(530px)에서 15%는 79px다.
  const NEAR = 15;
  const tops = {} as Record<DistrictKey, string>;
  const sorted = (Object.entries(tags) as Array<[DistrictKey, Spot]>)
    .sort((a, b) => a[1][1] - b[1][1])
    .map(([key, [x, y]]) => ({ key, x: Math.max(edge, x), y, below: 0, top: '' }));
  const near = (a: { x: number }, b: { x: number }) => Math.abs(a.x - b.x) < NEAR;
  // 이 패 아래로 줄줄이 걸릴 패의 수.
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const tag = sorted[i]!;
    for (const other of sorted.slice(i + 1)) if (near(tag, other)) tag.below = Math.max(tag.below, other.below + 1);
  }
  for (const [i, tag] of sorted.entries()) {
    const above = sorted.slice(0, i).filter((other) => near(tag, other));
    const own = `min(${tag.y}%, var(--tag-low) - ${tag.below * 46}px)`;
    tag.top = `max(${[own, 'var(--tag-floor)', ...above.map((other) => `${other.top} + 46px`)].join(', ')})`;
    tops[tag.key] = tag.top;
  }
  return tops;
}
