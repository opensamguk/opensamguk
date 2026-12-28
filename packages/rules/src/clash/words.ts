// 이름의 받침에 맞는 조사
const RIEUL = 8;
const finalOf = (word: string) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code < 11_172 ? code % 28 : 0;
};
const hasFinal = (word: string) => finalOf(word) !== 0;
export const topicMark = (word: string) => (hasFinal(word) ? '은' : '는');
export const objectMark = (word: string) => (hasFinal(word) ? '을' : '를');
export const subjectMark = (word: string) => (hasFinal(word) ? '이' : '가');
/** ㄹ 받침은 받침이 없는 말처럼 '로'를 붙인다. 예: 땅굴로, 출격으로 */
export const directionMark = (word: string) => (hasFinal(word) && finalOf(word) !== RIEUL ? '으로' : '로');
