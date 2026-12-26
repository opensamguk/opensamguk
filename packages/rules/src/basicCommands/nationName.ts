// core2026 81e101f의 국호 너비와 국기 색. MIT (c) 2025 devsam. resources/NOTICE.md.
/** 국호는 전각 9자, 반각 18자까지다. */
export const NATION_NAME_WIDTH = 18;
const FULL_WIDTH =
  /[\u1100-\u115f\u2329\u232a\u2e80-\u303e\u3040-\u3247\u3250-\u4dbf\u4e00-\ua4c6\ua960-\ua97c\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6b\uff01-\uff60\uffe0-\uffe6\u{1b000}\u{1b001}\u{1f200}-\u{1f251}\u{20000}-\u{3fffd}]/u;
/** 전각은 2, 반각은 1, 제어 문자는 0으로 센 너비. */
export const nameWidth = (name: string) =>
  [...name].reduce((sum, ch) => sum + (/\p{Cc}/u.test(ch) ? 0 : FULL_WIDTH.test(ch) ? 2 : 1), 0);
/** 원작의 국기 33색. 차례가 원작의 색 번호 0~32다. */
export const NATION_COLORS = [
  ...['#FF0000', '#800000', '#A0522D', '#FF6347', '#FFA500', '#FFDAB9', '#FFD700', '#FFFF00', '#7CFC00', '#00FF00'],
  ...['#808000', '#008000', '#2E8B57', '#008080', '#20B2AA', '#6495ED', '#7FFFD4', '#AFEEEE', '#87CEEB', '#00FFFF'],
  ...['#00BFFF', '#0000FF', '#000080', '#483D8B', '#7B68EE', '#BA55D3', '#800080', '#FF00FF', '#FFC0CB', '#F5F5DC'],
  ...['#E0FFFF', '#FFFFFF', '#A9A9A9'],
] as const;
