export * from './gameDate';
export * from './rng';
export * from './tactical';
export * from './editArray';
export * from './publicMap';
export * from './publicGeography';
export { APPROVED_MAP_IMAGES } from './publicMapImages';

// 이미지 저장소에 그림이 있는 장수 초상 번호 (D-126).
export const PORTRAIT_ID_MIN = 10001;
export const PORTRAIT_ID_MAX = 13111;
/** 번호 사이에 비어 있어 그림이 없는 둘이다. */
const MISSING_PORTRAITS: readonly number[] = [12058, 13105];
/** 그림이 있는 장수 초상 번호인지 본다. 장수 생성, 초상 표, 화면이 함께 쓴다. */
export const isPortraitId = (id: number): boolean =>
  Number.isInteger(id) && id >= PORTRAIT_ID_MIN && id <= PORTRAIT_ID_MAX && !MISSING_PORTRAITS.includes(id);
export const PLAYER_PORTRAIT_MIN_ID = 1_000_000;
export * from './logParts';
export * from './contest';
export * from './affairs';

export { CITY_LAND, OPEN_LAND, cityGrade, cityLandSlots, type CityGrade } from './cityLand';

export {
  castleStyle,
  CASTLE_STYLES,
  REGION_GROUPS,
  TRIBE_SPRITES,
  EAST_SPRITES,
  type CastleStyle,
} from './castleStyle';
