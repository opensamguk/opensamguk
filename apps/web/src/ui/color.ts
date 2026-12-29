// 국가색 위에 올릴 글자색. 상대 휘도로 흰색·검은색 중 대비가 큰 쪽을 고른다 (WCAG 공식).
export function readableTextColor(hex: string): '#000000' | '#ffffff' {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return '#000000';
  const n = Number.parseInt(match[1], 16);
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  const contrastWithWhite = 1.05 / (luminance + 0.05);
  const contrastWithBlack = (luminance + 0.05) / 0.05;
  return contrastWithWhite >= contrastWithBlack ? '#ffffff' : '#000000';
}

/** 순색 세력색을 옛 물감처럼 조금 가라앉힌다. */
export function pigment(hex: string): [number, number, number] {
  const value = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1];
  if (!value) return [120, 110, 96];
  const rgb = [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
  const gray = rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11;
  return rgb.map((part) => Math.round((part * 0.7 + gray * 0.3) * 0.88 + 12)) as [number, number, number];
}
/** 광물 물감으로 가라앉힌 나라 색을 CSS 값으로 돌려준다. */
export const pigmentHex = (hex: string): string =>
  `#${pigment(hex)
    .map((part) => part.toString(16).padStart(2, '0'))
    .join('')}`;
