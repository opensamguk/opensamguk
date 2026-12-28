import type { ClashMove, ClashSide, ClashView } from '@opensamguk/rules/clash';
import { crewSheet, sheet, tint, whiten, type Pen, type Rgb, type Sheet, type StageImages } from './sprites';

/** 국면 하나를 보여 주는 길이(초). 규칙의 장면 사건도 이 안에 끝난다. */
export const SCENE_SECONDS = 9.5;

/** 깃발에 쓰는 글자와 옷 색 */
export interface SideLook {
  word: string;
  color: Rgb;
  /** 서는 자리마다 나오는 병종의 번호 */
  crews: Readonly<Record<CrewRole, number>>;
  /** 가운데에 기병을 한 줄 더 세운다(공손찬의 백마의종). */
  centerHorse?: boolean;
}
export type CrewRole = 'foot' | 'bow' | 'horse';
export const CREW_ROLES = ['foot', 'bow', 'horse'] as const;
export interface SceneLook {
  attack: SideLook;
  defend: SideLook;
  /** 부장 번호마다 깃발에 쓰는 글자. 번호는 한쪽 안에서만 다르다. */
  words: Readonly<Record<ClashSide, Readonly<Record<number, string>>>>;
}

export interface RoundScene {
  before: ClashView;
  after: ClashView;
  attackMove: ClashMove;
  defendMove: ClashMove;
  winner: ClashSide | null;
}

/** 규칙의 상태를 장면이 쓰는 0~100 값으로 옮긴다. */
export interface Levels {
  attack: number;
  defend: number;
  front: number;
  wall: number;
}
export function levels(view: ClashView): Levels {
  return {
    attack: (view.attack.troops / view.attack.startTroops) * 100,
    defend: (view.defend.troops / view.defend.startTroops) * 100,
    front: view.frontBp / 100,
    wall: view.wallBp / 100,
  };
}

export interface FlagStand {
  word: string;
  move: ClashMove;
  side: ClashSide;
}
/** 다치지 않은 부장의 깃발 */
export function aideFlags(view: ClashView, look: SceneLook): FlagStand[] {
  return (['attack', 'defend'] as const).flatMap((side) =>
    view[side].aides
      .filter((aide) => !aide.wounded)
      .map((aide) => ({ side, move: aide.move, word: look.words[side][aide.id] ?? Array.from(aide.name)[0] ?? '' })),
  );
}

export interface Scene {
  /** 국면을 시작한다. */
  play(round: RoundScene): void;
  /** 쉬고 있을 때 보일 상태 */
  rest(view: ClashView): void;
  /** time은 장면의 흐른 시간, elapsed는 이 국면이 시작된 뒤의 시간(쉬는 중이면 null) */
  draw(pen: Pen, time: number, elapsed: number | null): void;
}

export interface Actors {
  attackMove?: Sheet;
  attackAct?: Sheet;
  guard?: Sheet;
  attackHorse?: Sheet;
  defendHorse?: Sheet;
  ram?: Sheet;
  tower?: Sheet;
  crews: Record<ClashSide, Partial<Record<CrewRole, Sheet>>>;
}
/** 말이 흰 병종. 병종 그림이 없으면 옛 말 그림을 희게 바꾸어 쓴다. */
const WHITE_HORSE = 1301;
/** 색을 입히는 일은 그림마다 수십 ms가 걸린다. 한 장마다 화면에 차례를 넘겨 첫 국면이 멈칫하지 않게 한다. */
export async function dressActors(images: StageImages, look: SceneLook): Promise<Actors> {
  const breathe = () => new Promise<void>((next) => setTimeout(next));
  const actors: Actors = { crews: { attack: {}, defend: {} } };
  const { attack, defend } = look;
  const dress = async (key: Exclude<keyof Actors, 'crews'>, make: () => Sheet) => {
    actors[key] = make();
    await breathe();
  };
  const horse = (image: HTMLImageElement, side: SideLook) =>
    sheet(side.crews.horse === WHITE_HORSE ? whiten(image) : tint(image, side.color), 6, 3);
  const {
    'infantry-move': move,
    'infantry-act': act,
    'infantry-guard': guard,
    'cavalry-up': up,
    'cavalry-down': down,
    ram,
    tower,
  } = images;
  for (const side of ['attack', 'defend'] as const)
    for (const role of CREW_ROLES) {
      const id = look[side].crews[role];
      const image = images.crews.get(id);
      if (!image) continue;
      actors.crews[side][role] = crewSheet(id, tint(image, look[side].color));
      await breathe();
    }
  // 아래의 옛 그림은 병종 그림이 없을 때와 깃발수, 쓰러지는 장면에 쓴다.
  if (move) await dress('attackMove', () => sheet(tint(move, attack.color), 6, 4));
  if (act) await dress('attackAct', () => sheet(tint(act, attack.color), 6, 4));
  if (guard) await dress('guard', () => sheet(tint(guard, defend.color), 6, 4));
  if (up) await dress('attackHorse', () => horse(up, attack));
  if (down) await dress('defendHorse', () => horse(down, defend));
  if (ram) await dress('ram', () => sheet(ram, 3, 1));
  if (tower) await dress('tower', () => sheet(tower, 3, 1));
  return actors;
}
/** 깃발 천이 밝으면 먹, 어두우면 흰 글자 */
export const inkOn = ([r, g, b]: Rgb) => (r * 0.3 + g * 0.6 + b * 0.1 > 150 ? '#2b1c14' : '#f3e6c8');
export const css = ([r, g, b]: Rgb) => `rgb(${r} ${g} ${b})`;
