// 명령 패 그림의 글자 자리(INT-29, D-122). 그림은 144×216 칸을 72×108로 줄여 쓴다.
// 가로 다섯 칸은 평상, 올림, 드는 중, 고름, 불가다. 세로 줄은 서로 다른 패다.
import type { BandRole } from './commandBand';

export type PlaqueFace = {
  /** 그림에서 몇 번째 줄인지와 전체 줄 수 */
  row: number;
  rows: number;
  /** 글자 그림 높이(px) */
  size: number;
  /** 칸마다 앞면 가운데 [가로 %, 세로 %] */
  frames: readonly (readonly [number, number])[];
};

// 군주 띠: 명령 묶음마다 다른 사람이 방패나 두루마리를 든다.
const RULER_ROWS = 11;
const RULER: Readonly<Record<string, Omit<PlaqueFace, 'rows'>>> = {
  personnel: {
    row: 0,
    size: 53.9,
    frames: [
      [49.7, 72],
      [50.8, 72.1],
      [50.8, 72.1],
      [50.4, 54.7],
      [49.7, 72],
    ],
  },
  diplomacy: {
    row: 1,
    size: 49.3,
    frames: [
      [32, 72.5],
      [55.6, 73.4],
      [55.6, 73.4],
      [50.3, 57.8],
      [32, 72.5],
    ],
  },
  military: {
    row: 2,
    size: 53.7,
    frames: [
      [51, 72],
      [51.2, 72.2],
      [51.2, 72.2],
      [50.7, 54.8],
      [51, 72],
    ],
  },
  domestic: {
    row: 3,
    size: 46.7,
    frames: [
      [68.6, 73.7],
      [71.4, 73.7],
      [71.4, 73.7],
      [51.7, 56.8],
      [68.6, 73.7],
    ],
  },
  scheme: {
    row: 4,
    size: 47.5,
    frames: [
      [68.8, 73.4],
      [71.2, 73.3],
      [71.2, 73.3],
      [51.2, 56.8],
      [68.8, 73.4],
    ],
  },
  intel: {
    row: 5,
    size: 48,
    frames: [
      [32.4, 73.1],
      [56.4, 73.9],
      [56.4, 73.9],
      [51.2, 55.9],
      [32.4, 73.1],
    ],
  },
  appoint: {
    row: 6,
    size: 42.8,
    frames: [
      [51.3, 76.7],
      [51.8, 76.7],
      [51.8, 76.7],
      [52.2, 57.4],
      [51.3, 76.7],
    ],
  },
  wealth: {
    row: 7,
    size: 47.2,
    frames: [
      [52, 77.3],
      [51.9, 76.8],
      [51.9, 76.8],
      [53.3, 55.3],
      [52, 77.3],
    ],
  },
  friends: {
    row: 8,
    size: 47.2,
    frames: [
      [50.6, 77.6],
      [51.4, 76.7],
      [51.4, 76.7],
      [53.4, 56.2],
      [50.6, 77.6],
    ],
  },
  conduct: {
    row: 9,
    size: 40.8,
    frames: [
      [51.2, 77.9],
      [57.4, 78.1],
      [57.4, 78.1],
      [52.9, 56.2],
      [51.2, 77.9],
    ],
  },
  rest: {
    row: 10,
    size: 41.4,
    frames: [
      [51.3, 77.9],
      [59.9, 77.7],
      [59.9, 77.7],
      [52.3, 54.8],
      [51.3, 77.9],
    ],
  },
};

// 그 밖의 신분: 생김새가 다른 판 네 장을 차례로 쓴다. 고르면 판이 위로 들린다.
const SLAB_ROWS = 4;
const SLAB_FRAMES: PlaqueFace['frames'] = [
  [50, 56.5],
  [50, 53.7],
  [50, 51.4],
  [50, 49.1],
  [50, 56.5],
];

/** 묶음의 글자 자리. 군주 띠에 자리가 없는 묶음이면 undefined다. */
export function plaqueFace(role: BandRole, group: string, index: number): PlaqueFace | undefined {
  if (role !== 'ruler') return { row: index % SLAB_ROWS, rows: SLAB_ROWS, size: 68, frames: SLAB_FRAMES };
  const face = RULER[group];
  return face ? { ...face, rows: RULER_ROWS } : undefined;
}
