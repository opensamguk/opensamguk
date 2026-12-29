// 거점 그림 고르기 (INT-27, D-097). Codex가 그린 거점 그림을 거점 종류·단계·지역에 맞춰 고른다.
// 단계 0~4는 원작의 거점 종류 코드이고 5~9가 크기다(D-092). 그림이 없는 단계는 다음 후보로 대신한다.
import { EAST_SPRITES, REGION_GROUPS, TRIBE_SPRITES, type PublicGeography } from '@opensamguk/shared';

export type SiteKind = PublicGeography['sites'][number]['kind'];

// 양식 판정 표(지역 무리, 종족, 동이 나라 이름)는 규칙과 함께 쓰려고 shared로 옮겼다(INT-29 지역 고유 건물, 2026-11-17).
export { EAST_SPRITES, REGION_GROUPS, TRIBE_SPRITES, castleStyle } from '@opensamguk/shared';
/** 동이 그림의 크기별 판(큰 것부터). 5(소)는 이름 그대로인 기본 판이다. */
const EAST_SIZES = [9, 8, 7, 6] as const;
// 지역 그림이 있는 기준 그림. 현 마을(houses)도 지역마다 다르다(사용자 2026-11-15 "현도 지역마다 다르게 수정했던가?").
const SIZE_SPRITES = ['city-9', 'capital', 'city-7', 'city-6', 'city-5', 'houses'] as const;

/** 거점에 쓸 그림 이름 후보(앞이 우선). 종족·동이 그림, 지역 무리 그림, 기준 그림 순이다. */
export function modelCandidates(
  kind: SiteKind,
  level: number | undefined,
  place?: { name?: string | undefined; region?: number | undefined },
): string[] {
  const base = baseCandidates(kind, level);
  if (kind !== 'CITY' || !place) return base;
  const special = (place.name && (TRIBE_SPRITES[place.name] ?? EAST_SPRITES.get(place.name))) || null;
  // 동이 나라도 중(6)·대(7) 거점은 크기별 판을 먼저 쓴다(사용자 2026-11-15 "한반도쪽이나 왜는 크기별 아이콘이 없네?").
  // 없으면 한 단계씩 작은 판, 마지막에 소 판(이름 그대로).
  const sized = special?.startsWith('east-')
    ? EAST_SIZES.filter((size) => size <= (level ?? 5)).map((size) => `${special}-${size}`)
    : [];
  if (special) return [...sized, special, ...(special === 'east-eupru' ? ['east-okjeo-ye'] : []), ...base];
  const group = place.region === undefined ? undefined : REGION_GROUPS[place.region];
  if (!group || group === 'central') return base;
  return [
    ...base.filter((name) => (SIZE_SPRITES as readonly string[]).includes(name)).map((name) => `${group}-${name}`),
    ...base,
  ];
}

function baseCandidates(kind: SiteKind, level: number | undefined): string[] {
  if (kind === 'PASS') return ['pass'];
  if (kind === 'PORT') return ['port', 'houses'];
  if (kind === 'FIELD') return ['battlefield', 'camp'];
  const step = level ?? 5;
  if (step >= 9) return ['city-9', 'capital'];
  if (step === 8) return ['capital'];
  if (step === 7) return ['city-7', 'capital'];
  if (step === 6) return ['city-6', 'city-5', 'houses'];
  if (step === 5) return ['city-5', 'houses'];
  if (step === 4) return ['nomad-camp', 'camp'];
  // D-096: 현(2, 원작 진)은 현성(부속 현)이라 마을 그림, 수(1)는 나루·수채 그림.
  if (step === 2 || step === 3) return ['houses', 'camp'];
  if (step === 1) return ['water-fort', 'port', 'camp'];
  return ['houses'];
}
