/** 앞말의 받침을 보고 이나 가를 고른다. 한글로 끝나지 않으면 받침이 없는 것으로 본다. */
export const subject = (word: string): string => {
  return `${word}${closed(word) ? '이' : '가'}`;
};
const closed = (word: string): boolean => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 !== 0;
};
// 납금박산로(내정)처럼 뒤에 괄호가 붙은 이름은 괄호 앞말을 보고 고른다.
const bare = (name: string): string => name.replace(/\([^)]*\)$/, '');
/** 을이나 를을 붙인다. */
export const objectOf = (word: string): string => `${word}${closed(bare(word)) ? '을' : '를'}`;
/** 뒤에 "는 보물"이 오는 이라나 라를 붙인다. */
export const quoted = (word: string): string => `${word}${closed(bare(word)) ? '이라' : '라'}`;
export const number = (value: number): string => value.toLocaleString('ko-KR');
export const RESOURCE_NAMES = { gold: '금', rice: '쌀' } as const;
export type Resource = keyof typeof RESOURCE_NAMES;
