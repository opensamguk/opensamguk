// 화면 부품 그림(INT-29, D-122). 틀은 하나다: 새긴 돌판, 구리 뇌문 테, 밤색 단추와 주홍 결정 단추.
// 승인 목록의 그림 주소를 CSS 변수로 :root에 올리고 styles/kit.css가 그 변수로 그린다.
import { hasPublicImage, publicImageUrl } from '@opensamguk/shared/public-images';

const gold = (name: string) => `apps/web/src/art/ui/gold/${name}.webp`;
const stone = (name: string) => `apps/web/src/art/ui/stone/${name}.webp`;
const han = (name: string) => `apps/web/src/art/ui/han/${name}.webp`;

/** CSS 변수 이름(앞의 --kit- 뺀 것)과 그림 경로. */
export const KIT_IMAGES: ReadonlyArray<readonly [string, string]> = [
  // 창: 새긴 돌판과 구리 뇌문 테. 돌판은 회색 한 장이고 색은 CSS가 일의 종류에 맞춰 입힌다(D-131).
  ...['relief', 'fret'].map((name) => [name, stone(name)] as const),
  ...['band', 'btn', 'btn-ver', 'btn-off', 'tab', 'tab-on', 'rule', 'row', 'row-on'].map(
    (name) => [name, gold(name)] as const,
  ),
  ...['letter', 'rice', 'coins', 'seal'].map((name) => [name, han(name)] as const),
];

/** 메뉴와 부품에 쓰는 물건 그림. 승인 목록에 없으면 undefined라 이름만 보인다. */
export function hanImage(name: string): string | undefined {
  return hasPublicImage(han(name)) ? publicImageUrl(han(name)) : undefined;
}

/** 승인 목록에 있는 키트 그림만 CSS 변수로 만든다. 없는 그림은 변수를 두지 않아 CSS 대체 색이 보인다. */
export function kitVariables(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, source] of KIT_IMAGES) {
    if (hasPublicImage(source)) out[`--kit-${name}`] = `url("${publicImageUrl(source)}")`;
  }
  return out;
}

/** 앱을 띄울 때 한 번 :root에 키트 변수를 올린다. */
export function installKit(root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(kitVariables())) root.style.setProperty(name, value);
}
