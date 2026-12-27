// 성 건설 정보(D-107)의 모양과 이름, 그림 찾기. 성 전경과 도면, 자리 창이 함께 쓴다.
import { hasPublicImage, publicImageUrl } from '@opensamguk/shared/public-images';
import type { CityGrade } from '@opensamguk/shared';
import type { SiteKind } from '../map3d/siteModels';

export { CITY_LAND, cityGrade, type CityGrade } from '@opensamguk/shared';

/** 지도 자료의 거점 종류 문자열을 거점 그림 고르기 종류로 바꾼다. 모르는 값은 도시로 본다. */
export function asSiteKind(kind: string | null | undefined): SiteKind {
  return kind === 'PASS' || kind === 'PORT' || kind === 'FIELD' ? kind : 'CITY';
}

/** home.get의 land(아군 성 건설 정보, D-107). 재야, 적 성, 거점 밖이면 서버가 null을 준다. */
export interface LandBuilding {
  slotId: string;
  building: string;
  remainingTurns: number;
  score: number;
}
export interface LandSlot {
  id: string;
  zone: 'inside' | 'outside';
  i: number;
  j: number;
  building: LandBuilding | null;
  /** 지금 건물의 시설 상한(서버 facilityCapacity). 빈 자리는 null. */
  capacity?: number | null | undefined;
}
export interface LandSpec {
  key: string;
  name: string;
  zone: 'inside' | 'outside';
  gold: number;
  wood: number;
  turns: number;
  unique: boolean;
  slots: ReadonlyArray<{ slotId: string; failure: { code: string; message: string } | null }>;
}
export interface CityLand {
  cityKey: number;
  /** 거점 양식(서버 castleStyle). */
  style?: string | undefined;
  grade: CityGrade | null;
  core: number;
  slots: readonly LandSlot[];
  buildings: readonly LandSpec[];
  /** 거점 승격(INT-30, D-108). 서버 cityLandInfo의 upgrade. 옛 서버면 없다. */
  upgrade?: LandUpgrade | null | undefined;
}

/** 국가 명령 증축과 감축의 거부 이유. */
export interface ScaleFailure {
  code: string;
  message: string;
}
/** 서버 home.land.upgrade(claude-nation-done.txt 계약, 2026-11-18, D-109). */
export interface LandUpgrade {
  enabled: boolean;
  /** 조회 장수가 수뇌(관직 5~12)인지. */
  isChief: boolean;
  /** 같은 도시, 같은 명령을 이 횟수만큼 연속 실행하면 끝난다. */
  turns: number;
  expand: {
    nextLevel: number | null;
    nextGrade: CityGrade | null;
    cost: number;
    canStart: boolean;
    failure: ScaleFailure | null;
  };
  shrink: {
    previousLevel: number | null;
    previousGrade: CityGrade | null;
    refund: number;
    canStart: boolean;
    failure: ScaleFailure | null;
    /** 감축으로 사라질 건물과 공사(감축 전 좌표). */
    demolished: ReadonlyArray<{ slotId: string; building: string }>;
  };
  /** 이 도시 증축, 감축을 준비 중인 직책들. 남은 횟수는 마지막 실행도 센다. */
  preparing: ReadonlyArray<{ commandKey: string; officerLevel: number; remainingTurns: number }>;
}

/** 건물 종류 키와 시설 아이콘 이름. 아이콘이 없는 건물은 이름 표식으로 그린다. */
const ICON_OF: Readonly<Record<string, string>> = {
  grand_market: 'grand',
  black_market: 'black',
  smith: 'forge',
  bronze_terrace: 'sparrow',
};
export function facilityIcon(building: string): string | null {
  const path = `apps/web/src/art/city/facilities/icons/${ICON_OF[building] ?? building}.webp`;
  return hasPublicImage(path) ? publicImageUrl(path) : null;
}
export const buildingName = (land: CityLand, key: string) =>
  land.buildings.find((spec) => spec.key === key)?.name ?? key;

/** 도면에서 그 칸을 찾는 말. 도면과 같은 차례(왼쪽에서 오른쪽, 위에서 아래)로 센다. */
export function slotPlace(land: CityLand, slotId: string): string | null {
  const slot = land.slots.find((entry) => entry.id === slotId);
  if (!slot) return null;
  const order = (axis: 'i' | 'j') =>
    [...new Set(land.slots.map((entry) => entry[axis]))].sort((a, b) => a - b).indexOf(slot[axis]) + 1;
  return `${slot.zone === 'inside' ? '성 안' : '성 밖'}, 도면 위에서 ${order('j')}번째 줄 왼쪽에서 ${order('i')}번째 칸`;
}

/** 승인 목록에 있는 그림 주소. 없으면 null. */
export const stageArt = (source: string) => {
  const path = `apps/web/src/art/${source}`;
  return hasPublicImage(path) ? publicImageUrl(path) : null;
};
