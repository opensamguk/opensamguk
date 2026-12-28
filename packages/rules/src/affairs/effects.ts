import type { WorldState, WorldView } from '../model/world';

/** 유산 포인트를 옮기는 일이다. key는 같은 기록 번호 안에서 하나뿐이다. */
export interface AffairMove {
  userId: string;
  kind: 'UNIQUE_BUY' | 'UNIQUE_REFUND' | 'OWNER_CHECK';
  delta: number;
  key: string;
  text: string;
}
/** 규칙 상태에 남지 않는 결과다. 엔진이 상태와 같은 트랜잭션에 쓰고 재생은 버린다. */
export interface AffairEffects {
  /** 천하 기록이다. */
  news: string[];
  /** 장수의 개인 기록이다. */
  logs: { generalId: number; text: string }[];
  heritage: AffairMove[];
  /** 나라 연감에 남길 글이다. */
  history?: { nationId: number; text: string }[];
}
export const affairEffects = (): AffairEffects => ({ news: [], logs: [], heritage: [] });
export const hasAffairEffects = (effects: AffairEffects): boolean =>
  effects.news.length + effects.logs.length + effects.heritage.length + (effects.history?.length ?? 0) > 0;

export const nationTitle = (world: WorldView, nationId: number | null): string =>
  nationId === null ? '재야' : (world.nations[nationId]?.name ?? '재야');
/** 사건 상태를 바꾸기 전에 사본으로 갈아 끼운다. 읽은 값을 나눠 쓰는 곳이 있어 그 자리에서 고치지 않는다. */
export function editEvents(state: WorldState) {
  return (state.events = structuredClone(state.events!));
}
