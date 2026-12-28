// 창의 색은 일의 종류로 정한다(D-131). 틀은 모두 같고 돌판 색만 다르다.
// info 청록: 살펴보는 일. realm 붉은색: 세력의 일과 명령. self 보라: 내 장수의 일. fair 황토: 장터, 대회, 모의전.
export type WindowTone = 'info' | 'realm' | 'self' | 'fair';

const PAGE_TONES: ReadonlyArray<readonly [RegExp, WindowTone]> = [
  [/^(nation|operations|diplomacy)(\/|$)/, 'realm'],
  [/^(me|campaign|inbox|messages|affairs|create)(\/|$)/, 'self'],
  [/^turns(\/|$)/, 'realm'],
  [/^(tournament|auction|survey|simulator)(\/|$)/, 'fair'],
];

/** 월드 주소 아래 경로(`nation/personnel` 같은)의 창 색. 표에 없으면 살펴보는 창이다. */
export function pageTone(path: string): WindowTone {
  return PAGE_TONES.find(([pattern]) => pattern.test(path))?.[1] ?? 'info';
}

/** 예턴 편집기가 있는 창. 예턴은 성 화면에서만 고치므로(D-106) 전체 지도에서 열면 성으로 돌아간다. */
export const editsTurns = (path: string): boolean => /(^|\/)turns$|^operations\/./.test(path);

/** 월드 주소에서 게임 화면 위에 열린 창의 경로. 게임 화면 자체면 null이다. */
export function pagePath(pathname: string, worldId: string): string | null {
  const root = `/w/${worldId}`;
  const rest = pathname.startsWith(root) ? pathname.slice(root.length).replace(/^\/+|\/+$/g, '') : '';
  return rest === '' ? null : rest;
}
